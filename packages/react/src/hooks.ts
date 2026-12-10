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
import { usePartyLayerContext } from './context';
import { disconnectSession } from './disconnect-session';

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
  const { wallets, isLoading, error } = usePartyLayerContext();
  return { wallets, isLoading, error };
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
 * Hook to connect to a wallet
 */
export function useConnect() {
  const client = usePartyLayer();
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const connectIdRef = useRef(0);
  const pendingRef = useRef<{
    client: typeof client;
    controller: AbortController;
    dispose: () => void;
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
    async (options?: ConnectOptions): Promise<Session | null> => {
      if (pendingRef.current?.client === client) return null;
      const id = ++connectIdRef.current;
      abortPending();
      const controller = new AbortController();
      const connectOptions: ConnectOptions = { ...options };
      const externalSignal = connectOptions.signal;
      const abort = () => controller.abort();
      if (externalSignal?.aborted) controller.abort();
      else externalSignal?.addEventListener('abort', abort, { once: true });
      const pending = {
        client,
        controller,
        dispose: () => externalSignal?.removeEventListener('abort', abort),
      };
      pendingRef.current = pending;
      connectOptions.signal = controller.signal;
      setIsConnecting(true);
      setError(null);

      try {
        const session = await client.connect(connectOptions);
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
 * Hook to submit a transaction
 */
export function useSubmitTransaction() {
  const client = usePartyLayer();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const submitTransaction = useCallback(
    async (params: SubmitTransactionParams): Promise<TxReceipt | null> => {
      setIsSubmitting(true);
      setError(null);

      try {
        return await client.submitTransaction(params);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Submit failed');
        setError(error);
        return null;
      } finally {
        setIsSubmitting(false);
      }
    },
    [client]
  );

  return { submitTransaction, isSubmitting, error };
}

/**
 * Hook to call the Ledger API through the connected wallet
 */
export function useLedgerApi() {
  const client = usePartyLayer();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const ledgerApi = useCallback(
    async (params: LedgerApiParams): Promise<LedgerApiResult | null> => {
      setIsLoading(true);
      setError(null);

      try {
        return await client.ledgerApi(params);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Ledger API call failed');
        setError(error);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [client]
  );

  return { ledgerApi, isLoading, error };
}
