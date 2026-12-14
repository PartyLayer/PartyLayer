/**
 * 5N Loop Wallet adapter implementation
 *
 * Uses the official @fivenorth/loop-sdk NPM package which communicates
 * with Loop wallet via QR code / popup flow over WebSocket.
 *
 * Reference: https://github.com/fivenorth-io/loop-sdk
 * Wallet Integration Guide: https://docs.digitalasset.com/integrate/devnet/index.html
 */

import type {
  WalletAdapter,
  AdapterContext,
  AdapterDetectResult,
  AdapterConnectResult,
  SignMessageParams,
  SignTransactionParams,
  SubmitTransactionParams,
  SignedMessage,
  SignedTransaction,
  TxReceipt,
  LedgerApiParams,
  LedgerApiResult,
  Session,
  PersistedSession,
  CapabilityKey,
  PartyId,
  TransferIntent,
  TransferResult,
  TransactionStatus,
  NetworkId,
} from '@partylayer/core';
import {
  toWalletId,
  toPartyId,
  toSignature,
  PartyLayerError,
  WalletNotInstalledError,
  CapabilityNotSupportedError,
  SubmissionOutcomeUnknownError,
  TransportError,
  UserRejectedError,
  mapUnknownErrorToPartyLayerError,
  toTransactionHash,
  isCantonUpdateId,
  ledgerApiBodyToString,
  ledgerApiBodyToObject,
  normalizeLedgerMethodLower,
  toTransferIntent,
} from '@partylayer/core';
import type { ErrorCode } from '@partylayer/core';
type LoopSdk = typeof import('@fivenorth/loop-sdk');
type LoopProvider = Parameters<NonNullable<Parameters<LoopSdk['loop']['init']>[0]['onAccept']>>[0];
type NativeProvider = ReturnType<LoopSdk['loop']['getCip103Provider']>;
type LoopSubmitPayload = Parameters<LoopProvider['submitTransaction']>[0];

/**
 * Map a Loop SDK 0.13 structured error onto the PartyLayer error taxonomy so a
 * consumer can distinguish auth from rate-limit from timeout from a user
 * rejection by a stable `code` (plus `details.status` where the SDK reports one),
 * rather than parsing a message string. Returns `null` when `err` is not one of
 * the SDK's structured errors, so callers keep their existing descriptive
 * wrapping for everything else. The original error is always preserved as `cause`.
 */
async function mapLoopStructuredError(
  err: unknown,
  context: { operation: string; hint?: string },
): Promise<PartyLayerError | null> {
  const vendor = await import('@fivenorth/loop-sdk').catch(() => null);
  if (!vendor) return null;
  const { RequestTimeoutError, UnauthorizedError, PaymentRequiredError, RejectRequestError, PopupClosedError } = vendor;
  const suffix = context.hint ? ` ${context.hint}` : '';
  const make = (message: string, code: ErrorCode, details?: Record<string, unknown>) =>
    new PartyLayerError(message, code, { cause: err, details: { operation: context.operation, ...details } });

  if (err instanceof RequestTimeoutError) {
    return make(`Loop ${context.operation} timed out. ${err.message}${suffix}`, 'TIMEOUT');
  }
  if (err instanceof UnauthorizedError) {
    // A 401 from Loop means the auth token is no longer valid; the user must reconnect.
    return make(
      `Loop rejected ${context.operation}: unauthorized. Reconnect your Loop wallet.${suffix}`,
      'SESSION_EXPIRED',
      { status: 401, loopCode: err.code },
    );
  }
  if (err instanceof PaymentRequiredError) {
    // 402/limit-class: the traffic allowance is exhausted (payment/gas required or a
    // request limit was hit). This is the one real traffic signal reaching the kit.
    return make(
      `Loop ${context.operation} needs payment or gas, or hit a request limit. ${err.message}${suffix}`,
      'INSUFFICIENT_TRAFFIC',
      { status: 402, loopCode: err.code, gasAmount: err.gasAmount, trackingId: err.trackingId, loopStatus: err.status },
    );
  }
  if (err instanceof RejectRequestError || err instanceof PopupClosedError) {
    return make(`User rejected Loop ${context.operation}. ${err.message}`, 'USER_REJECTED', {
      loopCode: err instanceof RejectRequestError ? err.code : undefined,
    });
  }
  return null;
}

/**
 * Loop Wallet adapter
 *
 * Implements WalletAdapter interface for 5N Loop Wallet using the official
 * Loop SDK. The SDK handles QR code display, WebSocket communication, and
 * popup/tab-based signing flows.
 *
 * Note: Loop sessions use WebSocket + localStorage for persistence.
 * The SDK's autoConnect() can restore sessions if the auth token is still valid.
 */
/**
 * The events this adapter raises.
 *
 * - `txStatus`: transaction lifecycle. Sources are Loop's native CIP-0103
 *   `txChanged` stream (pending, signed, executed, failed) and the legacy
 *   `onTransactionUpdate` hook fixed at `loop.init()`. Both can report the same
 *   transaction, so each status is emitted once per command or update id.
 *   Payload: `{ status, commandId?, txId?, updateId?, completionOffset?, payload?, raw? }`
 *   where `status` is core's {@link TransactionStatus} or `signed`. `signed`
 *   carries Loop's `{ signature, signedBy, party }` as `payload`. A refusal
 *   before signing is `rejected`, a ledger rejection `failed`. An unknown
 *   outcome emits nothing: it is reported only as `SUBMISSION_OUTCOME_UNKNOWN`
 *   on the call.
 * - `sessionExpired`: the established Loop session ended outside PartyLayer
 *   (ticket revoked, authorization lost, account or network changed), observed
 *   through the native provider's `accountsChanged` and `statusChanged` events.
 *   Payload: `{ walletId, partyId, reason }`.
 */
export type LoopAdapterEvent = 'txStatus' | 'sessionExpired';

/** The signature in a `signed` {@link LoopTxStatusEvent}. */
export interface LoopSignedPayload {
  signature: string;
  signedBy: string;
  party: string;
}

/** Payload of the adapter's `txStatus` event. */
export interface LoopTxStatusEvent {
  /**
   * Core's transaction status, or `signed`: the wallet signed the command and
   * it is on its way to the ledger. PartyLayer's client reports `signed` as
   * `submitted`.
   */
  status: TransactionStatus | 'signed';
  /** For `signed`: the signature Loop reported, as in CIP-0103's `txChanged`. */
  payload?: LoopSignedPayload;
  txId?: string;
  updateId?: string;
  completionOffset?: number;
  commandId?: string;
  submissionId?: string;
  error?: string;
  raw?: unknown;
}

const LOOP_NETWORKS = ['local', 'devnet', 'testnet', 'mainnet'] as const;
type LoopNetwork = (typeof LOOP_NETWORKS)[number];

/**
 * Restore performs Loop's own session verification, account read and provider
 * status check (each a network round trip; the status check alone may take 5s).
 */
const RESTORE_TIMEOUT_MS = 15_000;

/** The only parameters Loop's native `prepareExecuteAndWait` validator accepts. */
const NATIVE_TRANSACTION_KEYS = [
  'commands', 'commandId', 'actAs', 'readAs', 'disclosedContracts', 'synchronizerId', 'packageIdSelectionPreference',
] as const;

/**
 * Loop 0.18's own validation errors, raised by `Cip103Provider.request` and
 * `createTransactionHandlers` before a transaction reaches the wallet
 * (dist/index.js:3868, :3887, :4054, :4086-4093, :4472). The code alone proves
 * nothing: a server `reject_request` after the send can carry any code (a
 * `DISCONNECTED` refusal becomes 4900, dist/index.js:2529), so only these exact
 * messages are read as "not sent". {@link NATIVE_COMMAND_REUSED} is handled
 * separately.
 */
const NATIVE_VALIDATION_MESSAGES = [
  'Invalid provider request',
  'Invalid transaction timeout',
  'Command ID must not be empty',
  'Loop was reinitialized; reload before using this provider',
];
const NATIVE_VALIDATION_PATTERN = /^(?:Unsupported method|Method not implemented|Invalid parameters for) [\w.:-]+$/;
/**
 * Loop 0.18 (`createTransactionHandlers`, code -32602) refuses a command id that
 * an earlier call in this page already used. The vendor records the id before
 * it asks the wallet (dist/index.js:3891-3893) and refuses the repeat at that
 * point, so the repeated call itself is never sent. The EARLIER call may have
 * committed, so this is an unknown outcome unless this page knows that every
 * earlier call with the id ended without committing (see `LoopRuntime.commands`).
 */
const NATIVE_COMMAND_REUSED = 'Command ID was already used in this provider session';
/** Bound on the vendor's ticket revocation, whose fetch has no timeout of its own. */
const RELEASE_TIMEOUT_MS = 10_000;
/**
 * `Provider.ensureConnected` (dist/index.js:2295-2308) and `Connection.reconnect`
 * (:2786-2805). `Provider.sendRequest` awaits them (:2316) before `ws.send`
 * (:2351), so these mean the request was not sent.
 */
const SEND_PRESUBMIT_MESSAGES: readonly string[] = [
  'Not connected.',
  'Failed to reconnect to ticket server.',
  'Cannot reconnect without a known ticket.',
];
/**
 * Messages Loop 0.18 raises only before a transaction is written to its
 * WebSocket. The vendor's `toCip103Error` keeps the text and assigns a code
 * (dist/index.js:2517-2541), so the exact message identifies the throw site.
 * Line numbers are in @fivenorth/loop-sdk 0.18.0 dist/index.js, the file the
 * package ships as its entry point.
 */
