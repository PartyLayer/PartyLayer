import type { CIP0103Provider } from '@partylayer/core';
import { CIP0103EventBus, JSON_RPC_ERRORS, ProviderRpcError, toProviderRpcError } from '@partylayer/provider';
import { assertExecuteCorrelation } from './prepare-execute';

interface SessionProviderOptions {
  bridge: CIP0103Provider;
  native: () => CIP0103Provider | null;
  ensureSession: () => Promise<unknown>;
  guardNetwork: () => void;
  subscribe: (changed: () => void) => () => void;
  /** Active wallet id, for error details only. */
  walletId?: () => string | undefined;
}

/**
 * Stable public facade: native account/ledger responses retain their real shape.
 *
 * Native `prepareExecute` / `prepareExecuteAndWait` results are the wallet's
 * own CIP-0103 result, returned unchanged. Only a result that contradicts the
 * request (another command id, conflicting update ids) is rejected, as
 * SUBMISSION_OUTCOME_UNKNOWN. The receipt contract is deliberately not applied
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
          options.guardNetwork();
        const result = await native.request<T>(args);
        if (args.method === 'prepareExecute' || args.method === 'prepareExecuteAndWait')
          assertExecuteCorrelation(result, args.params, options.walletId?.());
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
