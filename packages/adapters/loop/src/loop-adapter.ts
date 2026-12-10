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
  mapUnknownErrorToPartyLayerError,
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
 * The events this adapter can actually raise. Exactly one.
 *
 * Loop's SDK defines four `ProviderHooks` — `onTransactionUpdate`,
 * `onSessionInvalid`, `onRequestStart`, `onRequestFinish` — but only
 * `onTransactionUpdate` is reachable by a dApp. Read from the published types
 * (0.13.2 and 0.13.4 alike): `loop.init()` accepts `onAccept`, `onReject` and
 * `onTransactionUpdate` and nothing else, while the full `ProviderHooks` is a
 * `Provider` CONSTRUCTOR parameter stored in a `private hooks` field with no
 * setter — and the SDK constructs the Provider itself, handing it to `onAccept`
 * already built.
 *
 * So `sessionExpired` and generic `error` are NOT declared here. We could raise
 * neither, and a name that can never fire is the kind of claim this codebase has
 * been removing all week.
 */
export type LoopAdapterEvent = 'txStatus';

const LOOP_NETWORKS = ['local', 'devnet', 'testnet', 'mainnet'] as const;
type LoopNetwork = (typeof LOOP_NETWORKS)[number];

// Loop 0.18 caches its CIP provider over the first Connection. Re-initializing
// the SDK replaces that connection without replacing the provider. Share this
// ownership across adapter instances, including clients recreated after logout.
interface LoopRuntime {
  network: LoopNetwork;
  native: NativeProvider;
  owner: LoopAdapter | null;
  legacy: LoopProvider | null;
  closing: Promise<void> | null;
  logout: () => void;
  transactionUpdate: (payload: unknown) => void;
  accept: (provider: LoopProvider) => void;
}
const runtimes = new WeakMap<LoopSdk['loop'], LoopRuntime>();

function loopNetwork(network: string): LoopNetwork | undefined {
  const short = network.replace(/^canton:/, '').replace(/^da-/, '');
  const alias = short === 'dev' ? 'devnet' : short === 'test' ? 'testnet' : short === 'main' ? 'mainnet' : short;
  return LOOP_NETWORKS.find(value => value === alias);
}

export class LoopAdapter implements WalletAdapter {
  readonly walletId = toWalletId('loop');
  readonly name = '5N Loop';

  supportsNetwork(network: NetworkId): network is LoopNetwork {
    return LOOP_NETWORKS.some(supported => supported === network);
  }

  private currentProvider: LoopProvider | null = null;
  private runtime: LoopRuntime | null = null;
  private revision = 0;
  private pending = false;
  private connecting = false;
  private cancelPending: (() => void) | null = null;

  private async acquire(ctx: AdapterContext, revision: number): Promise<LoopRuntime> {
    const network = this.mapNetworkToLoop(ctx.network);
    const { loop } = await import('@fivenorth/loop-sdk');
    this.checkRevision(revision);
    let runtime = runtimes.get(loop);
    if (runtime && runtime.network !== network) {
      throw new Error('Loop was initialized for another network. Reload the page before changing Loop networks.');
    }
    if (runtime?.closing) throw new Error('Loop disconnect is still in progress');
    if (runtime?.owner && runtime.owner !== this) {
      throw new Error('Another Loop adapter owns the connection. Disconnect it before connecting again.');
    }
    if (!runtime) {
      // The callbacks target the current owner, rather than retaining a client
      // that was destroyed and recreated. Do not recreate the vendor singleton.
      const current: { runtime?: LoopRuntime } = {};
      loop.init({
        appName: ctx.appName, network,
        options: { openMode: 'popup', requestSigningMode: 'popup' },
        onAccept: provider => current.runtime?.accept(provider),
        onTransactionUpdate: payload => current.runtime?.transactionUpdate(payload),
      });
      runtime = {
        network, native: loop.getCip103Provider(), owner: null, legacy: null, closing: null,
        logout: () => loop.logout(),
        accept: provider => {
          if (!runtime || runtime.closing) return;
          runtime.legacy = provider;
        },
        transactionUpdate: payload => {
          const owner = runtime?.owner;
          if (owner && !runtime?.closing) owner.dispatch('txStatus', owner.mapTransactionUpdate(payload));
        },
      };
      current.runtime = runtime;
      runtimes.set(loop, runtime);
    }
    runtime.owner = this;
    this.runtime = runtime;
    this.currentProvider = null;
    return runtime;
  }

  private checkRevision(revision: number): void {
    if (revision !== this.revision) throw new Error('Loop connection was canceled');
  }

  private async bounded<T>(work: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canceled = new Promise<never>((_, reject) => {
      this.cancelPending = () => reject(new Error('Loop connection was canceled'));
      timer = setTimeout(() => reject(new Error('Loop connection timed out')), timeoutMs);
    });
    try { return await Promise.race([work(), canceled]); }
    finally {
      clearTimeout(timer);
      this.cancelPending = null;
    }
  }

