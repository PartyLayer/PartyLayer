/**
 * Extension target-channel CIP-0103 provider.
 *
 * Builds a working CIP-0103 provider for a wallet discovered via
 * `canton:announceProvider` (see discovery.ts). Announce wallets route requests
 * over the splice-wallet postMessage protocol — the dApp posts a
 * `SPLICE_WALLET_REQUEST` on `window` and the extension replies with a
 * `SPLICE_WALLET_RESPONSE`, correlated by JSON-RPC id and routed by `target`.
 *
 * This is a self-contained, dependency-free implementation of that wire
 * protocol. We deliberately do NOT depend on `@canton-network/dapp-sdk`'s
 * `ExtensionAdapter`: its single bundled entry statically imports
 * `@walletconnect/sign-client` (an optional peer used only by its
 * WalletConnectAdapter), which is not installed and breaks every downstream
 * webpack/Next build that pulls `@partylayer/provider` into its graph
 * (confirmed against the live demo's `next build`). The protocol constants and
 * message shapes below mirror `@canton-network/core-types` (`WalletEvent`,
 * `SpliceMessage`) verbatim, so behaviour matches the official adapter.
 */

import type {
  CIP0103Provider,
  CIP0103RequestPayload,
} from '@partylayer/core';
import { CIP0103EventBus } from './event-bus';
import { ProviderRpcError, JSON_RPC_ERRORS, RPC_ERRORS } from './errors';
import { validateRequestPayload } from './request-validation';

// ─── Splice wallet postMessage protocol (mirrors @canton-network/core-types) ──

const SPLICE_WALLET_REQUEST = 'SPLICE_WALLET_REQUEST';
const SPLICE_WALLET_RESPONSE = 'SPLICE_WALLET_RESPONSE';

interface SpliceResponseMessage {
  type: typeof SPLICE_WALLET_RESPONSE;
  response: {
    jsonrpc: '2.0';
    id?: string | number | null;
    result?: unknown;
    error?: { code: number; message: string; data?: unknown };
  };
}

export interface ExtensionChannelOptions {
  /** Routing key (announce `target`) included on every request message. */
  target?: string;
  /**
   * Timeout in ms for silent requests (status, account and network reads,
   * ledger reads). Default 30000. User-approval requests are not bounded by it:
   * the user may take longer. `connect` has no channel deadline at all; the
   * caller's connect deadline or abort signal ends the wait. `signMessage`,
   * `prepareExecute` and `prepareExecuteAndWait` end after
   * {@link EXTENSION_APPROVAL_TIMEOUT_MS} (10 minutes) as an error marked
   * `delivered`, so a submit that never hears back is reported as outcome
   * unknown, not failed. `destroy()` and `abortPending()` end them sooner.
   */
  timeoutMs?: number;
  /**
   * How long `connect` waits for the extension to answer a silent `status`
   * read before it asks for approval. Default
   * {@link EXTENSION_LIVENESS_TIMEOUT_MS}. An extension that was disabled,
   * removed or updated after it announced never answers; `connect` then fails
   * at once with code 4900 and `data.reason: 'unresponsive'`, instead of
   * waiting for the caller's whole connect deadline.
   */
  livenessTimeoutMs?: number;
}

/** Default time in ms an extension has to answer the liveness read before `connect`. */
export const EXTENSION_LIVENESS_TIMEOUT_MS = 5_000;

/**
 * Ceiling in ms for a user-approval request (`signMessage`, `prepareExecute`,
 * `prepareExecuteAndWait`) over an extension channel: 10 minutes. Long enough
 * for any real approval; it exists so that an extension that died mid-request
 * (service worker restarted, extension updated or disabled) cannot hold the
 * caller forever. The request ends as -32603 marked `delivered`, which a submit
 * reports as SUBMISSION_OUTCOME_UNKNOWN.
 */
export const EXTENSION_APPROVAL_TIMEOUT_MS = 10 * 60_000;

/**
 * Methods that wait for the user in the wallet. A 30 s channel deadline would
 * report a timeout while the wallet still shows the approval, and a later
 * approval would then connect or execute without the dApp.
 */
