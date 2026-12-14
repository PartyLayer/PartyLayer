'use client';

/**
 * React hooks for PartyLayer
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import type {
  Session,
  SignedMessage,
  SignedTransaction,
  TxReceipt,
  SignMessageParams,
  SignTransactionParams,
  SubmitTransactionParams,
  LedgerApiParams,
  LedgerApiResult,
  ConnectOptions,
  RegistryStatus,
} from '@partylayer/sdk';
import { submissionErrorOutcome, type SubmissionErrorOutcome } from '@partylayer/core';
import { usePartyLayerContext } from './context';
import { disconnectSession } from './disconnect-session';
import { connectSuperseding } from './connect-supersede';

/**
 * Hook to access PartyLayer client
 */
export function usePartyLayer() {
  const { client } = usePartyLayerContext();
  if (!client) {
    throw new Error('PartyLayer client not initialized');
  }
  return client;
}

/**
 * Hook to get available wallets
 */
export function useWallets() {
  const { wallets, isLoading, error, refreshWallets } = usePartyLayerContext();
  /** `error` is the last wallet-list failure (cleared once a list loads); `refetch` loads the list again. */
  return { wallets, isLoading, error, refetch: refreshWallets };
}

/**
 * Hook to get the active SDK-layer session object.
 *
 * @deprecated Renamed from `useSession`. `useSession()` is now the reactive
 * session-store hook (`UseSessionReturn`); this legacy SDK-layer getter is
 * preserved VERBATIM under `useClientSession()`.
 * Migrate `useSession()` → `useClientSession()` if you want the old getter.
 */
export function useClientSession() {
  const { session } = usePartyLayerContext();
  return session;
}

/**
 * Hook to get registry status
 */
export function useRegistryStatus(): {
  status: RegistryStatus | null;
  refresh: () => Promise<void>;
} {
  const client = usePartyLayer();
  const [status, setStatus] = useState<RegistryStatus | null>(null);

  useEffect(() => {
    // Get initial status
    const initialStatus = client.getRegistryStatus();
    if (initialStatus) {
      setStatus(initialStatus);
    }

    // Listen to registry:status events
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = (event: any) => {
      if (event.status) {
        setStatus(event.status as RegistryStatus);
      }
    };

    // Subscribe to registry:status event
    const unsubscribe = client.on('registry:status', handler);

    return unsubscribe;
  }, [client]);

  const refresh = useCallback(async () => {
    // Trigger registry refresh by calling listWallets
    await client.listWallets();
    // Get updated status
    const updatedStatus = client.getRegistryStatus();
    if (updatedStatus) {
      setStatus(updatedStatus);
    }
  }, [client]);

  return { status, refresh };
}

/**
 * Hook to connect to a wallet.
 *
 * `connect()` calls `client.connect()` synchronously, before any `await`, so a
 * popup wallet opens inside the click that started it. A second `connect()`
 * for the same wallet while one is in flight returns the SAME in-flight promise
 * instead of starting another wallet request. A `connect()` for a different
 * wallet cancels the pending attempt and starts its own. If the client refuses
 * it because the cancelled wallet still holds the connection, the hook waits
 * for that attempt to settle and asks once more, so the user ends up connected
 * to the wallet they picked last.
 */