const NATIVE_PRESUBMIT_MESSAGES = new Set([
  // createTransactionHandlers and its account check (the bridge's `account`,
  // which runs at :3876, before the command id is recorded at :3893).
  'Another transaction is awaiting completion',
  'Account is not allocated',
  'Transaction parties must match the authorized account',
  'No authorized account',
  'Disconnect in progress',
  'Session changed during request',
  'Account metadata unavailable; the wallet backend requires CIP-0103 support',
  'Invalid account metadata',
  'Account and provider deployment metadata do not match',
  // The bridge's `account` (:4508, :4511) and Loop's session check behind it,
  // `Connection.verifySession` (:2756).
  'Session changed during account verification',
  'Account identity changed; reconnect required',
  'Invalid session verification response.',
  // `LoopSDK.requireProvider` (:4854), called by the bridge's `submitTransaction`
  // (:4524) before `Provider.sendRequest` starts.
  'SDK not connected. Call connect() and wait for acceptance first.',
  ...SEND_PRESUBMIT_MESSAGES,
  // A failed `fetch` (Chromium, WebKit, Firefox, Node). On this path the only
  // fetches are `verifySession` (:2740) and the provider status check (:2728,
  // whose failure the vendor catches at :4163-4165). `sendRequest` uses the
  // WebSocket only, so a fetch failure means nothing was sent.
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource.',
  'fetch failed',
  ...NATIVE_VALIDATION_MESSAGES,
]);
/** `Connection.verifySession` (:2749, :2751), reached through the bridge's `account`. */
const NATIVE_PRESUBMIT_PATTERN = /^Session verification failed with status \d{3}\.$/;

/** Loop's request timeout, which its own `transfer` uses (dist/index.js:2115). */
const TRANSFER_TIMEOUT_MS = 300_000;
/** Loop's default transfer expiry when the intent sets none (dist/index.js:2262). */
const TRANSFER_EXPIRY_MS = 24 * 60 * 60 * 1000;

/** Command ids remembered per page, for {@link NATIVE_COMMAND_REUSED}. */
const COMMAND_MEMORY = 512;

// Loop 0.18 caches its CIP provider over the first Connection. Re-initializing
// the SDK replaces that connection without replacing the provider. Share this
// ownership across adapter instances, including clients recreated after logout.
interface LoopRuntime {
  network: LoopNetwork;
  native: NativeProvider;
  owner: LoopAdapter | null;
  legacy: LoopProvider | null;
  closing: Promise<void> | null;
  /** Transaction events already emitted, so two vendor sources do not repeat one. */
  emitted: Set<string>;
  /** Command ids this page is currently submitting through `prepareExecuteAndWait`. */
  inflight: Set<string>;
  /**
   * What this page knows about each command id it passed to Loop.
   * `not-committed`: every call with the id was refused before signing, failed
   * on the ledger, or failed before it was sent. `maybe`: some call may have
   * committed. Bounded; a forgotten id is treated as `maybe`.
   */
  commands: Map<string, 'not-committed' | 'maybe'>;
  logout: () => void;
  route: (deliver: (owner: LoopAdapter) => void) => void;
  accept: (provider: LoopProvider) => void;
}

/**
 * One runtime per vendor singleton per page. Keyed on a global symbol rather
 * than module state, so a page that loads this package twice (CJS and ESM
 * builds) still initializes Loop once.
 */
const RUNTIMES_KEY = Symbol.for('@partylayer/adapter-loop/runtimes@1');
/**
 * The page key of PartyLayer's generic Loop path (the SDK's hosted Loop
 * profile). Loop must be initialized once per page, so when that path already
 * initialized it this adapter refuses instead of initializing it again; the
 * profile does the same for this adapter's key.
 */
const GENERIC_PAGE_KEY = Symbol.for('@partylayer/loop-page@1');
function genericPathOwns(loop: object): boolean {
  const pages = (globalThis as unknown as Record<symbol, WeakMap<object, unknown> | undefined>)[GENERIC_PAGE_KEY];
  return pages?.has(loop) === true;
}

function runtimes(): WeakMap<object, LoopRuntime> {
  const scope = globalThis as unknown as Record<symbol, WeakMap<object, LoopRuntime> | undefined>;
  return (scope[RUNTIMES_KEY] ??= new WeakMap());
}

/** A definite identity mismatch, as opposed to a transient connectivity failure. */
class LoopIdentityMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LoopIdentityMismatchError';
  }
}

interface LoopAttempt {
  kind: 'connect' | 'restore';
  revision: number;
  /** The wallet authorized this connect; failures after this must not revoke it. */
  approved: boolean;
  /** Loop's saved connect state when this attempt started using the runtime. */
  stored?: StoredLoopSession;
}