const APPROVAL_METHODS: ReadonlySet<string> = new Set([
  'connect',
  'signMessage',
  'prepareExecute',
  'prepareExecuteAndWait',
]);

/** Approval methods without a channel deadline: the caller's own ends the wait. */
const CALLER_BOUNDED_METHODS: ReadonlySet<string> = new Set(['connect']);

export interface ExtensionChannelProvider extends CIP0103Provider {
  /** Remove the channel listener, reject pending RPCs and release subscriptions. */
  destroy(): void;
  /**
   * End every pending request without destroying the channel. Each one rejects
   * as -32603 marked `delivered`: the extension had it, so a pending submit is
   * reported as outcome unknown, never as failed. Later requests work as usual.
   */
  abortPending(reason?: string): void;
}

let channelSeq = 0;

/**
 * Create a CIP-0103 provider that talks the splice-wallet postMessage protocol
 * over the page `window`, routed by `target`.
 */
export function createExtensionChannelProvider(
  options: ExtensionChannelOptions = {},
): ExtensionChannelProvider {
  const target = options.target;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const livenessTimeoutMs = options.livenessTimeoutMs ?? EXTENSION_LIVENESS_TIMEOUT_MS;
  const eventBus = new CIP0103EventBus();
  // Unique per-provider prefix so concurrent providers never match each other's
  // responses on the shared window message bus.
  const channelId = `pl-${++channelSeq}-${target ?? 'ext'}`;
  let requestSeq = 0;
  let listening = false;
  let destroyed = false;
  const subscribedEvents = new Set<string>();

  function listen(): void {
    if (!listening && typeof window !== 'undefined') {
      window.addEventListener('message', onMessage as EventListener);
      listening = true;
    }
  }

  function detachIfIdle(): void {
    if (pending.size > 0 || [...subscribedEvents].some(name => eventBus.listenerCount(name) > 0)) return;
    if (listening && typeof window !== 'undefined') window.removeEventListener('message', onMessage as EventListener);
    listening = false;
  }

  const pending = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (reason: unknown) => void;
      timer: ReturnType<typeof setTimeout> | undefined;
    }
  >();

  function onMessage(event: MessageEvent): void {
    // Only accept responses posted on the page's OWN window by the content
    // script — never cross-window or cross-origin messages.
    if (event.source !== window) return;
    const selfOrigin =
      typeof window !== 'undefined' ? window.location?.origin : undefined;
    if (selfOrigin && selfOrigin !== 'null' && event.origin !== selfOrigin) return;

    const notification = event.data as { type?: string; target?: string; request?: { id?: unknown; jsonrpc?: string; method?: string; params?: unknown } } | undefined;
    if (notification?.type === SPLICE_WALLET_REQUEST && notification.request?.jsonrpc === '2.0' &&
        notification.request.id == null && (!target || notification.target === target)) {
      // Every notification the wallet pushes is an event of that name, as the
      // reference transport forwards it (@canton-network/core-provider-dapp
      // DappSyncProvider: `emit(method, params)`), including `messageSignature`.
      const method = notification.request.method;
      if (typeof method === 'string' && method) eventBus.emit(method, notification.request.params);
      return;
    }
    const data = event.data as Partial<SpliceResponseMessage> | undefined;
    if (!data || data.type !== SPLICE_WALLET_RESPONSE || !data.response) return;
    const { id, result, error } = data.response;
    if (id === undefined || id === null) return;
    const entry = pending.get(String(id));
    if (!entry) return; // not ours (different provider / stale)
    pending.delete(String(id));
    clearTimeout(entry.timer);
    detachIfIdle();
    if (error) {
      entry.reject(
        new ProviderRpcError(
          error.message || 'Wallet request failed',
          typeof error.code === 'number' ? error.code : JSON_RPC_ERRORS.INTERNAL_ERROR,
          error.data,
        ),
      );
    } else {
      entry.resolve(result);
    }
  }

  function postTargetOrigin(): string {
    const origin = typeof window !== 'undefined' ? window.location?.origin : undefined;
    return origin && origin !== 'null' ? origin : '*';
  }

  /**
   * Post one request. `liveness` bounds a silent read whose silence means the
   * extension is gone: it rejects as not delivered, 4900 `unresponsive`.
   */
  function send<T>(args: CIP0103RequestPayload, liveness?: number): Promise<T> {
    listen();
    const id = `${channelId}-${++requestSeq}`;
    return new Promise<T>((resolve, reject) => {
      const limitMs = liveness ?? (APPROVAL_METHODS.has(args.method) ? EXTENSION_APPROVAL_TIMEOUT_MS : timeoutMs);
      const timer = CALLER_BOUNDED_METHODS.has(args.method) ? undefined : setTimeout(() => {
        pending.delete(id);
        detachIfIdle();
        if (liveness !== undefined) {
          reject(new ProviderRpcError(
            'Wallet extension is not responding',
            RPC_ERRORS.DISCONNECTED,
            { reason: 'unresponsive' },
          ));
          return;
        }
        // The extension had the request: its outcome is unknown, not refused.
        reject(
          new ProviderRpcError(
            `Wallet request "${args.method}" timed out after ${limitMs}ms`,
            JSON_RPC_ERRORS.INTERNAL_ERROR,
            { delivered: true },
          ),
        );
      }, limitMs);
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });

      const message = {
        type: SPLICE_WALLET_REQUEST,
        request: {
          jsonrpc: '2.0' as const,
          id,
          method: args.method,
          ...(args.params !== undefined ? { params: args.params } : {}),
        },
        ...(target ? { target } : {}),
      };
      try { window.postMessage(message, postTargetOrigin()); }
      catch (error) {
        pending.delete(id); clearTimeout(timer); detachIfIdle(); reject(error);
      }
    });
  }

  const provider: ExtensionChannelProvider = {
    request<T>(args: CIP0103RequestPayload): Promise<T> {
      try { validateRequestPayload(args); }
      catch (error) { return Promise.reject(error); }
      if (destroyed) return Promise.reject(new ProviderRpcError('Extension channel was destroyed', RPC_ERRORS.DISCONNECTED));
      if (typeof window === 'undefined') {
        return Promise.reject(
          new ProviderRpcError('No window: extension channel unavailable', JSON_RPC_ERRORS.INTERNAL_ERROR),
        );
      }
      if (args.method !== 'connect') return send<T>(args);
      // A connect has no channel deadline, so first check that the extension
      // still answers at all. Any answer, an error included, proves it is there.
      return send({ method: 'status' }, livenessTimeoutMs).then(
        () => {
          if (destroyed) throw new ProviderRpcError('Extension channel was destroyed', RPC_ERRORS.DISCONNECTED);
          return send<T>(args);
        },
        (error: unknown) => {
          if (destroyed || (error as { data?: { reason?: unknown } } | null)?.data?.reason === 'unresponsive') throw error;
          return send<T>(args);
        },
      );
    },
    on(event, listener) {
      if (destroyed) return provider;
      eventBus.on(event, listener);
      subscribedEvents.add(event);
      listen();
      return provider;
    },
    emit(event, ...args) {
      return eventBus.emit(event, ...args);
    },
    removeListener(event, listener) {
      eventBus.removeListener(event, listener);
      detachIfIdle();
      return provider;
    },
    abortPending(reason = 'Wallet request ended before the extension answered') {
      const entries = [...pending.values()];
      pending.clear();
      for (const entry of entries) {
        clearTimeout(entry.timer);
        // Delivered: the extension may still act on it, so the outcome is unknown.
        entry.reject(new ProviderRpcError(reason, JSON_RPC_ERRORS.INTERNAL_ERROR, { delivered: true }));
      }
      detachIfIdle();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      eventBus.removeAllListeners();
      subscribedEvents.clear();
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        // Already posted: the extension may still act on it, so mark it
        // delivered (a pending submit is then outcome unknown, not failed).
        entry.reject(new ProviderRpcError('Extension channel was destroyed', RPC_ERRORS.DISCONNECTED, { delivered: true }));
      }
      pending.clear();
      detachIfIdle();
    },
  };

  eventBus.setOwner(provider);
  return provider;
}
