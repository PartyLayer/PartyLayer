import type { CIP0103Provider } from '@partylayer/core';
import { CIP0103EventBus, JSON_RPC_ERRORS, ProviderRpcError, RPC_ERRORS, toProviderRpcError } from '@partylayer/provider';

/** The CIP-0103 events forwarded from the active wallet (openrpc-dapp-api.json 0.5.0 plus the remote API's `connected`). */
const NATIVE_EVENTS = ['statusChanged', 'accountsChanged', 'txChanged', 'connected', 'messageSignature'] as const;

/** Writes outside CIP-0103 that a native wallet would get with no submission report. */
const UNGUARDED_WRITE_METHODS = new Set(['prepareTransaction', 'executeTransaction', 'signTransaction']);
import { assertExecuteCorrelation, unknownIfDispatched } from './prepare-execute';

/** Reports the outcome of one native submission (see `beginSubmission`). */
export interface NativeSubmissionReport {
  /**
   * The wallet answered; `result` is its raw CIP-0103 result. Returns an error
   * to throw instead of the result (a failed result for a command id this
   * client already submitted is an unknown outcome), else undefined.
   */
  settled(result: unknown): unknown;
  /**
   * The request failed, or its result contradicted the request. Returns the
   * error to surface: `error` itself, or an unknown outcome when a definite
   * refusal concerns a command id this client already submitted.
   */
  failed(error: unknown): unknown;
}

interface SessionProviderOptions {
  bridge: CIP0103Provider;
  native: () => CIP0103Provider | null;
  ensureSession: () => Promise<unknown>;
  /**
   * The disconnected StatusEvent the native wallet pushed when it ended the
   * session, read once; null when the session ended another way.
   */
  endedStatus?: () => unknown;
  /**
   * Runs a native `ledgerApi` request: `send` asks the wallet. The client uses
   * it to share one in-flight answer between identical reads of one session.
   */
  ledgerRead?: <T>(params: unknown, send: () => Promise<T>) => Promise<T>;
  /** Refuse a call on the wrong network; a write may first ask the wallet again. */
  guardNetwork: (method: string) => void | Promise<void>;
  subscribe: (changed: () => void) => () => void;
  /** Active wallet id, for error details only. */
  walletId?: () => string | undefined;
  /**
   * Called just before a native `prepareExecute` / `prepareExecuteAndWait` is
   * sent, after the session and network checks, so the client can report the
   * submission's `tx:status` exactly as `client.submitTransaction` does.
   */
  beginSubmission?: (params: unknown) => NativeSubmissionReport | undefined;
}

/**
 * Stable public facade: native account/ledger responses retain their real shape.
 *
 * Native `prepareExecute` / `prepareExecuteAndWait` results are the wallet's
 * own CIP-0103 result, returned unchanged. Only a result that contradicts the
 * request (another command id, conflicting update ids) is rejected, as
 * SUBMISSION_OUTCOME_UNKNOWN. A failure after the request may have reached the
 * wallet (a timeout, a transport or internal error) is SUBMISSION_OUTCOME_UNKNOWN
 * too, exactly as on the bridge path; definite answers (4001, -32003, invalid
 * params) keep the wallet's own code. Each submission is reported on the
 * client's `tx:status`. The receipt contract is deliberately not applied
 * here: it would have to rewrite `payload.updateId`, which leaves an `executed`
 * result outside the CIP-0103 shape, or turn the result into an error, which
 * can invite a retry of a write the wallet already accepted. Callers that need
 * the contract call `normalizeWalletReceipt` / `isCantonUpdateId` from
 * `@partylayer/core`, or use `client.submitTransaction`, which applies it.
 */
