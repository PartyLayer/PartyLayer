/**
 * PartyLayerClient → CIP-0103 Provider Bridge
 *
 * Creates a CIP-0103-compliant Provider backed by an existing
 * PartyLayerClient instance. This is the backward-compatibility path:
 * existing dApps using PartyLayerClient can obtain a standard Provider
 * without rewiring their wallet adapter stack.
 *
 * Usage:
 *   const provider = createProviderBridge(client);
 *   // or (added to PartyLayerClient):
 *   const provider = client.asProvider();
 */

import type {
  CIP0103Provider,
  CIP0103RequestPayload,
  CIP0103RequestParams,
  CIP0103EventListener,
  CIP0103ConnectResult,
  CIP0103StatusEvent,
  CIP0103Account,
  CIP0103Network,
  CIP0103TxChangedEvent,
  CIP0103LedgerApiResponse,
  CIP0103SignMessageResult,
  PartyLayerAccountExtension,
  LedgerApiMethod,
} from '@partylayer/core';
import { CIP0103_EVENTS, SubmissionOutcomeUnknownError } from '@partylayer/core';
import { CIP0103EventBus } from './event-bus';
import { unsupportedMethod, disconnected, resourceUnavailable, invalidParams, internalError } from './errors';
import { toProviderRpcError } from './error-map';
import { validateRequestPayload } from './request-validation';
import { toCAIP2Network } from './network';

/** Injected at build time by tsup from package.json version */
declare const __PROVIDER_VERSION__: string;
const PROVIDER_VERSION = typeof __PROVIDER_VERSION__ !== 'undefined'
  ? __PROVIDER_VERSION__
  : '0.1.0';

// ─── Bridge Client Interface ────────────────────────────────────────────────

/**
 * Minimal interface for the PartyLayerClient consumed by the bridge.
 * Using an interface avoids importing the full SDK (prevents circular deps).
 */
export interface BridgeableClient {
  connect(options?: unknown): Promise<{
    sessionId: unknown;
    walletId: unknown;
    partyId: unknown;
    network: string;
    expiresAt?: number;
    capabilitiesSnapshot?: string[];
  }>;
  disconnect(): Promise<void>;
  getActiveSession(): Promise<{
    sessionId: unknown;
    walletId: unknown;
    partyId: unknown;
    network: string;
    expiresAt?: number;
    capabilitiesSnapshot?: string[];
  } | null>;
  signMessage(params: {
    message: string;
    nonce?: string;
    domain?: string;
  }): Promise<{ signature: unknown }>;
  signTransaction(params: { tx: unknown }): Promise<{
    // Optional: an adapter whose wallet reports no hash omits it rather than
    // inventing one. See TxReceipt.transactionHash in @partylayer/core.
    transactionHash?: unknown;
    signedTx?: unknown;
    partyId?: unknown;
    /** Actual signature metadata, never a transaction hash. */
    signature?: unknown;
    signedBy?: unknown;
  }>;
  /**
   * The bridge passes the session it checked and its own command id. Clients
   * that predate the options ignore them.
   */
  submitTransaction(params: {
    signedTx: unknown;
  }, options?: { expectedSessionId?: string; requestCommandId?: string }): Promise<{
    transactionHash?: unknown;
    submittedAt?: number;
    commandId?: string;
    updateId?: string;
    completionOffset?: number;
  }>;
  ledgerApi?(params: {
    requestMethod: string;
    resource: string;
    body?: string | Record<string, unknown>;
    query?: Record<string, unknown>;
    path?: Record<string, unknown>;
  }): Promise<{ response: string }>;
  getRegistryStatus(): unknown;
  on(event: string, handler: (event: unknown) => void | Promise<void>): () => void;
}

// ─── Bridge Factory ─────────────────────────────────────────────────────────

/**
 * Create a CIP-0103 Provider backed by a PartyLayerClient.
 *
 * All `request()` calls are mapped to PartyLayerClient methods.
 * PartyLayer events are forwarded as CIP-0103 events.
 */