function loopNetwork(network: string): LoopNetwork | undefined {
  const short = network.replace(/^canton:/, '').replace(/^da-/, '');
  const alias = short === 'dev' ? 'devnet' : short === 'test' ? 'testnet' : short === 'main' ? 'mainnet' : short;
  return LOOP_NETWORKS.find(value => value === alias);
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

interface StoredLoopSession { ticketId?: string; preAuthorized: boolean }

/** The vendor's persisted connect state, read without touching the vendor singleton. */
function storedLoopSession(): StoredLoopSession {
  try {
    const parsed = record(JSON.parse(globalThis.localStorage?.getItem('loop_connect') ?? 'null'));
    if (!parsed) return { preAuthorized: false };
    const ticketId = nonempty(parsed.ticketId) ? parsed.ticketId : undefined;
    const preAuthorized = !!ticketId && nonempty(parsed.authToken) && nonempty(parsed.partyId) && nonempty(parsed.sessionId);
    return { ticketId, preAuthorized };
  } catch {
    return { preAuthorized: false };
  }
}

/**
 * Whether abandoning a connect must keep Loop's authorization: the user
 * approved it, or it is a silent reconnect from a saved pre-authorized ticket
 * that Loop has not replaced (no new ticket, so no QR was shown). Revoking then
 * would sign the user out over a timeout, an abort or a dispose.
 */
function keepsAuthorization(attempt: LoopAttempt): boolean {
  if (attempt.approved) return true;
  const stored = attempt.stored;
  return !!stored?.preAuthorized && storedLoopSession().ticketId === stored.ticketId;
}

/** Move a query string in `resource` into `query`; explicit query keys win. */
function splitResourceQuery(
  resource: string,
  query: Record<string, unknown> | undefined,
): { resource: string; query?: Record<string, unknown> } {
  const mark = resource.indexOf('?');
  if (mark < 0) return { resource, ...(query === undefined ? {} : { query }) };
  const hash = resource.indexOf('#', mark);
  const search = new URLSearchParams(resource.slice(mark + 1, hash < 0 ? undefined : hash));
  const parsed: Record<string, unknown> = {};
  for (const key of new Set(search.keys())) {
    const values = search.getAll(key);
    parsed[key] = values.length === 1 ? values[0] : values;
  }
  return { resource: resource.slice(0, mark), query: { ...parsed, ...query } };
}

function newCommandId(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random ?? `partylayer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * @deprecated `@partylayer/sdk`'s default client connects Loop through Loop's
 * own CIP-0103 provider on the generic discovery path. Remove `LoopAdapter`
 * from `adapters`/`additionalAdapters`; passing it keeps the old path during
 * the deprecation window.
 */
export class LoopAdapter implements WalletAdapter {
  readonly walletId = toWalletId('loop');
  readonly name = '5N Loop';

  supportsNetwork(network: NetworkId): network is LoopNetwork {
    return LOOP_NETWORKS.some(supported => supported === network);
  }

  private currentProvider: LoopProvider | null = null;
  private runtime: LoopRuntime | null = null;
  private revision = 0;
  private attempt: LoopAttempt | null = null;
  /** The party of the established session, while this adapter owns it. */
  private live: { partyId: string } | null = null;
  private cancelPending: (() => void) | null = null;
  /** The restore in progress, which a second restore of the same session joins. */
  private restoring: { partyId: string; network: LoopNetwork; result: Promise<Session | null> } | null = null;

  private async acquire(ctx: AdapterContext, revision: number): Promise<LoopRuntime> {
    const network = this.mapNetworkToLoop(ctx.network);
    const { loop } = await import('@fivenorth/loop-sdk');
    this.checkRevision(revision);
    const store = runtimes();
    for (;;) {
      let runtime = store.get(loop);
      if (runtime && runtime.network !== network) {
        throw new Error('Loop was initialized for another network. Reload the page before changing Loop networks.');
      }
      if (runtime?.closing) {
        // A canceled attempt or disconnect is still revoking its ticket. Wait for
        // it instead of failing the user's new click.
        // Bounded and cancelable, so a stuck revocation cannot block the click.
        const closing = runtime.closing;
        await this.bounded(() => closing.catch(() => {}), RELEASE_TIMEOUT_MS * 2);
        this.checkRevision(revision);
        continue;
      }
      const owner = runtime?.owner;
      if (owner && owner !== this) {
        // A previous client (destroyed, or built with fresh adapter instances)
        // may still hold an established session. Take it over; only an owner
        // that is waiting for the user's approval keeps the connection.
        if (owner.attempt?.kind === 'connect') {
          throw new Error('Another Loop adapter is connecting. Finish or cancel that connection first.');
        }
        owner.detach();
      }
      if (!runtime) runtime = this.createRuntime(loop, ctx, network);
      runtime.owner = this;
      this.runtime = runtime;
      this.currentProvider = null;
      this.live = null;
      return runtime;
    }
  }

  private createRuntime(loop: LoopSdk['loop'], ctx: AdapterContext, network: LoopNetwork): LoopRuntime {
    if (genericPathOwns(loop)) {
      throw new Error('Loop is in use on this page by the generic Loop path; reload to switch.');
    }
    // The callbacks target the current owner, rather than retaining a client
    // that was destroyed and recreated. Do not recreate the vendor singleton.
    const current: { runtime?: LoopRuntime } = {};
    loop.init({
      appName: ctx.appName, network,
      options: { openMode: 'popup', requestSigningMode: 'popup' },
      onAccept: provider => current.runtime?.accept(provider),
      onTransactionUpdate: payload => current.runtime?.route(owner => owner.emitTransaction(owner.mapTransactionUpdate(payload))),
    });
    const runtime: LoopRuntime = {
      network, native: loop.getCip103Provider(), owner: null, legacy: null, closing: null, emitted: new Set(), inflight: new Set(), commands: new Map(),
      logout: () => loop.logout(),
      route: deliver => {
        const owner = runtime.owner;
        if (owner && !runtime.closing) deliver(owner);
      },
      accept: provider => {
        if (runtime.closing) return;
        runtime.legacy = provider;
      },
    };
    current.runtime = runtime;
    const native = runtime.native as unknown as { on?: (event: string, listener: (payload: unknown) => void) => unknown };
    if (typeof native.on === 'function') {
      native.on('txChanged', event => runtime.route(owner => owner.onNativeTransaction(event)));
      native.on('accountsChanged', accounts => runtime.route(owner => owner.onNativeAccounts(accounts)));
      native.on('statusChanged', status => runtime.route(owner => owner.onNativeStatus(status)));
    }
    runtimes().set(loop, runtime);
    return runtime;
  }

  /** Give up ownership to a newer adapter. Late connect/restore results are ignored. */
  private detach(): void {
    ++this.revision;
    this.cancelPending?.();
    this.runtime = null;
    this.currentProvider = null;
    this.live = null;
  }

  /** Stop owning the runtime while keeping the vendor's authorization for a later silent connect. */
  private relinquish(runtime: LoopRuntime): void {
    if (runtime.owner === this && !runtime.closing) runtime.owner = null;
    if (this.runtime === runtime) this.runtime = null;
    this.currentProvider = null;
    this.live = null;
  }

  private checkRevision(revision: number): void {
    if (revision !== this.revision) throw new Error('Loop connection was canceled');
  }

  private async bounded<T>(work: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: (() => void) | undefined;
    const canceled = new Promise<never>((_, reject) => {
      cancel = () => reject(new Error('Loop connection was canceled'));
      this.cancelPending = cancel;
      timer = setTimeout(() => reject(new Error('Loop connection timed out')), timeoutMs);
    });
    try { return await Promise.race([work(), canceled]); }
    finally {
      clearTimeout(timer);
      if (this.cancelPending === cancel) this.cancelPending = null;
    }
  }

  private async liveAccount(runtime: LoopRuntime, revision: number, ctx: AdapterContext) {
    const status = await runtime.native.request({ method: 'status' });
    this.checkRevision(revision);
    if (!status.connection.isConnected) throw new Error('Loop wallet session is not connected');
    if (!status.connection.isNetworkConnected) {
      // Loop reports false when its backend says the ledger is unreachable, and
      // also whenever its 5-second provider health check fails or is slow
      // (dist/index.js:2727-2729, :4163-4165, :4169-4172). Neither means the
      // session is invalid, and the network checked below comes from the
      // account, not from that check (:4181). So this does not refuse the
      // session: a ledger request made during the outage fails on its own.
      ctx.logger.warn('Loop reports its ledger network as unreachable; keeping the session', {
        reason: (status.connection as { networkReason?: unknown }).networkReason,
      });
    }
    const account = await runtime.native.request({ method: 'getPrimaryAccount' });
    this.checkRevision(revision);
    if (!account.partyId) throw new Error('Loop wallet reported no account');
    if (loopNetwork(account.networkId) !== runtime.network
      || loopNetwork(status.network?.networkId ?? '') !== runtime.network) {
      throw new LoopIdentityMismatchError('Loop wallet account or active network does not match the requested network');
    }
    if (!runtime.legacy || runtime.legacy.party_id !== account.partyId) {
      throw new Error('Loop provider identity does not match the authorized account');
    }
    this.currentProvider = runtime.legacy;
    return account;
  }

  private async release(runtime: LoopRuntime, clearPendingUi = false): Promise<void> {
    if (runtime.owner !== this) return;
    this.currentProvider = null;
    this.live = null;
    if (clearPendingUi && !runtime.closing) {
      // Native disconnect waits for remote ticket revocation before closing the
      // local UI. Logout clears the UI synchronously and starts that revocation;
      // native cleanup then sees no ticket, so it cannot revoke it twice.
      try { runtime.logout(); } catch { /* Continue with native cleanup. */ }
    }
    runtime.closing ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // Loop's ticket revocation fetch has no timeout. Bound it, then clear
        // locally as for any other failed revocation.
        await Promise.race([
          runtime.native.request({ method: 'disconnect' }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Loop ticket revocation timed out')), RELEASE_TIMEOUT_MS);
          }),
        ]);
      } catch (error) {
        // A failed ticket revocation must not keep a cached local authorization.
        // Vendor logout clears only Loop's own session and pending requests.
        runtime.logout();
        throw error;
      } finally {
        clearTimeout(timer);
        runtime.legacy = null;
        runtime.owner = null;
        if (this.runtime === runtime) this.runtime = null;
        this.currentProvider = null;
        runtime.closing = null;
      }
    })();
    await runtime.closing;
  }

  /** Emit a transaction status once, whichever vendor source reported it first. */
  private emitTransaction(update: LoopTxStatusEvent): void {
    const emitted = this.runtime?.emitted;
    if (emitted) {
      const keys = [
        update.commandId ? `${update.status}:command:${update.commandId}` : '',
        update.txId ? `${update.status}:update:${update.txId}` : '',
      ].filter(Boolean);
      const repeated = keys.some(key => emitted.has(key));
      for (const key of keys) emitted.add(key);
      while (emitted.size > 512) emitted.delete(emitted.values().next().value as string);
      if (repeated) return;
    }
    this.dispatch('txStatus', update);
  }

  /** Translate Loop's native CIP-0103 `txChanged` event. */
  private onNativeTransaction(event: unknown): void {
    const tx = record(event);
    if (!tx || !nonempty(tx.commandId)) return;
    const payload = record(tx.payload);
    if ((tx.status === 'pending' || tx.status === 'signed') && this.runtime?.inflight.has(tx.commandId)
      && this.progressed.get(tx.commandId) !== 'signed') {
      this.progressed.set(tx.commandId, tx.status);
    }
    switch (tx.status) {
      case 'pending':
        return this.emitTransaction({ status: 'pending', commandId: tx.commandId, raw: event });
      case 'signed': {
        // Loop 0.18 sends `{ signature, signedBy, party }` (dist/index.js:3942-3946).
        const signed = nonempty(payload?.signature) && nonempty(payload?.signedBy) && nonempty(payload?.party)
          ? { signature: payload.signature, signedBy: payload.signedBy, party: payload.party }
          : undefined;
        return this.emitTransaction({ status: 'signed', commandId: tx.commandId, ...(signed ? { payload: signed } : {}), raw: event });
      }
      case 'executed': {
        // Only a Canton update id (1220 multihash) proves a commit.
        if (!isCantonUpdateId(payload?.updateId)) return;
        return this.emitTransaction({
          status: 'committed', commandId: tx.commandId, txId: payload.updateId, updateId: payload.updateId,
          ...(validOffset(payload.completionOffset) ? { completionOffset: payload.completionOffset } : {}),
          raw: event,
        });
      }
      case 'failed':
        // Loop sends the same `failed` event for a user refusal (4001) and a
        // ledger rejection (-32003). For a command this page is submitting, the
        // call's own result says which, and submitNative reports it.
        if (this.runtime?.inflight.has(tx.commandId)) return;
        return this.emitTransaction({ status: 'failed', commandId: tx.commandId, raw: event });
      default:
    }
  }

  private onNativeAccounts(accounts: unknown): void {
    const live = this.live;
    const runtime = this.runtime;
    if (!live || !runtime) return;
    const primary = record(Array.isArray(accounts) ? accounts[0] : undefined);
    if (!primary) return this.expire('Loop wallet session ended');
    if (primary.partyId !== live.partyId) return this.expire('Loop wallet account changed');
    if (typeof primary.networkId === 'string' && loopNetwork(primary.networkId) !== runtime.network) {
      this.expire('Loop wallet network changed');
    }
  }

  private onNativeStatus(status: unknown): void {
    if (!this.live) return;
    // A ledger connectivity blip (`isNetworkConnected: false`) is not an expiry.
    if (record(record(status)?.connection)?.isConnected === false) this.expire('Loop wallet session ended');
  }

  /** The vendor session ended on its own; it has nothing left to revoke. */
  private expire(reason: string): void {
    const live = this.live;
    const runtime = this.runtime;
    if (!live || !runtime) return;
    ++this.revision;
    this.cancelPending?.();
    if (runtime.owner === this && !runtime.closing) {
      runtime.owner = null;
      runtime.legacy = null;
    }
    this.runtime = null;
    this.currentProvider = null;
    this.live = null;
    this.dispatch('sessionExpired', { walletId: this.walletId, partyId: live.partyId, reason });
  }

  /**
   * Handlers registered through {@link on}, dispatched by the SDK hooks wired in
   * `connect()`.
   *
   * A registry rather than passing handlers straight to `loop.init` because the
   * hooks are fixed at init time, inside connect, while a consumer subscribes
   * whenever it likes — usually before connecting. Same shape as the Console
   * adapter's `transferWaiters`: one subscription at the SDK, many listeners
   * above it.
   */
  private readonly listeners = new Map<LoopAdapterEvent, Set<(payload: unknown) => void>>();

  /**
   * Progress Loop reported for each command this page is submitting: the wallet
   * received it (`pending`) or signed it (`signed`). Read by
   * {@link nativeSubmitError}, so an error after the send is never "not sent".
   */
  private readonly progressed = new Map<string, 'pending' | 'signed'>();

  /**
   * Turn Loop's `RunTransactionResponse` into core's transaction vocabulary.
   *
   * A method, not a closure inside `connect()`, so it can be tested without
   * standing up a wallet popup. The mapping follows the vendor's README:
   * "On success it also includes update_id and update_data (ledger transaction
   * tree); on failure it includes status: 'failed' and error.error_message."
   * `status` is only set on the failure path, so a payload carrying an
   * `update_id` and no status is a committed ledger update.
   */
  private mapTransactionUpdate(payload: unknown): LoopTxStatusEvent {
    const p = payload as
      | {
          command_id?: string;
          submission_id?: string;
          update_id?: string;
          update_data?: unknown;
          status?: 'succeeded' | 'failed';
          error?: { error_message?: string };
        }
      | null
      | undefined;

    const failed = p?.status === 'failed' || !!p?.error;
    // Only a Canton update id (1220 multihash) proves a commit; any other
    // value (a UUID, a submission id) is reported as no update id at all.
    const updateId = isCantonUpdateId(p?.update_id) ? p.update_id : undefined;
    const status: TransactionStatus = failed
      ? 'failed'
      : updateId
        ? 'committed'
        : 'submitted';

    return {
      status,
      ...(updateId ? { txId: updateId } : {}),
      ...(status === 'committed' ? { updateId } : {}),
      commandId: p?.command_id,
      submissionId: p?.submission_id,
      error: p?.error?.error_message,
      // The ledger transaction tree, passed through untouched: its shape is
      // Loop's, not ours to reinterpret.
      raw: p?.update_data ?? p,
    };
  }

  /** Fan a hook payload out to whoever subscribed. Never throws into the SDK. */
  private dispatch(event: LoopAdapterEvent, payload: unknown): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      try {
        handler(payload);
      } catch {
        // A consumer's handler must not break the wallet's callback.
      }
    }
  }

  /**
   * Subscribe to wallet events.
   *
   * This is what makes the `events` capability true. The sources are Loop's
   * native provider events and the `onTransactionUpdate` hook fixed at
   * `loop.init()`; see {@link LoopAdapterEvent}. Only the adapter that currently
   * owns the Loop connection receives them.
   *
   * Signature matches the Console adapter's deliberately, so a consumer writes
   * the same code against either wallet.
   */
  on(event: LoopAdapterEvent, handler: (payload: unknown) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  getCapabilities(): CapabilityKey[] {
    return [
      'connect',
      'disconnect',
      'restore',
      'signMessage',
      'submitTransaction',
      'ledgerApi',
      // Loop satisfies both halves of the transfer contract: the SDK's own
      // transfer() takes the intent (recipient, amount, instrument AND its
      // admin, memo, deadline) and prompts in the popup, and in 'wait' mode
      // RunTransactionResponse carries the real update_id.
      'transfer',
      'events',
      'popup',
    ];
  }

  /**
   * Detect if Loop SDK is available.
   *
   * Loop uses QR code / popup flow — no browser extension needed.
   * Always returns true in browser environments since the SDK is
   * bundled as a dependency.
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    if (typeof window === 'undefined') {
      return {
        installed: false,
        availability: { kind: 'unknown', reason: 'No browser environment' },
        reason: 'Browser environment required',
      };
    }

    // Loop is reached by scanning a QR with the phone app, or a popup. There is
    // no extension and no injected global — nothing on this machine to probe.
    // This used to answer `installed: true`, which the picker rendered as a
    // ready tile for a wallet that was never installed. `no-local-install` is
    // the true answer and tells the picker to say how it opens instead.
    return {
      installed: false,
      availability: { kind: 'no-local-install' },
      reason: 'Scan the QR with the Loop app — nothing is installed locally',
    };
  }

  /**
   * Connect to Loop Wallet.
   *
   * Flow:
   * 1. Initialize Loop SDK with app name and network
   * 2. Call connect() which first tries autoConnect (session restore)
   * 3. If no cached session, opens QR code overlay for user to scan
   * 4. User scans QR with Loop mobile app or approves in popup
   * 5. onAccept callback receives provider with party_id
   */
  async connect(
    ctx: AdapterContext,
    opts?: {
      timeoutMs?: number;
      partyId?: PartyId;
      signal?: AbortSignal;
    },
  ): Promise<AdapterConnectResult> {
    if (opts?.signal?.aborted) throw new Error('Loop connection was canceled');
    if (this.attempt?.kind === 'connect') throw new Error('A Loop connection attempt is already in progress');
    // A user's click outranks the silent startup restore: retire it. The
    // restore sees the new revision and returns null without touching Loop.
    if (this.attempt?.kind === 'restore') this.cancelPending?.();
    const revision = ++this.revision;
    const attempt: LoopAttempt = { kind: 'connect', revision, approved: false };
    this.attempt = attempt;
    this.live = null;
    let runtime: LoopRuntime | undefined;
    // An attempt still waiting for a NEW approval: cancel its approval UI and
    // ticket. An approved attempt, or a silent reconnect from a saved
    // authorization: keep that authorization for the next attempt.
    const abandon = (target: LoopRuntime, err?: unknown) => {
      if (err instanceof LoopIdentityMismatchError || !keepsAuthorization(attempt)) {
        void this.release(target, true).catch(() => {});
      } else {
        this.relinquish(target);
      }
    };
    const abort = () => {
      if (revision !== this.revision) return;
      ++this.revision;
      this.cancelPending?.();
      if (runtime && this.runtime === runtime) abandon(runtime);
    };
    opts?.signal?.addEventListener('abort', abort, { once: true });
    try {
      if (typeof window === 'undefined') throw new WalletNotInstalledError(this.walletId, 'Browser environment required');
      runtime = await this.acquire(ctx, revision);
      this.checkRevision(revision);
      // Read after any earlier cleanup finished, so it reflects what Loop will use.
      const stored = storedLoopSession();
      attempt.stored = stored;
      const active = runtime;
      return await this.bounded(async () => {
        // Loop's ledger health flag on the result is advisory; see liveAccount.
        await this.nativeConnect(active, revision, stored, ctx);
        this.checkRevision(revision);
        attempt.approved = true;
        const account = await this.liveAccount(active, revision, ctx);
        if (opts?.partyId && account.partyId !== opts.partyId) {
          throw new LoopIdentityMismatchError('Loop connected account does not match the requested party');
        }
        const preapproval = this.currentProvider ? await this.readPreapproval(this.currentProvider, ctx) : {};
        this.checkRevision(revision);
        this.live = { partyId: account.partyId };
        return {
          partyId: toPartyId(account.partyId),
          // The application's configured network id; Loop's alias was verified equal.
          session: { walletId: this.walletId, network: ctx.network, createdAt: Date.now(), ...preapproval },
          capabilities: this.getCapabilities(),
        };
      }, opts?.timeoutMs ?? 300000);
    } catch (err) {
      // Never reopen after approval or replay writes. Revoke only an unapproved
      // ticket or a definitely mismatched identity.
      if (runtime && revision === this.revision) {
        ++this.revision;
        abandon(runtime, err);
      }
      throw mapUnknownErrorToPartyLayerError(err, { walletId: this.walletId, phase: 'connect', transport: 'popup' });
    } finally {
      opts?.signal?.removeEventListener('abort', abort);
      if (this.attempt === attempt) this.attempt = null;
    }
  }

  /**
   * Native connect, retried exactly once when Loop rejects a saved
   * authorization before the user saw anything: the attempt began from a
   * pre-authorized `loop_connect`, Loop answered "unauthorized" (4100), and no
   * new connect ticket (QR) was issued. The vendor has already cleared the stale
   * session by then; logout makes sure, and the retry opens a fresh QR.
   * A rejection (4001), timeout or any failure after a new ticket is never retried.
   */
  private async nativeConnect(
    runtime: LoopRuntime,
    revision: number,
    stored: StoredLoopSession,
    ctx: AdapterContext,
  ): Promise<{ isConnected: boolean; isNetworkConnected: boolean }> {
    try {
      return await runtime.native.request({ method: 'connect' });
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      const now = storedLoopSession();
      const freshTicket = now.ticketId !== undefined && now.ticketId !== stored.ticketId;
      if (code !== 4100 || !stored.preAuthorized || freshTicket || revision !== this.revision) throw err;
      ctx.logger.info('Loop rejected the saved authorization; starting a new connection', {
        error: (err as Error)?.message,
      });
      runtime.legacy = null;
      try { runtime.logout(); } catch { /* Stale local state only. */ }
      this.checkRevision(revision);
      return await runtime.native.request({ method: 'connect' });
    }
  }

  /**
   * Read the wallet's payout-preapproval signal via the SDK's getAccount(),
   * mapping the SDK's snake_case fields to our camelCase session fields. Purely
   * a passthrough of what the wallet reports; nothing is inferred. Best-effort:
   * any failure is logged and yields an empty object so connect still succeeds.
   */
  private async readPreapproval(
    provider: LoopProvider,
    ctx: AdapterContext,
  ): Promise<Pick<Session, 'hasPreapproval' | 'utilityPreapprovalAdmins'>> {
    try {
      const account = await provider.getAccount();
      return {
        hasPreapproval: account.has_preapproval,
        utilityPreapprovalAdmins: account.utility_preapproval_admins,
      };
    } catch (err) {
      ctx.logger.debug('Loop getAccount() failed; preapproval signal unavailable', {
        error: (err as Error)?.message,
      });
      return {};
    }
  }

  /**
   * Disconnect from Loop Wallet.
   *
   * Revokes the Loop ticket through the native provider. If the remote
   * revocation fails, Loop's local session is still cleared, so the PartyLayer
   * session ends either way; the failure is logged rather than thrown, which
   * would otherwise leave the client holding a dead session.
   */
  async disconnect(ctx: AdapterContext, _session: Session): Promise<void> {
    ++this.revision;
    this.cancelPending?.();
    this.live = null;
    if (this.runtime) {
      try { await this.release(this.runtime); }
      catch (err) {
        ctx.logger.warn('Loop could not revoke the wallet authorization remotely; the local session was cleared', {
          error: (err as Error)?.message,
        });
      }
    }
    this.currentProvider = null;
  }

  /**
   * Release this client without revoking an established vendor authorization.
   * SDK destruction can preserve the ticket for a subsequent client's silent
   * restore. Only a connect still awaiting approval tears down its UI/ticket.
   */
  dispose(): void {
    ++this.revision;
    this.cancelPending?.();
    const runtime = this.runtime;
    if (runtime?.owner === this) {
      if (this.attempt?.kind === 'connect' && !keepsAuthorization(this.attempt)) {
        void this.release(runtime, true).catch(() => {});
      } else if (!runtime.closing) {
        runtime.owner = null;
      }
    }
    this.runtime = null;
    this.currentProvider = null;
    this.live = null;
    this.listeners.clear();
  }

  /**
   * Restore by inspecting the saved authorization without opening a connect UI.
   *
   * Loop's ledger health flag (`isNetworkConnected: false`) does not refuse the
   * session; only a disconnected session, a missing account or a mismatch does.
   * A failure that may be transient (timeout, a status error) only releases
   * ownership: the Loop authorization survives and the next click reconnects
   * silently. Only a definite party or network mismatch revokes it.
   */
  async restore(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    if (typeof window === 'undefined') return null;
    if (persisted.expiresAt !== undefined && Date.now() >= persisted.expiresAt) return null;
    const network = loopNetwork(ctx.network);
    if (!network || loopNetwork(persisted.network) !== network) return null;
    // An app can pass one adapter instance to several clients, for example
    // across a React StrictMode remount. A second client's restore joins the
    // first one for the same party and network. Answering null would make that
    // client delete the saved session and report it expired.
    const pending = this.restoring;
    if (pending && this.attempt?.kind === 'restore' && pending.partyId === persisted.partyId && pending.network === network) {
      const restored = await pending.result;
      return restored ? { ...persisted, walletId: this.walletId, network: ctx.network } : null;
    }
    if (this.attempt) return null;
    const result = this.restoreNow(ctx, persisted);
    const entry = { partyId: persisted.partyId as string, network, result };
    this.restoring = entry;
    try { return await result; }
    finally { if (this.restoring === entry) this.restoring = null; }
  }

  private async restoreNow(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    const revision = ++this.revision;
    const attempt: LoopAttempt = { kind: 'restore', revision, approved: false };
    this.attempt = attempt;
    let runtime: LoopRuntime | undefined;
    try {
      runtime = await this.acquire(ctx, revision);
      this.checkRevision(revision);
      const active = runtime;
      const account = await this.bounded(async () => {
        const live = await this.liveAccount(active, revision, ctx);
        if (live.partyId !== persisted.partyId) {
          throw new LoopIdentityMismatchError('Stored Loop account does not match the live account');
        }
        return live;
      }, RESTORE_TIMEOUT_MS);
      this.checkRevision(revision);
      this.live = { partyId: account.partyId };
      return { ...persisted, walletId: this.walletId, network: ctx.network };
    } catch (err) {
      if (runtime && revision === this.revision) {
        ++this.revision;
        if (err instanceof LoopIdentityMismatchError) void this.release(runtime).catch(() => {});
        else this.relinquish(runtime);
      }
      ctx.logger.debug('Loop session is not restorable', err);
      return null;
    } finally {
      if (this.attempt === attempt) this.attempt = null;
    }
  }

  /**
   * Sign a message.
   */
  async signMessage(
    ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    try {
      if (!this.currentProvider) {
        throw new Error('Not connected to Loop Wallet');
      }

      ctx.logger.debug('Signing message with Loop Wallet', {
        sessionId: session.sessionId,
        messageLength: params.message.length,
      });

      // Loop types this result as `any`. Its own CIP-0103 handler accepts a string
      // or `{ signature }` (dist/index.js:4281), so this does too. The native
      // handler is not used: it checks the account and provider status before
      // opening the signing window, which can cost the click's popup permission.
      const result: unknown = await this.currentProvider.signMessage(params.message);
      const signature = typeof result === 'string' ? result : record(result)?.signature;
      if (!nonempty(signature)) {
        throw new Error(`Loop returned an invalid message signature: ${safePreview(result)}`);
      }

      return {
        signature: toSignature(signature),
        partyId: session.partyId,
        message: params.message,
        nonce: params.nonce,
        domain: params.domain,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'signMessage',
        transport: 'popup',
        details: {
          sessionId: session.sessionId,
        },
      });
    }
  }

  /**
   * Sign a transaction.
   *
   * Loop SDK combines signing and submission. For sign-only,
   * throw CapabilityNotSupportedError.
   */
  async signTransaction(
    _ctx: AdapterContext,
    _session: Session,
    _params: SignTransactionParams,
  ): Promise<SignedTransaction> {
    throw new CapabilityNotSupportedError(
      this.walletId,
      'signTransaction — Loop SDK combines signing and submission. Use submitTransaction instead.',
    );
  }

  /**
   * Submit a transaction.
   *
   * With a connected native session, this is ONE call to Loop's CIP-0103
   * `prepareExecuteAndWait`, which prepares, asks the user to sign, submits and
   * waits for the ledger. The receipt carries the ledger `updateId`,
   * `completionOffset` and `commandId`. It is never resubmitted:
   *
   * - preparation failures (nothing reached the wallet) are reported with
   *   `details.stage: 'prepare'`, `details.submitted: false` and
   *   `details.transactionStatus: 'failed'`;
   * - 4001 before signing is `USER_REJECTED`; -32003 is a ledger rejection
   *   (`details.transactionStatus: 'failed'`);
   * - anything else after the send is `SUBMISSION_OUTCOME_UNKNOWN` with the
   *   command id to confirm on the ledger.
   *
   * Without a native session (legacy providers only), the vendor's legacy
   * `submitTransaction` acknowledgement is returned as before.
   */
  async submitTransaction(
    ctx: AdapterContext,
    session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    const runtime = this.runtime;
    if (runtime && runtime.owner === this && !runtime.closing && this.currentProvider) {
      return this.submitNative(ctx, session, runtime, params);
    }
    try {
      if (!this.currentProvider) {
        throw new Error('Not connected to Loop Wallet');
      }

      ctx.logger.debug('Submitting transaction with Loop Wallet', {
        sessionId: session.sessionId,
      });

      const result = await this.currentProvider.submitTransaction(
        // Passthrough: signedTx is opaque, the caller owns its shape.
        params.signedTx as unknown as LoopSubmitPayload,
        {
          message: 'Submit transaction via PartyLayer',
        },
      );

      // Loop SDK resolves with whatever the wallet server sent back in
      // the response payload. On success it's `{ command_id, submission_id }`,
      // but empty or rejected responses can come through as undefined / {}.
      // Guard before dereferencing so consumers don't see an opaque
      // "Cannot read properties of undefined" or "Unexpected end of JSON
      // input" — give them an actionable error instead.
      const r = result as
        | { command_id?: string; submission_id?: string; update_id?: string }
        | null
        | undefined;
      if (!r || typeof r.command_id !== 'string') {
        // Do not use words like "rejected"/"denied"/"cancelled" here — the
        // core error mapper auto-classifies those as UserRejectedError and
        // replaces the message, which would hide the actionable hint below.
        throw new Error(
          `Loop Wallet submitTransaction returned an unexpected response shape. `
          + `Expected { command_id, submission_id } but received ${safePreview(r)}. `
          + `Likely the popup closed before confirmation or the wallet server returned an error payload. `
          + `Ensure the Daml template ID uses the fully-qualified package-prefixed form `
          + `(e.g. '#splice-amulet:Splice.Amulet:Amulet') — Loop does not accept the short Canton form.`,
        );
      }

      // `updateId` was `submission_id ?? command_id`. Neither is an update id: a
      // submission id identifies the request, a command id identifies the
      // command. The SDK's own response carries `update_id`, which went unread.
      // It is reported when present and OMITTED when absent, so a caller can
      // tell "no update id" from "here is one".
      //
      // `transactionHash` is no longer set to the command id. Loop reports no
      // transaction hash, so the field is omitted; the command id is reported
      // under `commandId`, where it belongs. Reading a command id from a field
      // named `transactionHash` is the same class of error as reading a
      // fabricated one — the name is what a caller trusts.
      // An update id that is not a Canton update id (1220 multihash) does not
      // prove a commit; the command may still be in flight.
      if (nonempty(r.update_id) && !isCantonUpdateId(r.update_id)) {
        throw new SubmissionOutcomeUnknownError(
          `Loop returned ${safePreview(r.update_id)} as the update id of command ${r.command_id}, which is not a Canton update id. `
          + 'It may still commit; confirm it on the ledger and do not resubmit.',
          { walletId: this.walletId, sessionId: session.sessionId, commandId: r.command_id },
        );
      }
      return {
        submittedAt: Date.now(),
        commandId: r.command_id,
        ...(isCantonUpdateId(r.update_id) ? { updateId: r.update_id } : {}),
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'submitTransaction',
        transport: 'popup',
        details: {
          sessionId: session.sessionId,
        },
      });
    }
  }

  private async submitNative(
    ctx: AdapterContext,
    session: Session,
    runtime: LoopRuntime,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    const payload = this.nativeTransaction(ctx, params);
    const commandId = payload.commandId as string;
    const submittedAt = Date.now();
    const base = { walletId: this.walletId, sessionId: session.sessionId, commandId };
    if (runtime.inflight.has(commandId)) {
      // A second call with the same id (a double click with an app-chosen id).
      // The first call owns this command; its outcome is still pending.
      throw new SubmissionOutcomeUnknownError(
        `Loop is already submitting command ${commandId}. Wait for that result or confirm it on the ledger; do not resubmit.`,
        base,
      );
    }
    let result: unknown;
    const earlier = runtime.commands.get(commandId);
    // Until this call ends with a definite "not committed", it may commit.
    this.rememberCommand(runtime, commandId, 'maybe');
    runtime.inflight.add(commandId);
    this.progressed.delete(commandId);
    try {
      result = await runtime.native.request({ method: 'prepareExecuteAndWait', params: payload as never });
    } catch (err) {
      const error = this.nativeSubmitError(err, base, earlier === 'not-committed', this.progressed.get(commandId));
      // Every outcome other than SUBMISSION_OUTCOME_UNKNOWN is definite: refused
      // before signing, rejected by the ledger, or never sent.
      if (error.code !== 'SUBMISSION_OUTCOME_UNKNOWN' && earlier !== 'maybe') {
        this.rememberCommand(runtime, commandId, 'not-committed');
      }
      // Only a command Loop actually received has a terminal status. A
      // preparation error must not mark (or suppress later events for) an id.
      // A refusal before signing is `rejected`, matching the client's report.
      const code = (err as { code?: unknown } | null)?.code;
      if (code === 4001) this.emitTransaction({ status: 'rejected', commandId, raw: { error: error.message } });
      if (code === -32003) this.emitTransaction({ status: 'failed', commandId, raw: { error: error.message } });
      throw error;
    } finally {
      runtime.inflight.delete(commandId);
      this.progressed.delete(commandId);
    }
    const tx = record(record(result)?.tx);
    const executed = record(tx?.payload);
    const updateId = executed?.updateId;
    const completionOffset = executed?.completionOffset;
    if (tx?.status !== 'executed' || !isCantonUpdateId(updateId) || !validOffset(completionOffset)) {
      throw new SubmissionOutcomeUnknownError(
        `Loop returned no ledger update for command ${commandId}. It may still commit; confirm it on the ledger and do not resubmit.`,
        base,
      );
    }
    if (nonempty(tx.commandId) && tx.commandId !== commandId) {
      throw new SubmissionOutcomeUnknownError(
        `Loop reported command ${tx.commandId} for submitted command ${commandId}. Confirm update ${updateId} on the ledger and do not resubmit.`,
        { ...base, reportedCommandId: tx.commandId, updateId },
      );
    }
    this.emitTransaction({ status: 'committed', commandId, txId: updateId, updateId, completionOffset, raw: result });
    return {
      submittedAt,
      commandId,
      updateId,
      completionOffset,
      transactionHash: toTransactionHash(updateId),
    };
  }

  /**
   * Narrow `signedTx` to what Loop's `prepareExecuteAndWait` validator accepts
   * (it rejects any other key) and give it a command id, so an unknown outcome
   * can always be confirmed by command id.
   */
  private nativeTransaction(ctx: AdapterContext, params: SubmitTransactionParams): Record<string, unknown> {
    let value: unknown = Object.prototype.hasOwnProperty.call(params, 'signedTx') ? params.signedTx : params;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { value = undefined; }
    }
    const source = record(value);
    if (!source || !Array.isArray(source.commands) || source.commands.length === 0) {
      throw this.preparationError('signedTx must be a command payload object with a non-empty commands array', {
        walletId: this.walletId,
      });
    }
    const payload: Record<string, unknown> = {};
    for (const key of NATIVE_TRANSACTION_KEYS) {
      if (source[key] !== undefined) payload[key] = source[key];
    }
    const dropped = Object.keys(source).filter(key => !(NATIVE_TRANSACTION_KEYS as readonly string[]).includes(key) && source[key] !== undefined);
    if (dropped.length > 0) {
      ctx.logger.warn('Loop accepts only CIP-0103 prepareExecute fields; ignoring the others', { dropped });
    }
    if (!nonempty(payload.commandId)) payload.commandId = newCommandId();
    return payload;
  }

  private preparationError(message: string, details: Record<string, unknown>, cause?: unknown, code: ErrorCode = 'TRANSPORT_ERROR'): PartyLayerError {
    return new PartyLayerError(`Loop could not prepare the transaction: ${message}`, code, {
      cause,
      details: { ...details, stage: 'prepare', submitted: false, transactionStatus: 'failed' },
    });
  }

  private rememberCommand(runtime: LoopRuntime, commandId: string, state: 'not-committed' | 'maybe'): void {
    runtime.commands.delete(commandId);
    runtime.commands.set(commandId, state);
    while (runtime.commands.size > COMMAND_MEMORY) runtime.commands.delete(runtime.commands.keys().next().value as string);
  }

  /**
   * Map a native `prepareExecuteAndWait` failure without ever guessing a failure.
   * `earlierNotCommitted`: every earlier call with this command id ended without
   * committing, so Loop's refusal of the reused id leaves nothing pending.
   * `progressed`: the wallet already reported this call (`pending` or `signed`),
   * so it was sent. Only a ledger rejection (-32003) or a refusal before signing
   * (4001 without `signed`) is then definite; anything else is unknown.
   */
  private nativeSubmitError(
    err: unknown,
    base: { walletId: string; sessionId: string; commandId: string },
    earlierNotCommitted = false,
    progressed?: 'pending' | 'signed',
  ): PartyLayerError {
    const source = err as { code?: unknown; message?: unknown; data?: unknown } | null;
    const code = source?.code;
    const message = typeof source?.message === 'string' ? source.message : String(err);
    const details = { ...base, loopCode: code, originalMessage: message };
    if (code === 4001 && progressed !== 'signed') {
      // Loop reports 4001 only before signing; after signing it reports -32002.
      return new UserRejectedError('submitTransaction', { ...details, submitted: false, transactionStatus: 'rejected' });
    }
    if (code === -32003) {
      return new TransportError(`Loop reported that the ledger rejected command ${base.commandId}: ${message}`, err, {
        ...details, transactionStatus: 'failed',
      });
    }
    if (code === -32602 && message === NATIVE_COMMAND_REUSED) {
      if (earlierNotCommitted) {
        // This call was refused before it was sent (dist/index.js:3891-3892),
        // and no earlier call with the id committed. Nothing is pending.
        const unsent: Record<string, unknown> = { ...details, reusedCommandId: base.commandId };
        delete unsent.commandId;
        return this.preparationError(
          `Loop does not accept command id ${base.commandId} again on this page. The earlier attempt did not commit; `
          + 'retry with a new command id.',
          unsent,
          err,
        );
      }
      return new SubmissionOutcomeUnknownError(
        `Loop already received command ${base.commandId} on this page. It may have committed; confirm it on the ledger and do not resubmit under a new id.`,
        details,
        err,
      );
    }
    if (!progressed && typeof code === 'number' && (
      NATIVE_PRESUBMIT_MESSAGES.has(message) || NATIVE_PRESUBMIT_PATTERN.test(message) || NATIVE_VALIDATION_PATTERN.test(message)
    )) {
      // Nothing was sent, so no command id is reported: the caller may still
      // send this id, and it must not be read as a failed command.
      const unsent: Record<string, unknown> = { ...details };
      delete unsent.commandId;
      return this.preparationError(message, unsent, err, message === 'No authorized account' ? 'SESSION_EXPIRED' : 'TRANSPORT_ERROR');
    }
    return new SubmissionOutcomeUnknownError(
      `Loop did not report the outcome of command ${base.commandId} (${message}). It may still commit; confirm it on the ledger and do not resubmit.`,
      details,
      err,
    );
  }

  /**
   * Request a typed transfer.
   *
   * The wallet owns the transfer: Loop's backend builds the command from the
   * intent, and the wallet shows it for approval, signs and submits it.
   * PartyLayer builds no command. This runs the two steps of Loop's own
   * `Provider.transfer` (dist/index.js:2245-2291) separately, so the result says
   * which step failed:
   *
   * 1. `Connection.prepareTransfer` asks Loop's backend for the command
   *    (one fetch, :2689-2726). A failure here sent nothing to the wallet and is
   *    a preparation failure (`details.stage: 'prepare'`, `submitted: false`).
   * 2. `Provider.submitCip103Transaction` sends it in wait mode with a command id
   *    and a progress listener (:2235-2244), the call Loop's CIP-0103 provider
   *    uses. The wallet's refusal before a `signed` progress frame is
   *    `USER_REJECTED`; a reported failure is `details.transactionStatus:
   *    'failed'`; anything else, such as a timeout, a closed window or a lost
   *    session, is `SUBMISSION_OUTCOME_UNKNOWN` with the command id. It is
   *    never resubmitted.
   *
   * Success requires a Canton update id (`update_id`); a submission or command
   * id is never reported in its place.
   */
  async requestTransfer(
    ctx: AdapterContext,
    session: Session,
    intent: TransferIntent,
  ): Promise<TransferResult> {
    // Defensive: the client narrows before calling, but an adapter can be driven
    // directly, and the allowlist is what keeps a caller-supplied option away
    // from the wallet.
    const safe = toTransferIntent(intent);
    const memo = this.loopMemoFor(safe);
    const provider = this.currentProvider;
    const base = { walletId: this.walletId, sessionId: session.sessionId };
    if (!provider) {
      throw this.preparationError('Not connected to Loop Wallet', base);
    }
    ctx.logger.debug('Requesting transfer via Loop Wallet', { sessionId: session.sessionId });

    let prepared: Awaited<ReturnType<LoopProvider['connection']['prepareTransfer']>>;
    try {
      // The same request Loop's `transfer` builds (dist/index.js:2246-2275).
      prepared = await provider.connection.prepareTransfer(provider.getAuthToken(), {
        recipient: safe.receiver,
        amount: safe.amount,
        instrument: { instrument_id: safe.instrumentId.id, instrument_admin: safe.instrumentId.admin },
        requested_at: new Date().toISOString(),
        execute_before: safe.executeBefore ?? new Date(Date.now() + TRANSFER_EXPIRY_MS).toISOString(),
        ...(memo === undefined ? {} : { memo }),
      });
    } catch (err) {
      throw this.preparationError(err instanceof Error ? err.message : String(err), base, err);
    }

    const commandId = newCommandId();
    const details = { ...base, commandId };
    let signed = false;
    let result: unknown;
    try {
      result = await provider.submitCip103Transaction(
        {
          commands: prepared.commands,
          commandId,
          actAs: prepared.actAs,
          readAs: prepared.readAs,
          disclosedContracts: prepared.disclosedContracts,
          synchronizerId: prepared.synchronizerId,
          packageIdSelectionPreference: prepared.packageIdSelectionPreference,
        } as Parameters<LoopProvider['submitCip103Transaction']>[0],
        progress => {
          const status = record(progress)?.status;
          if (status === 'signed') signed = true;
          // True ends the observation (dist/index.js:2172-2175).
          return status === 'succeeded' || status === 'failed';
        },
        TRANSFER_TIMEOUT_MS,
      );
    } catch (err) {
      const error = await this.transferSubmitError(err, details, signed);
      if (error.code === 'USER_REJECTED') this.emitTransaction({ status: 'rejected', commandId, raw: { error: error.message } });
      throw error;
    }

    const r = record(result) as {
      command_id?: unknown;
      update_id?: unknown;
      update_data?: unknown;
      status?: unknown;
      error?: { error_message?: string };
    } | null;
    const reportedId = nonempty(r?.command_id) ? r.command_id : commandId;
    if (r?.status === 'failed') {
      // Loop's CIP-0103 provider reads this result as a ledger rejection (-32003,
      // dist/index.js:3960-3961).
      this.emitTransaction({ status: 'failed', commandId: reportedId, raw: result });
      throw new TransportError(
        `Loop Wallet reported the transfer failed: ${r.error?.error_message ?? 'no reason given'}`,
        undefined,
        { ...details, commandId: reportedId, transactionStatus: 'failed' },
      );
    }
    if (!r || !isCantonUpdateId(r.update_id)) {
      // Never substitute submission_id or command_id: neither is an update id.
      // The wallet already received the transfer, so the outcome is unknown.
      throw new SubmissionOutcomeUnknownError(
        (r
          ? 'Loop Wallet did not return an update_id for the transfer, so it cannot be reported as committed. '
          : 'Loop Wallet returned no response for the transfer. ')
        + 'It may still commit; confirm it on the ledger and do not resubmit.',
        { ...details, commandId: reportedId },
      );
    }
    const offset = record(r.update_data)?.offset;
    return {
      updateId: r.update_id,
      commandId: reportedId,
      ...(validOffset(offset) ? { completionOffset: offset } : {}),
      partyId: session.partyId,
    };
  }

  /**
   * Classify a failure of the transfer's send step. Only proof that nothing was
   * sent, or that the wallet refused before signing, is definite.
   */
  private async transferSubmitError(
    err: unknown,
    details: { walletId: string; sessionId: string; commandId: string },
    signed: boolean,
  ): Promise<PartyLayerError> {
    const message = err instanceof Error ? err.message : String(err);
    if (SEND_PRESUBMIT_MESSAGES.includes(message)) {
      const unsent: Record<string, unknown> = { ...details, originalMessage: message };
      delete unsent.commandId;
      return this.preparationError(message, unsent, err);
    }
    const vendor = await import('@fivenorth/loop-sdk').catch(() => null);
    const Reject = vendor?.RejectRequestError;
    if (typeof Reject === 'function' && err instanceof Reject && !signed) {
      const code = (err as { code?: unknown }).code;
      // The wallet's own `reject_request` answer (dist/index.js:2387-2398). It
      // arrives on the same WebSocket as the `signed` progress frame and after it,
      // and Loop's CIP-0103 provider reads it as a definite refusal only when no
      // `signed` frame came first (:3980-3983). Loop also rejects pending
      // requests itself, with code SESSION_EXPIRED, when its session ends
      // (:4725, :4831); the wallet may have the request then, so that stays unknown.
      if (code !== 'SESSION_EXPIRED') {
        return new UserRejectedError('requestTransfer', {
          ...details, loopCode: code, originalMessage: message, submitted: false, transactionStatus: 'rejected',
        });
      }
    }
    return new SubmissionOutcomeUnknownError(
      `Loop did not report the outcome of transfer command ${details.commandId} (${message}). `
      + 'It may still commit; confirm it on the ledger and do not resubmit.',
      { ...details, originalMessage: message },
      err,
    );
  }

  /**
   * Loop's `memo` is a single string while a `TransferIntent.meta` is a map.
   * Accept an absent/empty map, or exactly `{ memo }`; refuse anything else so
   * metadata is never silently dropped from what the user approves.
   */
  private loopMemoFor(intent: TransferIntent): string | undefined {
    const meta = intent.meta;
    if (!meta) return undefined;
    const keys = Object.keys(meta);
    if (keys.length === 0) return undefined;
    if (keys.length === 1 && keys[0] === 'memo') return meta.memo;
    throw new CapabilityNotSupportedError(
      this.walletId,
      `transfer — Loop carries a single "memo" string, not a metadata map; `
      + `intent.meta has [${keys.join(', ')}]`,
    );
  }

  /**
   * Ledger API endpoints that Loop SDK can fulfill via native methods.
   *
   * Connected sessions use the vendor CIP-0103 ledger proxy with the original
   * body and separate query/path fields. The vendor enforces endpoint access;
   * native errors are never retried through a legacy method. The compatibility
   * mapping below is retained for legacy providers without a native session.
   *
   * Supported endpoints:
   * - POST /v2/state/acs — via getActiveContracts()
   * - POST /v2/state/active-contracts — alias for /v2/state/acs
   * - GET  /v2/state/acs/active-contracts — unfiltered, via getActiveContracts()
   * - POST /v2/commands/submit — via submitTransaction()
   * - POST /v2/commands/submit-and-wait — via submitAndWaitForTransaction()
   * - POST /v2/commands/submit-and-wait-for-transaction — alias
   *
   * Unsupported endpoints throw CapabilityNotSupportedError with a
   * message listing the supported routes.
   */
  async ledgerApi(
    ctx: AdapterContext,
    session: Session,
    params: LedgerApiParams,
  ): Promise<LedgerApiResult> {
    try {
      if (this.runtime?.owner === this && !this.runtime.closing) {
        // Loop's proxy rejects a query string inside `resource`: send it as `query`.
        const target = splitResourceQuery(params.resource, params.query);
        const result = await this.runtime.native.request({
          method: 'ledgerApi',
          // Loop validates optional keys when present and rejects any other
          // key: omit undefined rather than sending body:undefined on a GET.
          params: Object.fromEntries(Object.entries({
            requestMethod: normalizeLedgerMethodLower(params.requestMethod),
            resource: target.resource,
            body: ledgerApiBodyToObject(params.body),
            query: target.query,
            path: params.path,
          }).filter(([, value]) => value !== undefined)),
        });
        // Same shape as every other adapter: one JSON string of the ledger body,
        // never a second encoding of an already-encoded `{ response }` envelope.
        const envelope = record(result);
        return { response: typeof envelope?.response === 'string' ? envelope.response : JSON.stringify(result ?? null) };
      }
      if (!this.currentProvider) {
        throw new Error('Not connected to Loop Wallet');
      }

      const { requestMethod, resource } = params;
      // Loop's SDK handlers parse a JSON string body; the SDK boundary now also
      // accepts an object, so coerce to the string form Loop expects.
      const body = ledgerApiBodyToString(params.body);
      const route = `${requestMethod.toUpperCase()} ${resource}`;

      ctx.logger.debug('Loop ledgerApi request', {
        sessionId: session.sessionId,
        route,
      });

      // Route to the appropriate Loop SDK method
      if (this.isAcsRoute(requestMethod, resource)) {
        return this.handleAcsQuery(body);
      }

      if (this.isSubmitRoute(requestMethod, resource)) {
        return this.handleSubmitCommand(resource, body);
      }

      // Unsupported endpoint
      throw new CapabilityNotSupportedError(
        this.walletId,
        `ledgerApi endpoint "${route}" is not supported by Loop wallet. ` +
          'Supported: POST /v2/state/acs, GET /v2/state/acs/active-contracts, ' +
          'POST /v2/commands/submit, POST /v2/commands/submit-and-wait. ' +
          'For full Ledger API access, use Console or Nightly wallet.',
      );
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'ledgerApi',
        transport: 'popup',
        details: { sessionId: session.sessionId },
      });
    }
  }

  /** Check if the request targets the ACS query endpoint */
  private isAcsRoute(method: string, resource: string): boolean {
    const m = method.toUpperCase();
    const normalized = trimRouteSlashes(resource);
    // POST /v2/state/acs — filtered query (Canton Ledger API standard)
    // POST /v2/state/active-contracts — alias
    // GET  /v2/state/acs/active-contracts — unfiltered fetch of all contracts
    if (m === 'POST') {
      return normalized === '/v2/state/acs'
        || normalized === '/v2/state/active-contracts';
    }
    if (m === 'GET') {
      return normalized === '/v2/state/acs/active-contracts';
    }
    return false;
  }

  /** Check if the request targets a command submission endpoint */
  private isSubmitRoute(method: string, resource: string): boolean {
    if (method.toUpperCase() !== 'POST') return false;
    const normalized = trimRouteSlashes(resource);
    return normalized === '/v2/commands/submit'
      || normalized === '/v2/commands/submit-and-wait'
      || normalized === '/v2/commands/submit-and-wait-for-transaction';
  }

  /**
   * Handle POST /v2/state/acs via Loop SDK's getActiveContracts().
   *
   * The Canton Ledger API ACS request body contains a filter with template IDs.
   * We extract the first templateId from the filter and pass it to the Loop SDK.
   * The response is wrapped to match the Canton Ledger API shape.
   *
   * Important: Loop SDK expects fully-qualified Daml template IDs that include
   * the package name prefix (e.g., '#splice-amulet:Splice.Amulet:Amulet'),
   * not the short Canton Ledger API format ('Splice.Amulet:Amulet').
   */
  private async handleAcsQuery(body?: string): Promise<LedgerApiResult> {
    const provider = this.currentProvider!;

    // Parse the request body to extract template filter
    let templateId: string | undefined;
    let interfaceId: string | undefined;

    if (body) {
      try {
        const parsed = JSON.parse(body) as {
          filter?: {
            filtersByParty?: Record<string, {
              inclusive?: {
                templateFilters?: Array<{ templateId?: string; interfaceId?: string }>;
              };
            }>;
          };
          templateId?: string;
          interfaceId?: string;
        };

        // Extract from Canton Ledger API filter format
        if (parsed.filter?.filtersByParty) {
          const partyFilters = Object.values(parsed.filter.filtersByParty);
          for (const pf of partyFilters) {
            const templates = pf.inclusive?.templateFilters;
            if (templates && templates.length > 0) {
              templateId = templates[0].templateId;
              interfaceId = templates[0].interfaceId;
              break;
            }
          }
        }

        // Also accept direct templateId/interfaceId (simplified format)
        if (!templateId && parsed.templateId) {
          templateId = parsed.templateId;
        }
        if (!interfaceId && parsed.interfaceId) {
          interfaceId = parsed.interfaceId;
        }
      } catch {
        // If body is not valid JSON, call without filters
      }
    }

    // Call Loop SDK's getActiveContracts() with descriptive error context
    let result: unknown;
    try {
      result = await provider.getActiveContracts({
        templateId,
        interfaceId,
      });
    } catch (err) {
      const filterDesc = templateId
        ? `templateId="${templateId}"`
        : interfaceId
          ? `interfaceId="${interfaceId}"`
          : 'no filter (unfiltered query)';
      const hint = !templateId && !interfaceId
        ? ' Loop wallet may not support unfiltered ACS queries — try providing a templateId or interfaceId.'
        : templateId && !templateId.startsWith('#')
          ? ` Loop wallet expects fully-qualified Daml template IDs with a package name prefix`
            + ` (e.g., '#splice-amulet:Splice.Amulet:Amulet'), not the short Canton format`
            + ` ('Splice.Amulet:Amulet').`
          : '';
      // Structured Loop errors (timeout/auth/limit) get a stable code; everything
      // else keeps the descriptive query context. Original error preserved as cause.
      const structured = await mapLoopStructuredError(err, { operation: `getActiveContracts (${filterDesc})` });
      if (structured) throw structured;
      throw new Error(
        `Loop getActiveContracts() failed for ${filterDesc}.${hint}`
        + ` Original error: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err as Error },
      );
    }

    // Normalize the Loop SDK response — it may be a plain array or an
    // object with a known contracts key.
    const contracts = extractContracts(result);
    const acsResponse = {
      activeContracts: contracts,
      workflowId: '',
    };

    return { response: JSON.stringify(acsResponse) };
  }

  /**
   * Handle POST /v2/commands/submit[-and-wait] via Loop SDK's
   * submitTransaction() or submitAndWaitForTransaction().
   */
  private async handleSubmitCommand(resource: string, body?: string): Promise<LedgerApiResult> {
    const provider = this.currentProvider!;

    // Validate body. Empty or whitespace-only body used to hit JSON.parse
    // directly and produce "Unexpected end of JSON input" with no context.
    if (!body || body.trim().length === 0) {
      throw new Error(
        `Command submission requires a request body with at least a 'commands' field. `
        + `Example: { commands: [...], commandId, actAs, readAs }.`,
      );
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(body) as Record<string, unknown>;
    } catch (err) {
      const preview = body.length > 120 ? body.slice(0, 120) + '...' : body;
      throw new Error(
        `Command submission body is not valid JSON: ${(err as Error).message}. `
        + `Received body (first 120 chars): ${JSON.stringify(preview)}. `
        + `Use JSON.stringify(payload) when calling ledgerApi.`,
      );
    }

    const normalized = trimRouteSlashes(resource);
    const waitForResult = normalized.includes('wait');

    // The adapter is a passthrough: `payload` is opaque JSON whose shape is the
    // caller's responsibility, so cast to the SDK's payload type at the boundary.
    const submitPayload = payload as unknown as LoopSubmitPayload;
    let result: unknown;
    try {
      result = waitForResult
        ? await provider.submitAndWaitForTransaction(submitPayload)
        : await provider.submitTransaction(submitPayload);
    } catch (err) {
      const op = waitForResult ? 'submitAndWaitForTransaction' : 'submitTransaction';
      const hint = this.templateIdHint(payload);
      // Structured Loop errors (timeout/auth/limit/reject) get a stable code so a
      // consumer can react (retry vs reconnect vs top-up); everything else keeps
      // the descriptive message. Original error preserved as cause in both paths.
      const structured = await mapLoopStructuredError(err, { operation: `Loop Wallet ${op}`, hint });
      if (structured) throw structured;
      const message = (err as Error)?.message || 'Loop SDK submission failed without an error message';
      throw new Error(
        `Loop Wallet ${op} failed: ${message}.${hint} `
        + `Original error preserved as cause.`,
        { cause: err as Error },
      );
    }

    // Loop resolves sendRequest with response.payload — which can be
    // undefined / null when the wallet sends a malformed or empty
    // TRANSACTION_COMPLETED frame. JSON.stringify(undefined) returns the
    // VALUE undefined (not "undefined"), so a naive `response: JSON.stringify(result)`
    // leaves the response key missing from the returned object. Downstream
    // consumers then do JSON.parse(result.response) which blows up with
    // "Unexpected token u" / "Unexpected end of JSON input". Normalize.
    if (result === undefined || result === null) {
      const hint = this.templateIdHint(payload);
      // Avoid "rejected"/"denied"/"cancelled" here so the core error
      // mapper doesn't classify this as UserRejectedError and drop the hint.
      throw new Error(
        `Loop Wallet ${waitForResult ? 'submitAndWaitForTransaction' : 'submitTransaction'} `
        + `resolved with an empty response. The popup may have closed before confirmation, or the wallet server `
        + `returned an unexpected frame.${hint}`,
      );
    }

    return { response: JSON.stringify(result) };
  }

  /**
   * Build a hint string if the developer passed a short-form Canton
   * template ID OR used the legacy pre-Token-Standard Amulet_Transfer
   * choice. Both patterns produce "Execute Unknown on Unknown" in Loop's
   * UI because Canton moved transfers to CIP-56 TransferFactory in 2025/2026.
   */
  private templateIdHint(payload: Record<string, unknown>): string {
    try {
      const commands = payload.commands;
      if (!Array.isArray(commands)) return '';
      for (const cmd of commands as Array<Record<string, unknown>>) {
        // v2 JSON Ledger API uses PascalCase ExerciseCommand; legacy shape used lowercase.
        // Interface exercises still go through ExerciseCommand with the interfaceId
        // in the templateId field — we don't need to distinguish, just inspect.
        const exercise = ((cmd?.ExerciseCommand || cmd?.exerciseCommand || cmd?.exercise) as
          | Record<string, unknown>
          | undefined);
        const create = ((cmd?.CreateCommand || cmd?.createCommand || cmd?.create) as
          | Record<string, unknown>
          | undefined);
        const raw = (exercise?.templateId ?? create?.templateId) as string | undefined;
        const choice = exercise?.choice as string | undefined;

        // CIP-56 migration hint: Amulet_Transfer exercised directly on the
        // Amulet template is the legacy path and is rejected by Canton today.
        if (
          choice === 'Amulet_Transfer'
          && typeof raw === 'string'
          && raw.includes('Splice.Amulet:Amulet')
        ) {
          return (
            ` The command exercises 'Amulet_Transfer' directly on the Amulet template — that's the `
            + `legacy (pre-CIP-56) path and Canton no longer accepts it, which is why Loop's UI shows `
            + `"Execute Unknown on Unknown". Use the Token Standard flow: exercise `
            + `'TransferFactory_Transfer' by interface on a TransferFactory contract `
            + `(interfaceId '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory'). `
            + `See https://partylayer.xyz/docs/token-transfers for the canonical flow.`
          );
        }

        if (typeof raw === 'string' && raw.length > 0 && !raw.startsWith('#')) {
          return (
            ` The command uses templateId="${raw}" which is the short Canton form; Loop requires `
            + `the fully-qualified Daml form (e.g. '#splice-amulet:Splice.Amulet:Amulet').`
          );
        }
      }
    } catch {
      // best-effort; never throw from a hint helper
    }
    return '';
  }

  /**
   * Map a PartyLayer network ID to the Loop SDK network format.
   *
   * Forward only networks supported by the vendor SDK.
   */
  private mapNetworkToLoop(network: NetworkId): LoopNetwork {
    const normalized = loopNetwork(network);
    if (normalized) return normalized;
    throw new Error(
      `Loop wallet does not support the "${network}" network (supported: ${LOOP_NETWORKS.join(', ')}).`,
    );
  }
}