export function createSessionProvider(options: SessionProviderOptions): {
  provider: CIP0103Provider;
  destroy: () => void;
} {
  const events = new CIP0103EventBus();
  let current: CIP0103Provider | null = null;
  let disposed = false;
  let revision = 0;
  const nativeSubscriptions: (() => void)[] = [];
  const bridgeSubscriptions: (() => void)[] = [];
  /** The native wallet's last StatusEvent, so a disconnect reports that wallet. */
  let lastNativeStatus: Record<string, unknown> | null = null;
  /** A disconnected status the native wallet itself pushed, merged into the next one reported. */
  let nativeDisconnect: Record<string, unknown> | null = null;
  /** That disconnected status already reached the application. */
  let nativeDisconnectForwarded = false;

  const provider: CIP0103Provider = {
    request: async <T>(args: Parameters<CIP0103Provider['request']>[0]): Promise<T> => {
      try {
        if (args === null || typeof args !== 'object' || Array.isArray(args) || typeof args.method !== 'string') {
          throw new ProviderRpcError('Request must be an object with a string method', JSON_RPC_ERRORS.INVALID_REQUEST);
        }
        if (args.params !== undefined && (args.params === null || typeof args.params !== 'object')) {
          throw new ProviderRpcError('Request params must be an object or array', JSON_RPC_ERRORS.INVALID_PARAMS);
        }
        if (disposed) throw new Error('PartyLayer client was destroyed');
        // Lifecycle stays at the kit boundary. Message signing keeps its reviewed
        // encoding/normalization policy (including Console's declared encoding).
        if (args.method === 'connect') {
          const result = await options.bridge.request<T>(args);
          // A native wallet answers with its own ConnectResult, as the
          // reference SDK returns `status().connection` after connecting.
          const native = options.native();
          if (!native) return result;
          try {
            const status = await native.request<{ connection?: unknown }>({ method: 'status' });
            const connection = status?.connection as { isConnected?: unknown } | undefined;
            return (connection && connection.isConnected === true ? connection : result) as T;
          } catch {
            return result;
          }
        }
        if (args.method === 'disconnect' || args.method === 'signMessage') {
          return options.bridge.request<T>(args);
        }
        await options.ensureSession();
        const native = options.native();
        if (!native) return options.bridge.request<T>(args);
        if (
          [
            'prepareExecute',
            'prepareExecuteAndWait',
            'prepareTransaction',
            'executeTransaction',
            'signTransaction',
            'ledgerApi',
          ].includes(args.method)
        )
          await options.guardNetwork(args.method);
        // Not CIP-0103 methods. Sent straight to a native wallet they would
        // bypass the submission report (in-flight guard, tx:status, unknown
        // outcome), so they are refused here; nothing is sent.
        if (UNGUARDED_WRITE_METHODS.has(args.method)) {
          throw new ProviderRpcError(`${args.method} is not a CIP-0103 method; use prepareExecute or prepareExecuteAndWait`, RPC_ERRORS.UNSUPPORTED_METHOD);
        }
        if (args.method === 'ledgerApi' && options.ledgerRead) {
          return await options.ledgerRead<T>(args.params, () => native.request<T>(args));
        }
        if (args.method !== 'prepareExecute' && args.method !== 'prepareExecuteAndWait') {
          return await native.request<T>(args);
        }
        const walletId = options.walletId?.();
        const report = options.beginSubmission?.(args.params);
        let result: T;
        try {
          result = await native.request<T>(args);
        } catch (error) {
          // Never retried: an error after dispatch is an unknown outcome.
          const surfaced = unknownIfDispatched(error, args.params, walletId);
          throw report ? report.failed(surfaced) : surfaced;
        }
        try {
          assertExecuteCorrelation(result, args.params, walletId);
        } catch (error) {
          throw report ? report.failed(error) : error;
        }
        const refused = report?.settled(result);
        if (refused !== undefined) throw refused;
        return result;
      } catch (error) {
        throw toProviderRpcError(error);
      }
    },
    on: (event, listener) => {
      events.on(event, listener);
      return provider;
    },
    emit: (event, ...args) => events.emit(event, ...args),
    removeListener: (event, listener) => {
      events.removeListener(event, listener);
      return provider;
    },
  };
  events.setOwner(provider);

  const refresh = () => {
    const next = options.native();
    if (next === current) return;
    ++revision;
    nativeSubscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
    current = next;
    if (!next || disposed) return;
    const captured = revision;
    for (const name of NATIVE_EVENTS) {
      const listener = (...args: unknown[]) => {
        if (name === 'statusChanged') noteNativeStatus(args[0]);
        if (!disposed && next === options.native()) {
          if (name === 'statusChanged' && nativeDisconnect === args[0]) nativeDisconnectForwarded = true;
          events.emit(name, ...args);
        }
      };
      next.on(name, listener);
      nativeSubscriptions.push(() => next.removeListener(name, listener));
    }
    // Initial account/status reads are live wallet responses. Failed optional
    // methods do not turn one cached party into an invented full account list.
    for (const [method, event] of [
      ['status', 'statusChanged'],
      ['listAccounts', 'accountsChanged'],
    ] as const) {
      void next.request({ method }).then(
        (value) => {
          if (event === 'statusChanged') noteNativeStatus(value);
          if (!disposed && captured === revision && next === options.native())
            events.emit(event, value);
        },
        () => {}
      );
    }
    // No synthesized `connected`: CIP-0103 defines it for async (remote)
    // wallets, which emit it themselves; it is forwarded above.
  };

  for (const name of NATIVE_EVENTS) {
    const listener = (...args: unknown[]) => {
      if (options.native() || disposed) return;
      if (name === 'statusChanged' && lastNativeStatus) {
        // The session of a native wallet ended. Report it as that wallet's
        // status (its provider, and its own disconnected status when it pushed
        // one), with PartyLayer's reason (`disconnect`, `switched`,
        // `other_tab`) when there is one. Deferred by a microtask so a status
        // the wallet pushes in the same turn is merged rather than lost.
        const bridged = args[0] as { connection?: Record<string, unknown> } | undefined;
        queueMicrotask(() => {
          if (disposed || options.native()) return;
          // The wallet's own disconnected status already reached the
          // application: report the end again only to add PartyLayer's reason.
          const reason = bridged?.connection?.reason;
          const plReason = reason === 'switched' || reason === 'disconnect' || reason === 'other_tab';
          if (nativeDisconnectForwarded && !plReason) {
            lastNativeStatus = null;
            nativeDisconnect = null;
            nativeDisconnectForwarded = false;
            return;
          }
          events.emit(name, nativeDisconnectStatus(bridged));
        });
        return;
      }
      events.emit(name, ...args);
    };
    options.bridge.on(name, listener);
    bridgeSubscriptions.push(() => options.bridge.removeListener(name, listener));
  }
  function noteNativeStatus(value: unknown): void {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const status = value as Record<string, unknown>;
    const connection = status.connection as { isConnected?: unknown } | undefined;
    if (!status.provider || typeof status.provider !== 'object') return;
    lastNativeStatus = status;
    nativeDisconnect = connection?.isConnected === false ? status : null;
    nativeDisconnectForwarded = false;
  }

  /** The disconnected StatusEvent for a native wallet whose session ended. */
  function nativeDisconnectStatus(bridged: { connection?: Record<string, unknown> } | undefined): Record<string, unknown> {
    const ended = options.endedStatus?.() as Record<string, unknown> | null | undefined;
    const own = nativeDisconnect ?? (ended && typeof ended === 'object' && ended.provider && ended.connection ? ended : null);
    const base = own ?? lastNativeStatus ?? {};
    const ownConnection = (own?.connection ?? {}) as Record<string, unknown>;
    const reason = bridged?.connection?.reason;
    const plReason = reason === 'switched' || reason === 'disconnect' || reason === 'other_tab' ? reason : undefined;
    lastNativeStatus = null;
    nativeDisconnect = null;
    nativeDisconnectForwarded = false;
    return {
      provider: base.provider,
      connection: {
        ...ownConnection,
        isConnected: false,
        isNetworkConnected: ownConnection.isNetworkConnected === true,
        ...(plReason ? { reason: plReason } : ownConnection.reason === undefined ? { reason: 'Disconnected' } : {}),
      },
    };
  }

  const unsubscribe = options.subscribe(refresh);
  refresh();
  return {
    provider,
    destroy: () => {
      if (disposed) return;
      disposed = true;
      ++revision;
      unsubscribe();
      nativeSubscriptions.splice(0).forEach((remove) => remove());
      bridgeSubscriptions.splice(0).forEach((remove) => remove());
      current = null;
      events.removeAllListeners();
    },
  };
}