export function createProviderBridge(client: BridgeableClient): CIP0103Provider {
  const eventBus = new CIP0103EventBus();
  // Track commandIds that already emitted 'pending' to avoid double-emission
  const pendingEmitted = new Set<string>();
  const terminalEmitted = new TerminalEmits();

  const bridge: CIP0103Provider = {
    async request<T>(args: CIP0103RequestPayload): Promise<T> {
      return handleRequest(client, args, eventBus, pendingEmitted, terminalEmitted) as Promise<T>;
    },
    on<T>(event: string, listener: CIP0103EventListener<T>): CIP0103Provider {
      eventBus.on(event, listener);
      return bridge;
    },
    emit<T>(event: string, ...args: T[]): boolean {
      return eventBus.emit(event, ...args);
    },
    removeListener<T>(
      event: string,
      listener: CIP0103EventListener<T>,
    ): CIP0103Provider {
      eventBus.removeListener(event, listener);
      return bridge;
    },
  };

  eventBus.setOwner(bridge);
  wireEvents(client, eventBus, pendingEmitted, terminalEmitted);

  return bridge;
}

// ─── Request Handler ────────────────────────────────────────────────────────

/**
 * The client connect options a caller may pass as `connect` params (the session
 * store's `connect({ walletId })`). Only known fields of the right type are
 * forwarded; with none, the client chooses as before.
 */
function connectOptionsFrom(params: unknown): Record<string, unknown> | undefined {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return undefined;
  const source = params as Record<string, unknown>;
  const options: Record<string, unknown> = {};
  if (typeof source.walletId === 'string' && source.walletId) options.walletId = source.walletId;
  if (typeof source.timeoutMs === 'number' && Number.isFinite(source.timeoutMs) && source.timeoutMs > 0) {
    options.timeoutMs = source.timeoutMs;
  }
  const signal = source.signal as { aborted?: unknown; addEventListener?: unknown } | undefined;
  if (signal && typeof signal === 'object' && typeof signal.aborted === 'boolean' &&
      typeof signal.addEventListener === 'function') options.signal = signal;
  if (typeof source.preferInstalled === 'boolean') options.preferInstalled = source.preferInstalled;
  if (typeof source.onDisplayUri === 'function') options.onDisplayUri = source.onDisplayUri;
  const strings = (value: unknown): string[] | undefined =>
    Array.isArray(value) && value.every((item) => typeof item === 'string') ? [...value] : undefined;
  const allowWallets = strings(source.allowWallets);
  if (allowWallets) options.allowWallets = allowWallets;
  const requiredCapabilities = strings(source.requiredCapabilities);
  if (requiredCapabilities) options.requiredCapabilities = requiredCapabilities;
  return Object.keys(options).length ? options : undefined;
}