export function useConnect() {
  const client = usePartyLayer();
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const connectIdRef = useRef(0);
  const pendingRef = useRef<{
    client: typeof client;
    /** The wallet this attempt asked for; undefined lets the client choose. */
    walletId: string | undefined;
    controller: AbortController;
    dispose: () => void;
    /** The client request itself, settled when the client has let go of it. */
    request: Promise<Session>;
    promise: Promise<Session | null>;
  } | null>(null);
  const abortPending = useCallback((expectedClient?: typeof client) => {
    const pending = pendingRef.current;
    if (!pending || (expectedClient && pending.client !== expectedClient)) return;
    pendingRef.current = null;
    pending.dispose();
    pending.controller.abort();
  }, []);
  const [stateClient, setStateClient] = useState(client);
  if (stateClient !== client) {
    connectIdRef.current++;
    setStateClient(client);
    setIsConnecting(false);
    setError(null);
  }
  // A completed SDK request may outlive this hook or its client. Its session
  // remains SDK-owned; only the current UI attempt may consume the result.
  useEffect(() => () => {
    if (pendingRef.current?.client === client) {
      connectIdRef.current++;
      abortPending(client);
    }
  }, [client, abortPending]);

  const connect = useCallback(
    (options?: ConnectOptions): Promise<Session | null> => {
      // Never start a second request for the same wallet: hand back the
      // attempt that is already running so the caller observes its outcome.
      // A different wallet ends that attempt and starts its own in this click.
      const walletId = options?.walletId === undefined ? undefined : String(options.walletId);
      const inFlight = pendingRef.current;
      if (inFlight?.client === client && inFlight.walletId === walletId) return inFlight.promise;
      const id = ++connectIdRef.current;
      // The attempt this click replaces: the client may refuse the new one until
      // that attempt has settled (see connectSuperseding).
      const superseded = inFlight?.client === client ? inFlight.request : undefined;
      abortPending();
      const controller = new AbortController();
      const connectOptions: ConnectOptions = { ...options };
      const externalSignal = connectOptions.signal;
      const abort = () => controller.abort();
      if (externalSignal?.aborted) controller.abort();
      else externalSignal?.addEventListener('abort', abort, { once: true });
      connectOptions.signal = controller.signal;

      // Invoke the client synchronously: no await may precede this call, or
      // browsers stop treating the wallet popup as part of the user's click.
      const request = connectSuperseding(client, connectOptions, superseded);

      const pending = {
        client,
        walletId,
        controller,
        dispose: () => externalSignal?.removeEventListener('abort', abort),
        request,
        promise: null as unknown as Promise<Session | null>,
      };
      pendingRef.current = pending;
      setIsConnecting(true);
      setError(null);

      pending.promise = (async () => {
        try {
          const session = await request;
          // Only update state if this is still the active connect call
          if (id === connectIdRef.current && !controller.signal.aborted) {
            return session;
          }
          return null;
        } catch (err) {
          if (id === connectIdRef.current) {
            const error = err instanceof Error ? err : new Error('Connection failed');
            setError(error);
          }
          return null;
        } finally {
          if (pendingRef.current === pending) {
            pending.dispose();
            pendingRef.current = null;
          }
          if (id === connectIdRef.current) {
            setIsConnecting(false);
          }
        }
      })();
      return pending.promise;
    },
    [client, abortPending]
  );

  /** Reset connecting state; identity also changes when the client is replaced. */
  const reset = useCallback(() => {
    connectIdRef.current++;
    abortPending();
    setIsConnecting(false);
    setError(null);
  }, [client, abortPending]);

  return { connect, isConnecting, error, reset };
}

/**
 * Hook to disconnect from a wallet
 */
export function useDisconnect() {
  const client = usePartyLayer();
  const { store } = usePartyLayerContext();
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const disconnect = useCallback(async (): Promise<void> => {
    setIsDisconnecting(true);
    setError(null);

    try {
      await disconnectSession(client, store);
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Disconnect failed');
      setError(error);
      throw error;
    } finally {
      setIsDisconnecting(false);
    }
  }, [client, store]);

  return { disconnect, isDisconnecting, error };
}

/**
 * Hook to sign a message
 */
export function useSignMessage() {
  const client = usePartyLayer();
  const [isSigning, setIsSigning] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const signMessage = useCallback(
    async (params: SignMessageParams): Promise<SignedMessage | null> => {
      setIsSigning(true);
      setError(null);

      try {
        return await client.signMessage(params);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Sign failed');
        setError(error);
        return null;
      } finally {
        setIsSigning(false);
      }
    },
    [client]
  );

  return { signMessage, isSigning, error };
}

/**
 * Hook to sign a transaction
 */
export function useSignTransaction() {
  const client = usePartyLayer();
  const [isSigning, setIsSigning] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const signTransaction = useCallback(
    async (params: SignTransactionParams): Promise<SignedTransaction | null> => {
      setIsSigning(true);
      setError(null);

      try {
        return await client.signTransaction(params);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Sign failed');
        setError(error);
        return null;
      } finally {
        setIsSigning(false);
      }
    },
    [client]
  );

  return { signTransaction, isSigning, error };
}

