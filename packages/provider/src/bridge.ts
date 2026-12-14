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
  LedgerApiMethod,
} from '@partylayer/core';
import { CIP0103_EVENTS, SubmissionOutcomeUnknownError } from '@partylayer/core';
import { CIP0103EventBus } from './event-bus';
import { unsupportedMethod, disconnected, resourceUnavailable } from './errors';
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
        await (options ? client.connect(options) : client.connect());
        return {
          isConnected: true,
        } satisfies CIP0103ConnectResult;
      }

      case 'disconnect': {
        await client.disconnect();
        return undefined;
      }

      case 'isConnected': {
        const session = await client.getActiveSession();
        return {
          isConnected: session !== null,
          reason: session ? undefined : 'No active session',
        } satisfies CIP0103ConnectResult;
      }

      case 'status': {
        const session = await client.getActiveSession();
        return {
          connection: {
            isConnected: session !== null,
          },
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
        const result = await client.signMessage({
          message: String(p.message ?? ''),
          nonce: p.nonce ? String(p.nonce) : undefined,
          domain: p.domain ? String(p.domain) : undefined,
        });
        return String(result.signature);
      }

      case 'prepareExecute':
        await submitPrepared(client, normalizeParams(params), eventBus, pendingEmitted, terminalEmitted);
        return undefined;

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
        const result = await client.ledgerApi({
          // Forward the verb case AND the body type (string OR object) UNCHANGED;
          // the active wallet's adapter normalizes to its required shape
          // (lower+object for CIP-0103, string for Loop/Bron). Do NOT String()
          // the body — that would turn an object into "[object Object]".
          requestMethod: String(p.requestMethod ?? 'get') as LedgerApiMethod,
          resource: String(p.resource ?? ''),
          ...(p.body !== undefined ? { body: p.body as string | Record<string, unknown> } : {}),
          ...(p.query !== undefined ? { query: p.query as Record<string, unknown> } : {}),
          ...(p.path !== undefined ? { path: p.path as Record<string, unknown> } : {}),
        });
        return result satisfies CIP0103LedgerApiResponse;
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
      connection: { isConnected: true },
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
        hasPreapproval: session.hasPreapproval,
        utilityPreapprovalAdmins: session.utilityPreapprovalAdmins,
      },
    ] satisfies CIP0103Account[]);

    // Emit CIP-0103 'connected' event (async wallet completion signal)
    eventBus.emit(CIP0103_EVENTS.CONNECTED, {
      isConnected: true,
    } satisfies CIP0103ConnectResult);
  });

  // session:disconnected and session:expired → statusChanged (disconnected).
  // The SDK's reason is passed on, so a session store can tell a wallet switch
  // ('switched'), an application logout ('disconnect') and a session another
  // tab replaced or ended ('other_tab') from a dropped session.
  const disconnectedStatus = (event?: unknown) => {
    const reason = record(event)?.reason;
    eventBus.emit(CIP0103_EVENTS.STATUS_CHANGED, {
      connection: { isConnected: false },
      provider: {
        id: 'partylayer',
        version: PROVIDER_VERSION,
        providerType: 'browser',
      },
      ...(reason === 'switched' || reason === 'disconnect' || reason === 'other_tab' ? { reason } : {}),
    } satisfies CIP0103StatusEvent & { reason?: string });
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
      case 'failed': txEvent = { status: 'failed', commandId }; break;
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
}): CIP0103Account {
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
    hasPreapproval: session.hasPreapproval,
    utilityPreapprovalAdmins: session.utilityPreapprovalAdmins,
  };
}