async function handleRequest(
  client: BridgeableClient,
  args: CIP0103RequestPayload,
  eventBus: CIP0103EventBus,
  pendingEmitted: Set<string>,
  terminalEmitted: TerminalEmits,
): Promise<unknown> {
  validateRequestPayload(args);
  const { method, params } = args;

  try {
    switch (method) {
      case 'connect': {
        const options = connectOptionsFrom(params);
        // Already connected to the wallet the caller asks for: answer like a
        // wallet does, without a second login. CIP-0103 `connect` establishes a
        // session only when there is none.
        const active = await client.getActiveSession();
        if (active && (!options?.walletId || options.walletId === String(active.walletId))) {
          return { ...CONNECTED };
        }
        await (options ? client.connect(options) : client.connect());
        return { ...CONNECTED };
      }

      case 'disconnect': {
        await client.disconnect();
        return null;
      }

      case 'isConnected': {
        const session = await client.getActiveSession();
        return session ? { ...CONNECTED } : { ...NOT_CONNECTED };
      }

      case 'status': {
        const session = await client.getActiveSession();
        return {
          connection: session ? { ...CONNECTED } : { ...NOT_CONNECTED },
          provider: {
            id: 'partylayer',
            version: PROVIDER_VERSION,
            providerType: 'browser',
          },
          network: session
            ? toCAIP2Network(session.network)
            : undefined,
          session: session
            ? {
                accessToken: '',
                userId: String(session.partyId),
              }
            : undefined,
        } satisfies CIP0103StatusEvent;
      }

      case 'getActiveNetwork': {
        const session = await client.getActiveSession();
        if (!session) throw disconnected('No active session');
        return toCAIP2Network(session.network) satisfies CIP0103Network;
      }

      case 'listAccounts': {
        const session = await client.getActiveSession();
        if (!session) return [] as CIP0103Account[];
        return [
          sessionToAccount(session),
        ] satisfies CIP0103Account[];
      }

      case 'getPrimaryAccount': {
        const session = await client.getActiveSession();
        if (!session) throw disconnected('No active session');
        return sessionToAccount(session) satisfies CIP0103Account;
      }

      case 'signMessage': {
        const p = normalizeParams(params);
        if (typeof p.message !== 'string') throw invalidParams('signMessage requires a string message');
        const result = await client.signMessage({
          message: p.message,
          nonce: p.nonce ? String(p.nonce) : undefined,
          domain: p.domain ? String(p.domain) : undefined,
        });
        // SignMessageResult (openrpc-dapp-api.json 0.5.0): an object, never a bare string.
        return { signature: String(result.signature) } satisfies CIP0103SignMessageResult;
      }

      case 'prepareExecute':
        await submitPrepared(client, normalizeParams(params), eventBus, pendingEmitted, terminalEmitted);
        return null;

      case 'prepareExecuteAndWait': {
        // Submits exactly once. The result is reported executed only when the
        // wallet returned a real ledger update id; without one the outcome is
        // unknown and the caller must reconcile, never resubmit.
        const { cmdId, receipt } = await submitPrepared(client, normalizeParams(params), eventBus, pendingEmitted, terminalEmitted);
        const updateId = ledgerUpdateId(receipt, cmdId);
        if (!updateId) {
          throw new SubmissionOutcomeUnknownError(
            'The wallet accepted the transaction but reported no ledger update id; confirm it before retrying',
            { commandId: cmdId, ...(nonempty(receipt?.commandId) ? { walletCommandId: receipt.commandId } : {}) },
          );
        }
        const completionOffset = receipt?.completionOffset;
        return {
          tx: {
            status: 'executed',
            commandId: cmdId,
            payload: {
              updateId,
              ...(typeof completionOffset === 'number' && Number.isSafeInteger(completionOffset) && completionOffset >= 0
                ? { completionOffset } : {}),
            },
          },
        };
      }

      case 'ledgerApi': {
        if (!client.ledgerApi) {
          throw unsupportedMethod('ledgerApi');
        }
        const p = normalizeParams(params);
        if (typeof p.requestMethod !== 'string' || typeof p.resource !== 'string') {
          throw invalidParams('ledgerApi requires requestMethod and resource');
        }
        const result = await client.ledgerApi({
          // Forward the verb case AND the body type (string OR object) UNCHANGED;
          // the active wallet's adapter normalizes to its required shape
          // (lower+object for CIP-0103, string for Loop/Bron). Do NOT String()
          // the body — that would turn an object into "[object Object]".
          requestMethod: p.requestMethod as LedgerApiMethod,
          resource: p.resource,
          ...(p.body !== undefined ? { body: p.body as string | Record<string, unknown> } : {}),
          ...(p.query !== undefined ? { query: p.query as Record<string, unknown> } : {}),
          ...(p.path !== undefined ? { path: p.path as Record<string, unknown> } : {}),
        });
        // LedgerApiResult (openrpc-dapp-api.json 0.5.0) is the response body as a
        // parsed object. `client.ledgerApi` keeps PartyLayer's `{ response }`
        // envelope; the CIP-0103 surface unwraps it.
        return parseLedgerBody(result) satisfies CIP0103LedgerApiResponse;
      }

      default:
        throw unsupportedMethod(method);
    }
  } catch (err) {
    throw toProviderRpcError(err);
  }
}

type BridgeReceipt = Awaited<ReturnType<BridgeableClient['submitTransaction']>>;