/**
 * Hook to submit a transaction.
 *
 * Returns `null` on any failure; read `outcome` to tell them apart: `unknown`
 * may still commit and must never be resent, `failed` or `rejected` did not
 * commit. A second call while one is running is refused without reaching the
 * wallet. After an `unknown` outcome `hasUnresolved` is true and every later
 * call is refused the same way (it returns `null` and sets an
 * `UNRESOLVED_TRANSACTION` error) until `acknowledgeUnknown()` is called, once
 * the app has checked on the ledger that the transaction did not commit.
 * Prefer `useTransactionFlow`, which also tracks and reconciles unknown
 * outcomes.
 */
export function useSubmitTransaction() {
  const client = usePartyLayer();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [outcome, setOutcome] = useState<SubmissionErrorOutcome | null>(null);
  const [hasUnresolved, setHasUnresolved] = useState(false);
  const inFlight = useRef(false);
  const unresolved = useRef(false);

  const submitTransaction = useCallback(
    async (params: SubmitTransactionParams): Promise<TxReceipt | null> => {
      if (inFlight.current) return null;
      if (unresolved.current) {
        setError(Object.assign(new Error(
          'An earlier transaction outcome is still unknown. Check it on the ledger, then call acknowledgeUnknown() before sending another.',
        ), { code: 'UNRESOLVED_TRANSACTION' }));
        return null;
      }
      inFlight.current = true;
      setIsSubmitting(true);
      setError(null);
      setOutcome(null);

      try {
        return await client.submitTransaction(params);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Submit failed');
        const result = submissionErrorOutcome(err);
        // It may still commit: nothing more goes out until the app checked it.
        if (result === 'unknown') { unresolved.current = true; setHasUnresolved(true); }
        setError(error);
        setOutcome(result);
        return null;
      } finally {
        inFlight.current = false;
        setIsSubmitting(false);
      }
    },
    [client]
  );

  /** Release the block after the app verified that the unknown transaction did not commit. */
  const acknowledgeUnknown = useCallback(() => {
    unresolved.current = false;
    setHasUnresolved(false);
    setError(null);
    setOutcome(null);
  }, []);

  return { submitTransaction, isSubmitting, error, outcome, hasUnresolved, acknowledgeUnknown };
}

/**
 * Hook to call the Ledger API through the connected wallet.
 *
 * A read is bound to the wallet session that was active when it started. If
 * the session changes (disconnect, expiry, or a switch to another wallet or
 * party) before the wallet answers, the result belongs to the previous
 * session: it is discarded and the call resolves to `null` without touching
 * `error`, so it can never paint the next wallet's UI.
 */
export function useLedgerApi() {
  const client = usePartyLayer();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // Bumped on every session transition the client reports.
  const sessionGenerationRef = useRef(0);
  const callIdRef = useRef(0);

  useEffect(() => {
    sessionGenerationRef.current++;
    const bump = () => { sessionGenerationRef.current++; };
    const unsubscribers = [
      client.on('session:connected', bump),
      client.on('session:disconnected', bump),
      client.on('session:expired', bump),
    ];
    return () => {
      sessionGenerationRef.current++;
      for (const unsubscribe of unsubscribers) unsubscribe();
    };
  }, [client]);

  const ledgerApi = useCallback(
    async (params: LedgerApiParams): Promise<LedgerApiResult | null> => {
      const generation = sessionGenerationRef.current;
      const callId = ++callIdRef.current;
      const current = () => generation === sessionGenerationRef.current;
      setIsLoading(true);
      setError(null);

      try {
        const result = await client.ledgerApi(params);
        return current() ? result : null;
      } catch (err) {
        if (current()) {
          const error = err instanceof Error ? err : new Error('Ledger API call failed');
          setError(error);
        }
        return null;
      } finally {
        if (callId === callIdRef.current) setIsLoading(false);
      }
    },
    [client]
  );

  return { ledgerApi, isLoading, error };
}