/**
 * Extract a contracts array from the Loop SDK response.
 *
 * The SDK's getActiveContracts() may return:
 *   - A plain array of contract objects (most common)
 *   - An object with a known key containing the array
 *
 * This helper normalizes all shapes to a flat array.
 */
/**
 * Format an unknown value into a short human-readable preview for
 * inclusion in error messages. Keeps output small so long payloads
 * don't flood the console.
 */
function safePreview(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  try {
    const s = JSON.stringify(value);
    if (typeof s !== 'string') return String(value);
    return s.length > 200 ? s.slice(0, 200) + '...' : s;
  } catch {
    return String(value);
  }
}

function extractContracts(result: unknown): unknown[] {
  if (Array.isArray(result)) {
    return result;
  }
  if (result && typeof result === 'object') {
    const obj = result as Record<string, unknown>;
    // Try common response wrapper keys
    for (const key of ['active_contracts', 'activeContracts', 'contracts', 'result']) {
      if (Array.isArray(obj[key])) {
        return obj[key] as unknown[];
      }
    }
  }
  return [];
}

/** Linear-time route normalization, including long untrusted resources. */
function trimRouteSlashes(resource: string): string {
  let end = resource.length;
  while (end > 0 && resource.charCodeAt(end - 1) === 47) end--;
  return resource.slice(0, end);
}