/** Prepare, sign when the wallet signs separately, and submit once. */
async function submitPrepared(
  client: BridgeableClient,
  p: Record<string, unknown>,
  eventBus: CIP0103EventBus,
  pendingEmitted: Set<string>,
  terminalEmitted: TerminalEmits,
): Promise<{ cmdId: string; receipt: BridgeReceipt }> {
  // JsPrepareSubmissionRequest (openrpc-dapp-api.json 0.5.0): `commands` is
  // required. Refused before anything is signed or sent.
  if (!Array.isArray(p.commands)) {
    throw invalidParams('prepareExecute requires a commands array (JsPrepareSubmissionRequest)');
  }
  const session = await client.getActiveSession();
  if (!session) throw disconnected('No active session');
  const cmdId = nonempty(p.commandId) ? p.commandId : `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  if (pendingEmitted.has(cmdId)) throw resourceUnavailable('This commandId is already pending');
  const payload = { ...p, commandId: cmdId };
  // This is the request's correlation id, not a fabricated ledger update.
  pendingEmitted.add(cmdId);
  terminalEmitted.forget(cmdId);
  eventBus.emit<CIP0103TxChangedEvent>(CIP0103_EVENTS.TX_CHANGED, { status: 'pending', commandId: cmdId });
  let submitting = false;
  try {
    let signedTx: unknown = payload;
    // Missing capability snapshots retain compatibility with older clients.
    // A known combined-only wallet must never receive signTransaction first.
    if (!session.capabilitiesSnapshot || session.capabilitiesSnapshot.includes('signTransaction')) {
      const signed = await client.signTransaction({ tx: payload });
      if (signed.partyId !== undefined && signed.partyId !== session.partyId) {
        throw disconnected('Wallet account changed during signing');
      }
      signedTx = signed.signedTx;
      if (signedTx === undefined) throw new Error('Wallet returned no signed transaction');
      const event = signedEvent({ signature: signed.signature, signedBy: signed.signedBy, party: signed.partyId }, cmdId);
      if (event) eventBus.emit<CIP0103TxChangedEvent>(CIP0103_EVENTS.TX_CHANGED, event);
    }
    const current = await client.getActiveSession();
    if (!current || current.sessionId !== session.sessionId || current.partyId !== session.partyId || current.network !== session.network) {
      throw disconnected('Wallet session changed before submission');
    }
    submitting = true;
    const receipt = await client.submitTransaction(
      { signedTx },
      { expectedSessionId: String(session.sessionId), requestCommandId: cmdId },
    );
    const event = executedEvent(receipt, cmdId);
    // Acknowledgement or updateId without an actual completion offset cannot
    // become a complete CIP-0103 executed event. Never synthesize one. The
    // wallet's own event may already have reported it.
    if (event && terminalEmitted.claim(cmdId)) eventBus.emit<CIP0103TxChangedEvent>(CIP0103_EVENTS.TX_CHANGED, event);
    return { cmdId, receipt };
  } catch (reason) {
    if (establishesFailure(reason, submitting) && terminalEmitted.claim(cmdId)) {
      eventBus.emit<CIP0103TxChangedEvent>(CIP0103_EVENTS.TX_CHANGED, { status: 'failed', commandId: cmdId });
    }
    throw reason;
  } finally { pendingEmitted.delete(cmdId); }
}

/**
 * Whether an error proves the command did not commit. A lost submit response
 * or SUBMISSION_OUTCOME_UNKNOWN has an unknown ledger outcome and never counts;
 * a failure before the write, an explicit user/transaction rejection, or an
 * error stating nothing was submitted does.
 */
function establishesFailure(reason: unknown, submitting: boolean): boolean {
  const error = record(reason);
  const code = error?.code;
  const details = record(error?.details);
  if (code === 'SUBMISSION_OUTCOME_UNKNOWN' || error?.name === 'SubmissionOutcomeUnknownError') return false;
  const transactionStatus = details?.transactionStatus;
  return !submitting || code === 4001 || code === 'USER_REJECTED' || code === -32003 ||
    transactionStatus === 'failed' || transactionStatus === 'rejected' || details?.submitted === false;
}

/** A real Canton update id from a receipt: never the command id or a UUID. */
function ledgerUpdateId(receipt: BridgeReceipt | undefined, commandId: string): string | undefined {
  const value = receipt?.updateId;
  return nonempty(value) && value !== commandId && value !== receipt?.commandId && !UUID.test(value) ? value : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Event Wiring ───────────────────────────────────────────────────────────

/**
 * Wire PartyLayer SDK events to CIP-0103 events.
 *
 * Direction: PartyLayerClient → CIP-0103 Provider (one-way only).
 * The bridge does NOT inject CIP-0103 events back into the client,
 * preventing circular event loops.
 */
function wireEvents(
  client: BridgeableClient,
  eventBus: CIP0103EventBus,
  pendingEmitted: Set<string>,
  terminalEmitted: TerminalEmits,
): void {
  // session:connected → statusChanged + accountsChanged
  client.on('session:connected', (event: unknown) => {
    const e = event as { type: string; session: BridgeableClient extends { getActiveSession(): Promise<infer S> } ? NonNullable<S> : never };
    if (!e || typeof e !== 'object' || !('session' in e)) return;
    const session = (e as { session: { partyId: unknown; network: string; expiresAt?: number; hasPreapproval?: boolean; utilityPreapprovalAdmins?: string[] } }).session;

    eventBus.emit(CIP0103_EVENTS.STATUS_CHANGED, {
      connection: { ...CONNECTED },
      provider: {
        id: 'partylayer',
        version: PROVIDER_VERSION,
        providerType: 'browser',
      },
      network: toCAIP2Network(session.network),
      session: {
        accessToken: '',
        userId: String(session.partyId),
      },
    } satisfies CIP0103StatusEvent);

    eventBus.emit(CIP0103_EVENTS.ACCOUNTS_CHANGED, [
      {
        primary: true,
        partyId: String(session.partyId),
        status: 'allocated' as const,
        hint: '',
        publicKey: '',
        namespace: '',
        networkId: toCAIP2Network(session.network).networkId,
        signingProviderId: '',
        // Fund-safety passthrough, present only when the wallet reported it.
        ...preapproval(session),
      },
    ] satisfies (CIP0103Account & PartyLayerAccountExtension)[]);
    // No `connected` event: CIP-0103 defines it for async (remote) wallets
    // only, emitted by the wallet itself once its login page completes. A
    // native wallet's own `connected` is forwarded by the session provider.
  });

  // session:disconnected and session:expired → statusChanged (disconnected).
  // The SDK's reason is passed on, so a session store can tell a wallet switch
  // ('switched'), an application logout ('disconnect') and a session another
  // tab replaced or ended ('other_tab') from a dropped session.
  const disconnectedStatus = (event?: unknown) => {
    const reason = record(event)?.reason;
    eventBus.emit(CIP0103_EVENTS.STATUS_CHANGED, {
      // StatusEvent allows no other top-level field: the reason belongs to the
      // connection, as `ConnectResult.reason`.
      connection: reason === 'switched' || reason === 'disconnect' || reason === 'other_tab'
        ? { ...NOT_CONNECTED, reason } : { ...NOT_CONNECTED },
      provider: {
        id: 'partylayer',
        version: PROVIDER_VERSION,
        providerType: 'browser',
      },
    } satisfies CIP0103StatusEvent);
  };
  client.on('session:disconnected', disconnectedStatus);
  client.on('session:expired', disconnectedStatus);

  // Forward only states with the real fields required by the CIP-0103 union.
  client.on('tx:status', (event: unknown) => {
    const e = record(event);
    if (!e) return;
    const raw = record(e.raw);
    const tx = record(raw?.tx) ?? raw;
    // A submission this bridge made reports under the bridge's own command id,
    // even when the wallet names a different one, so the dApp sees exactly one
    // status per command it issued.
    const requested = nonempty(e.requestCommandId) && pendingEmitted.has(e.requestCommandId)
      ? e.requestCommandId : undefined;
    // `txId` is a ledger update id (the client sets it only from a real one),
    // never a command id: an event that names no command is not forwarded.
    const commandId = requested ?? (nonempty(tx?.commandId) ? tx.commandId : nonempty(e.commandId) ? e.commandId : undefined);
    if (!nonempty(commandId)) return;
    // Nothing follows a terminal event for the same command: Console and
    // Cantor8 report `executed` themselves and the receipt reports it again.
    if (terminalEmitted.has(commandId)) return;
    let txEvent: CIP0103TxChangedEvent | null;
    switch (e.status) {
      case 'pending':
      case 'submitted':
        if (pendingEmitted.has(commandId)) return;
        txEvent = { status: 'pending', commandId };
        break;
      case 'signed': txEvent = signedEvent(tx, commandId); break;
      case 'committed': txEvent = executedEvent(tx, commandId); break;
      case 'rejected':
      case 'failed': txEvent = { status: 'failed', commandId, ...failureOf(e) }; break;
      default: return;
    }
    if (txEvent) {
      if ((txEvent.status === 'failed' || txEvent.status === 'executed') && !terminalEmitted.claim(commandId)) return;
      eventBus.emit<CIP0103TxChangedEvent>(CIP0103_EVENTS.TX_CHANGED, txEvent);
    }
  });
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Command ids that already produced a terminal `executed` or `failed` event.
 * Bounded; a new bridge submission with the same command id starts afresh.
 */
class TerminalEmits {
  private readonly ids = new Set<string>();
  has(commandId: string): boolean {
    return this.ids.has(commandId);
  }
  /** True when this is the first terminal event for the command. */
  claim(commandId: string): boolean {
    if (this.ids.has(commandId)) return false;
    this.ids.add(commandId);
    if (this.ids.size > 256) this.ids.delete(this.ids.values().next().value as string);
    return true;
  }
  forget(commandId: string): void {
    this.ids.delete(commandId);
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function signedEvent(value: unknown, commandId: string): CIP0103TxChangedEvent | null {
  const tx = record(value);
  const p = record(tx?.payload) ?? tx;
  return nonempty(p?.signature) && nonempty(p?.signedBy) && nonempty(p?.party)
    ? { status: 'signed', commandId, payload: { signature: p.signature, signedBy: p.signedBy, party: p.party } } : null;
}
function executedEvent(value: unknown, commandId: string): CIP0103TxChangedEvent | null {
  const tx = record(value);
  const p = record(tx?.payload) ?? tx;
  return nonempty(p?.updateId) && p.updateId !== commandId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.updateId) &&
    typeof p.completionOffset === 'number' &&
    Number.isSafeInteger(p.completionOffset) && p.completionOffset >= 0
    ? { status: 'executed', commandId, payload: { updateId: p.updateId, completionOffset: p.completionOffset } } : null;
}

function normalizeParams(
  params?: CIP0103RequestParams,
): Record<string, unknown> {
  if (!params) return {};
  if (Array.isArray(params)) return (params[0] as Record<string, unknown>) ?? {};
  return params;
}

function sessionToAccount(session: {
  partyId: unknown;
  network: string;
  hasPreapproval?: boolean;
  utilityPreapprovalAdmins?: string[];
}): CIP0103Account & PartyLayerAccountExtension {
  return {
    primary: true,
    partyId: String(session.partyId),
    status: 'allocated',
    hint: '',
    publicKey: '',
    namespace: '',
    networkId: toCAIP2Network(session.network).networkId,
    signingProviderId: '',
    // Fund-safety passthrough, present only when the wallet reported it.
    ...preapproval(session),
  };
}

/** PartyLayer's payout-preapproval fields, only when the wallet reported them. */
function preapproval(session: { hasPreapproval?: boolean; utilityPreapprovalAdmins?: string[] }): PartyLayerAccountExtension {
  return {
    ...(typeof session.hasPreapproval === 'boolean' ? { hasPreapproval: session.hasPreapproval } : {}),
    ...(Array.isArray(session.utilityPreapprovalAdmins) ? { utilityPreapprovalAdmins: session.utilityPreapprovalAdmins } : {}),
  };
}

/** ConnectResult while a session is active; the session was opened on a network. */
const CONNECTED: CIP0103ConnectResult = Object.freeze({ isConnected: true, isNetworkConnected: true });
/** ConnectResult without a session, with the reasons the reference SDK reports. */
const NOT_CONNECTED: CIP0103ConnectResult = Object.freeze({
  isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated', networkReason: 'Unauthenticated',
});

/** The wallet's FailureError for a failed transaction, when the status carries one. */
function failureOf(event: Record<string, unknown>): { error?: { code: number; message: string; data?: unknown } } {
  // The client keeps the wallet's own txChanged under `raw` (a few envelopes deep).
  const raw = record(event.raw);
  const inner = record(record(raw?.event)?.raw);
  const error = [raw?.error, record(raw?.tx)?.error, inner?.error, record(raw?.event)?.error]
    .map(record).find((candidate) => candidate !== null) ?? null;
  if (!error || typeof error.code !== 'number' || typeof error.message !== 'string') return {};
  return { error: { code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) } };
}

/**
 * The Ledger API body from a `{ response }` envelope, parsed. A body that is
 * not JSON is a wallet fault, never returned as data.
 */
function parseLedgerBody(result: unknown): CIP0103LedgerApiResponse {
  const envelope = record(result);
  const body = envelope && 'response' in envelope ? envelope.response : result;
  if (typeof body !== 'string') {
    if (body && typeof body === 'object') return body as CIP0103LedgerApiResponse;
    throw internalError('The wallet returned no Ledger API response body');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw internalError('The wallet returned a Ledger API response that is not JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw internalError('The wallet returned a Ledger API response that is not a JSON object');
  return parsed as CIP0103LedgerApiResponse;
}
