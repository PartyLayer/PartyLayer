import type { CIP0103Provider } from '@partylayer/core';
import { CIP0103EventBus, JSON_RPC_ERRORS, ProviderRpcError, RPC_ERRORS, toProviderRpcError } from '@partylayer/provider';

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
        if (
          args.method === 'connect' ||
          args.method === 'disconnect' ||
          args.method === 'signMessage'
        ) {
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
    for (const name of ['statusChanged', 'accountsChanged', 'txChanged', 'connected']) {
      const listener = (...args: unknown[]) => {
        if (!disposed && next === options.native()) events.emit(name, ...args);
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
          if (!disposed && captured === revision && next === options.native())
            events.emit(event, value);
        },
        () => {}
      );
    }
    events.emit('connected', { isConnected: true });
  };

  for (const name of ['statusChanged', 'accountsChanged', 'txChanged', 'connected']) {
    const listener = (...args: unknown[]) => {
      if (!options.native() && !disposed) events.emit(name, ...args);
    };
    options.bridge.on(name, listener);
    bridgeSubscriptions.push(() => options.bridge.removeListener(name, listener));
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