  private async liveAccount(runtime: LoopRuntime, revision: number) {
    const status = await runtime.native.request({ method: 'status' });
    this.checkRevision(revision);
    if (!status.connection.isConnected || !status.connection.isNetworkConnected) {
      throw new Error('Loop wallet session or ledger network is not connected');
    }
    const account = await runtime.native.request({ method: 'getPrimaryAccount' });
    this.checkRevision(revision);
    if (!account.partyId || loopNetwork(account.networkId) !== runtime.network
      || loopNetwork(status.network?.networkId ?? '') !== runtime.network) {
      throw new Error('Loop wallet account or active network does not match the requested network');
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
    if (clearPendingUi && !runtime.closing) {
      // Native disconnect waits for remote ticket revocation before closing the
      // local UI. Logout clears the UI synchronously and starts that revocation;
      // native cleanup then sees no ticket, so it cannot revoke it twice.
      try { runtime.logout(); } catch { /* Continue with native cleanup. */ }
    }
    runtime.closing ??= (async () => {
      try { await runtime.native.request({ method: 'disconnect' }); }
      catch (error) {
        // A failed ticket revocation must not keep a cached local authorization.
        // Vendor logout clears only Loop's own session and pending requests.
        runtime.logout();
        throw error;
      } finally {
        runtime.legacy = null;
        runtime.owner = null;
        if (this.runtime === runtime) this.runtime = null;
        this.currentProvider = null;
        runtime.closing = null;
      }
    })();
    await runtime.closing;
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
   * Turn Loop's `RunTransactionResponse` into core's transaction vocabulary.
   *
   * A method, not a closure inside `connect()`, so it can be tested without
   * standing up a wallet popup. The mapping follows the vendor's README:
   * "On success it also includes update_id and update_data (ledger transaction
   * tree); on failure it includes status: 'failed' and error.error_message."
   * `status` is only set on the failure path, so a payload carrying an
   * `update_id` and no status is a committed ledger update.
   */
  private mapTransactionUpdate(payload: unknown): {
    status: TransactionStatus;
    txId?: string;
    commandId?: string;
    submissionId?: string;
    error?: string;
    raw?: unknown;
  } {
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
    const status: TransactionStatus = failed
      ? 'failed'
      : p?.update_id
        ? 'committed'
        : 'submitted';

    return {
      status,
      txId: p?.update_id,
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
   * This is what makes the `events` capability true. Loop's provider has NO
   * subscription surface of its own — no `on`, no `addListener`, in 0.13.2 or in
   * 0.13.4 (latest) — only four callbacks fixed at `loop.init()`. Those hooks are
   * the event source; this method is the surface over them.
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
    if (this.pending) throw new Error('A Loop connection attempt is already in progress');
    this.pending = true;
    this.connecting = true;
    const revision = ++this.revision;
    let runtime: LoopRuntime | undefined;
    const abort = () => {
      if (revision !== this.revision) return;
      ++this.revision;
      this.cancelPending?.();
      if (this.runtime) void this.release(this.runtime, true).catch(() => {});
    };
    opts?.signal?.addEventListener('abort', abort, { once: true });
    try {
      if (typeof window === 'undefined') throw new WalletNotInstalledError(this.walletId, 'Browser environment required');
      runtime = await this.acquire(ctx, revision);
      this.checkRevision(revision);
      const active = runtime;
      return await this.bounded(async () => {
        const connected = await active.native.request({ method: 'connect' });
        this.checkRevision(revision);
        if (!connected.isConnected || !connected.isNetworkConnected) {
          throw new Error('Loop wallet session or ledger network is not connected');
        }
        const account = await this.liveAccount(active, revision);
        if (opts?.partyId && account.partyId !== opts.partyId) throw new Error('Loop connected account does not match the requested party');
        const preapproval = this.currentProvider ? await this.readPreapproval(this.currentProvider, ctx) : {};
        this.checkRevision(revision);
        return {
          partyId: toPartyId(account.partyId),
          session: { walletId: this.walletId, network: active.network, createdAt: Date.now(), ...preapproval },
          capabilities: this.getCapabilities(),
        };
      }, opts?.timeoutMs ?? 300000);
    } catch (err) {
      // Cancel the ticket on a failed attempt; never reopen or replay writes.
      if (runtime && revision === this.revision) {
        ++this.revision;
        void this.release(runtime, true).catch(() => {});
      }
      throw mapUnknownErrorToPartyLayerError(err, { walletId: this.walletId, phase: 'connect', transport: 'popup' });
    } finally {
      opts?.signal?.removeEventListener('abort', abort);
      this.pending = false;
      this.connecting = false;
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
   * Calls the SDK's logout() which clears the session, closes
   * the WebSocket, and removes the QR overlay if visible.
   */
  async disconnect(_ctx: AdapterContext, _session: Session): Promise<void> {
    ++this.revision;
    this.cancelPending?.();
    if (this.runtime) await this.release(this.runtime);
    this.currentProvider = null;
  }

  /**
   * Release this client without revoking an established vendor authorization.
   * SDK destruction can preserve the ticket for a subsequent client's silent
   * restore. Only an unfinished user connect tears down its approval UI/ticket.
   */
  dispose(): void {
    ++this.revision;
    this.cancelPending?.();
    const runtime = this.runtime;
    if (runtime?.owner === this) {
      if (this.pending && this.connecting) {
        void this.release(runtime, true).catch(() => {});
      } else if (!runtime.closing) {
        runtime.owner = null;
      }
    }
    this.runtime = null;
    this.currentProvider = null;
    this.listeners.clear();
  }

  /** Restore by inspecting the saved authorization without opening a connect UI. */
  async restore(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    if (typeof window === 'undefined' || this.pending) return null;
    if (persisted.expiresAt !== undefined && Date.now() >= persisted.expiresAt) return null;
    if (loopNetwork(persisted.network) !== loopNetwork(ctx.network)) return null;
    this.pending = true;
    const revision = ++this.revision;
    let runtime: LoopRuntime | undefined;
    try {
      runtime = await this.acquire(ctx, revision);
      this.checkRevision(revision);
      const active = runtime;
      return await this.bounded(async () => {
        const account = await this.liveAccount(active, revision);
        if (account.partyId !== persisted.partyId) throw new Error('Stored Loop account does not match the live account');
        return { ...persisted, walletId: this.walletId, network: active.network };
      }, 5000);
    } catch (err) {
      if (runtime && revision === this.revision) {
        ++this.revision;
        void this.release(runtime).catch(() => {});
      }
      ctx.logger.debug('Loop session is not restorable', err);
      return null;
    } finally { this.pending = false; }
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

      const signature = await this.currentProvider.signMessage(params.message);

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
   * Loop SDK's submitTransaction signs and submits the DAML command.
   * Returns command_id and submission_id.
   */
  async submitTransaction(
    ctx: AdapterContext,
    session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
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
      return {
        submittedAt: Date.now(),
        commandId: r.command_id,
        ...(r.update_id ? { updateId: r.update_id } : {}),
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

  /**
   * Request a typed transfer.
   *
   * Uses the Loop SDK's own `transfer(recipient, amount, instrument, options)`,
   * which is a typed transfer end to end: the WALLET builds the command, shows
   * it in its popup for the user to approve, signs and submits. PartyLayer
   * builds no command and sees no prepared transaction.
   *
   * Runs in `executionMode: 'wait'` because that is the mode in which Loop's
   * `RunTransactionResponse` carries `update_id`. The `submitTransaction` path
   * on this adapter reports `submission_id ?? command_id` as its `updateId`;
   * neither is an update id, and this method reads the real field instead.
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

    try {
      if (!this.currentProvider) {
        throw new Error('Not connected to Loop Wallet');
      }

      ctx.logger.debug('Requesting transfer via Loop Wallet', {
        sessionId: session.sessionId,
      });

      const result = await this.currentProvider.transfer(
        safe.receiver,
        safe.amount,
        {
          instrument_id: safe.instrumentId.id,
          instrument_admin: safe.instrumentId.admin,
        },
        {
          // 'wait' is required: in 'async' mode the response returns before the
          // ledger has committed and carries no update_id.
          executionMode: 'wait',
          message: 'Transfer via PartyLayer',
          ...(memo === undefined ? {} : { memo }),
          ...(safe.executeBefore === undefined ? {} : { executeBefore: safe.executeBefore }),
        },
      );

      const r = result as
        | {
            command_id?: string;
            update_id?: string;
            status?: 'succeeded' | 'failed';
            error?: { error_message?: string };
          }
        | null
        | undefined;

      if (!r) {
        throw new Error(
          'Loop Wallet returned no response for the transfer. Likely the popup closed before confirmation.',
        );
      }
      if (r.status === 'failed') {
        throw new Error(
          `Loop Wallet reported the transfer failed: ${r.error?.error_message ?? 'no reason given'}`,
        );
      }
      if (!r.update_id) {
        // Never substitute submission_id or command_id: neither is an update id.
        throw new Error(
          'Loop Wallet did not return an update_id for the transfer, so it cannot be reported as committed.',
        );
      }

      return {
        updateId: r.update_id,
        commandId: r.command_id,
        partyId: session.partyId,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'requestTransfer',
        transport: 'popup',
        details: { sessionId: session.sessionId },
      });
    }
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
        const result = await this.runtime.native.request({
          method: 'ledgerApi',
          // Loop validates optional keys when present: omit undefined rather
          // than sending a body:undefined on a bodyless GET.
          params: Object.fromEntries(Object.entries({
            ...params,
            requestMethod: normalizeLedgerMethodLower(params.requestMethod),
            body: ledgerApiBodyToObject(params.body),
          }).filter(([, value]) => value !== undefined)),
        });
        return { response: JSON.stringify(result) };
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
