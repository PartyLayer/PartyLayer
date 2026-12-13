import { cauriAdapterFactory } from '@lithiumdigital/cauri-dapp-sdk';
import type { OfficialAdapterFactory, OfficialProvider, OfficialProviderAdapter } from '@partylayer/core';
import { explicitlyDisconnected, liveConnection } from './connection-result';
import { commandIdOf, guardHostedProvider, isAuthSuccess, outcomeUnknown, markOwnWindowRules } from './hosted-window';

/**
 * After the user approves a transaction, Cauri 0.2 waits for the executed
 * `txChanged` stream event with no deadline (`waitForTerminalTx`,
 * dist/index.js:448-470). A stream event lost while the connection was down
 * would leave the request pending forever; PartyLayer ends it as
 * SUBMISSION_OUTCOME_UNKNOWN instead.
 */
export const CAURI_OUTCOME_TIMEOUT_MS = 60_000;
const TX_APPROVED = 'SPLICE_WALLET_TX_APPROVED';
/** Gateway answers that prove the session token is no longer accepted. */
const SESSION_LOSS_CODES = [401, 4100];
/** Command id aliases kept for late stream events. */
const MAX_ALIASES = 100;

type Listener = (...args: unknown[]) => void;

/** The parts of the vendor's `CauriProvider` instance PartyLayer observes. */
interface CauriInternals {
  rpc?: { call?: (method: string, params?: unknown, token?: string) => Promise<unknown> };
  emit(event: string, ...args: unknown[]): unknown;
}

interface CauriState {
  /**
   * Cauri's own command id -> the application's command id. Recorded only from
   * the gateway's `prepareExecute` answer to a request that carried that
   * application id, so each entry is proven to belong to that request.
   */
  aliases: Map<string, string>;
  /** A stream-error recheck in flight; later stream errors wait for it. */
  checking?: Promise<void>;
}

const states = new WeakMap<object, CauriState>();

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** The vendor's `lastPathSegment` (dist/index.js:515-518): the command id it waits for. */
function walletCommandIdOf(userUrl: string): string {
  const trimmed = userUrl.replace(/\/+$/, '');
  return trimmed.substring(trimmed.lastIndexOf('/') + 1);
}

function sessionLost(error: unknown): boolean {
  const code = record(record(error)?.error)?.code;
  return typeof code === 'number' && SESSION_LOSS_CODES.includes(code);
}

/**
 * Observe one vendor provider instance (the vendor caches it per adapter), once.
 *
 * - Command ids. Cauri assigns its own command id: `beginPrepareExecute` takes
 *   it from the `userUrl` of this request's own `prepareExecute` answer
 *   (dist/index.js:428-435) and resolves `prepareExecuteAndWait` only with the
 *   `txChanged` event naming exactly that id (dist/index.js:455, 490-498).
 *   Watching that same answer proves which application command it belongs to.
 * - Stream errors. The vendor reports every EventSource `error` as a disconnect
 *   (`statusChanged { isConnected: false, reason: 'stream_error' }`,
 *   dist/index.js:307-312, 232). EventSource fires `error` on every dropped
 *   connection before it reconnects by itself, so it proves nothing about the
 *   session. The disconnect is passed on only when the gateway confirms it.
 */
function instrument(official: OfficialProvider): CauriState {
  const existing = states.get(official);
  if (existing) return existing;
  const state: CauriState = { aliases: new Map() };
  states.set(official, state);
  const internals = official as unknown as CauriInternals;

  const rpc = internals.rpc;
  if (rpc && typeof rpc.call === 'function') {
    const call = rpc.call.bind(rpc);
    rpc.call = async (method, params, token) => {
      let result: unknown;
      try {
        result = await call(method, params, token);
      } catch (error) {
        // Only the gateway's own JSON-RPC error (`CauriRpcError`, dist/index.js:201)
        // refuses the command. A lost, empty or unreadable answer
        // (dist/index.js:187-203) may follow a command the gateway created.
        if (method === 'prepareExecute' && !record(record(error)?.error)) {
          throw outcomeUnknown('cauri', commandIdOf(params), error);
        }
        throw error;
      }
      const requested = method === 'prepareExecute' ? commandIdOf(params) : undefined;
      const userUrl = record(result)?.userUrl;
      if (requested && typeof userUrl === 'string') {
        const walletCommandId = walletCommandIdOf(userUrl);
        if (walletCommandId && walletCommandId !== requested) {
          state.aliases.delete(walletCommandId);
          state.aliases.set(walletCommandId, requested);
          if (state.aliases.size > MAX_ALIASES) state.aliases.delete(state.aliases.keys().next().value as string);
        }
      }
      return result;
    };
  }

  const emit = internals.emit.bind(official);
  internals.emit = (event, ...args) => {
    if (event !== 'statusChanged' || record(args[0])?.reason !== 'stream_error') return emit(event, ...args);
    state.checking ??= (async () => {
      try {
        // The vendor's isConnected asks the gateway and forgets a token it
        // refuses (dist/index.js:388-404).
        const status = await official.request({ method: 'isConnected' });
        if (explicitlyDisconnected(status)) emit(event, ...args);
      } catch (error) {
        // An unreachable gateway proves nothing; the stream reconnects itself.
        if (sessionLost(error)) emit(event, ...args);
      }
    })().finally(() => {
      state.checking = undefined;
    });
    return true;
  };
  return state;
}

/** A `txChanged` event with Cauri's command id, reported under the application's id. */
function aliasEvent(state: CauriState, event: unknown): unknown {
  const value = record(event);
  const walletCommandId = typeof value?.commandId === 'string' ? value.commandId : undefined;
  const requested = walletCommandId ? state.aliases.get(walletCommandId) : undefined;
  return requested ? { ...value, commandId: requested, walletCommandId } : event;
}

/** The executed event the vendor resolved with, under the application's command id when proven. */
function aliasResult(state: CauriState, result: unknown, params: unknown): unknown {
  const requested = commandIdOf(params);
  const value = record(result);
  const tx = record(value?.tx);
  const reported = tx?.commandId;
  if (!requested || typeof reported !== 'string' || reported === requested) return result;
  if (state.aliases.get(reported) !== requested) return result;
  return { ...value, tx: { ...tx, commandId: requested, walletCommandId: reported } };
}

function confirmApprovedSession(official: OfficialProvider, state: CauriState): OfficialProvider {
  const wrapped = new Map<Listener, Listener>();
  return {
    request: async (args) => {
      const result = await official.request(args);
      if (args.method === 'prepareExecuteAndWait') return aliasResult(state, result, args.params);
      if (args.method !== 'connect' || !explicitlyDisconnected(result)) return result;
      // The vendor SDK resolves connect only after the popup's approval. Its
      // returned flags come from the earlier, pre-approval session creation.
      // A live probe must confirm this same provider has actually connected.
      return liveConnection(await official.request({ method: 'status' })) ?? result;
    },
    on: (event, listener) => {
      if (event !== 'txChanged') return official.on(event, listener);
      const forward: Listener = (tx, ...rest) => (listener as Listener)(aliasEvent(state, tx), ...rest);
      wrapped.set(listener as Listener, forward);
      return official.on(event, forward);
    },
    emit: (event, ...args) => official.emit(event, ...args),
    removeListener: (event, listener) => {
      const forward = event === 'txChanged' ? wrapped.get(listener as Listener) : undefined;
      if (forward) wrapped.delete(listener as Listener);
      return official.removeListener(event, forward ?? listener);
    },
  };
}

/**
 * Cauri 0.2 creates the command with `prepareExecute` before it shows the
 * approval window, then reports a closed window or an approval deadline as
 * 4001 (`reason` popup_closed / timeout). Neither proves the command did not
 * run. An explicit wallet refusal (`rejected`) and a reported failure still do.
 */
function guardCauri(official: OfficialProvider, origin: string): OfficialProvider {
  const state = instrument(official);
  return guardHostedProvider(confirmApprovedSession(official, state), {
    walletId: 'cauri',
    origin,
    approved: isAuthSuccess,
    maySubmit: (error) => {
      const reason = (error as { reason?: unknown } | null)?.reason;
      return reason === 'popup_closed' || reason === 'timeout';
    },
    transactionApproval: {
      approved: (data) => record(data)?.type === TX_APPROVED,
      timeoutMs: CAURI_OUTCOME_TIMEOUT_MS,
    },
  });
}

export const cauriHostedAdapterFactory: OfficialAdapterFactory = markOwnWindowRules({
  providerId: 'cauri',
  create(host) {
    const official = cauriAdapterFactory.create(host) as unknown as OfficialProviderAdapter;
    const origin = new URL(host).origin;
    return {
      providerId: official.providerId,
      name: official.name,
      type: official.type,
      icon: official.icon,
      detect: () => official.detect(),
      provider: () => guardCauri(official.provider(), origin),
      restore: async () => {
        const restored = await official.restore?.();
        return restored ? guardCauri(restored, origin) : null;
      },
      teardown: () => official.teardown?.(),
    };
  },
});
