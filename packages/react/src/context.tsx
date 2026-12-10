'use client';

/**
 * React context for PartyLayer.
 *
 * Surface kept minimal: the registry-derived wallet list, the active
 * session, and event subscriptions. Runtime CIP-0103 detection used to
 * live here (Prompts 7.2-7.5 evolved through several variants) but
 * proved fragile because every adapter has different transport
 * semantics and any divergence between the modal's expectation and the
 * adapter's answer surfaced as a misleading "Ready" indicator.
 *
 * Prompt 7.6 simplification: the modal renders the registry directly.
 * Each adapter's `connect()` flow handles install / QR / popup
 * fallbacks at click-time, that's where transport-specific knowledge
 * actually lives, and the right place for it.
 *
 * Detection helpers (`detectInstalled`, `matchesProviderDetection`,
 * `findMatchingWallet`, etc.) remain exported by `@partylayer/sdk`
 * and `@partylayer/registry-client` for advanced consumers and the
 * conformance suite: only the picker stops consuming them.
 */

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type {
  PartyLayerClient,
  Session,
  WalletInfo,
} from '@partylayer/sdk';
import { createSessionStore, createMemoryStorage, type SessionStore, type SessionStoreOptions } from '@partylayer/session';
import { TransactionHistoryProvider } from './transaction-history';
import type { TransactionJournal } from './transaction-journal';

interface PartyLayerContextValue {
  client: PartyLayerClient | null;
  session: Session | null;
  wallets: WalletInfo[];
  isLoading: boolean;
  error: Error | null;
  /**
   * Shared framework-agnostic session store (Step 6b). Backed by the client's
   * CIP-0103 provider and a localStorage adapter. Read by `useAccount` /
   * `useAccountEffect`. Additive: existing consumers can ignore it; the
   * legacy `session` field above is unchanged.
   */
  store: SessionStore | null;
}

const PartyLayerContext =
  createContext<PartyLayerContextValue | null>(null);

export function usePartyLayerContext(): PartyLayerContextValue {
  const context = useContext(PartyLayerContext);
  if (!context) {
    throw new Error(
      'usePartyLayer must be used within PartyLayerProvider'
    );
  }
  return context;
}

interface PartyLayerProviderProps {
  client: PartyLayerClient;
  children: React.ReactNode;
  /** Network identifier (kept for backward compat; no longer used for native synthesis). */
  network?: string;
  /**
   * session-store options merged into the shared store
   * (`reconnect`, `expiry`, `broadcast`, `persistSnapshot`, `onInvalidate`,
   * `storage`). Omitted ⇒ today's default (memory-only snapshot, no
   * reconnect/broadcast). A provided `storage` overrides the default.
   */
  sessionOptions?: Partial<SessionStoreOptions>;
  /** Opt-in persistence of pending transaction metadata only. Default: memory only. */
  transactionJournal?: TransactionJournal;
}

export function PartyLayerProvider({
  client,
  children,
  sessionOptions,
  transactionJournal,
}: PartyLayerProviderProps) {
  const [stateClient, setStateClient] = useState(client);
  const [session, setSession] = useState<Session | null>(null);
  const [wallets, setWallets] = useState<WalletInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  // Discard the previous client's snapshot before children render with a new client.
  if (stateClient !== client) {
    setStateClient(client);
    setSession(null);
    setWallets([]);
    setIsLoading(true);
    setError(null);
  }

  // ── Shared session store (6b) ──────────────────────────────────────────────
  // One store per client, created at render so the hooks can read it on first
  // paint. Recreated if the `client` prop changes. The mount effect below runs
  // init()/destroy(); on a StrictMode remount the ref is nulled by cleanup so
  // the render-phase guard rebuilds a fresh, re-subscribed store.
  // Re-create the store if the client OR the session options change.
  const sessionOptionsRef = useRef(sessionOptions);
  const storeRef = useRef<{ client: PartyLayerClient; store: SessionStore } | null>(null);
  if (
    storeRef.current === null ||
    storeRef.current.client !== client ||
    sessionOptionsRef.current !== sessionOptions
  ) {
    storeRef.current?.store.destroy();
    sessionOptionsRef.current = sessionOptions;
    storeRef.current = {
      client,
      // This store is a live UI projection of the SDK's provider, with no
      // independent persisted native identity. Explicit storage overrides remain
      // view caches: restoration still reads the live provider.
      store: createSessionStore(client.asProvider(), {
        storage: createMemoryStorage(),
        persistSnapshot: false,
        ...sessionOptions,
        deferInitialization: true,
      }),
    };
  }
  const store = storeRef.current.store;
  const mountedStoreRef = useRef<SessionStore | null>(null);

  useEffect(() => {
    // Sweep the old UI-store marker; the framework now projects SDK state in
    // memory and never uses this marker to establish a native connection.
    if (!sessionOptionsRef.current?.storage && typeof window !== 'undefined') {
      try {
        window.localStorage?.removeItem('partylayer.session.connected');
      } catch {
        /* ignore */
      }
    }
    mountedStoreRef.current = store;
    void store.init();
    return () => {
      mountedStoreRef.current = null;
      queueMicrotask(() => {
        if (mountedStoreRef.current === store) return;
        store.destroy();
        if (storeRef.current?.store === store) storeRef.current = null;
      });
    };
  }, [store]);

  useEffect(() => {
    let mounted = true;
    let sessionRevision = 0;
    let walletsRevision = 0;

    async function load() {
      const walletRevision = ++walletsRevision;
      try {
        const revision = sessionRevision;
        // Registry list + active session in parallel. listWallets() is
        // resilient: if the registry is unreachable, the SDK falls back
        // to generating WalletInfo entries from the adapters that are
        // already registered (so the picker still has something to show).
        const [sessionData, registryWallets] = await Promise.all([
          client.getActiveSession(),
          client.listWallets(),
        ]);

        if (!mounted) return;

        if (revision === sessionRevision) setSession(sessionData);
        if (walletRevision === walletsRevision) setWallets(registryWallets);
        setIsLoading(false);
      } catch (err) {
        if (mounted && walletRevision === walletsRevision) {
          setError(err instanceof Error ? err : new Error('Unknown error'));
          setWallets([]);
          setIsLoading(false);
        }
      }
    }

    load();

    // Subscribe to events
    const unsubscribeConnect = client.on('session:connected', (event) => {
      if (!mounted) return;
      if (event.type === 'session:connected') {
        ++sessionRevision;
        setSession(event.session);
      }
    });

    const unsubscribeDisconnect = client.on('session:disconnected', () => {
      if (!mounted) return;
      ++sessionRevision;
      setSession(null);
    });

    const unsubscribeExpired = client.on('session:expired', () => {
      if (!mounted) return;
      ++sessionRevision;
      setSession(null);
    });

    const unsubscribeError = client.on('error', (event) => {
      if (!mounted) return;
      if (event.type === 'error') {
        setError(event.error);
      }
    });

    // Reactive wallet list: when a wallet announces late (e.g. Send injecting
    // after the picker already loaded), the SDK emits 'wallets:changed', re-list
    // so the new wallet appears WITHOUT a manual refresh (mirrors EIP-6963/mipd:
    // store emits, UI re-reads). listWallets() does the authoritative gating/
    // filtering, so we re-call it rather than trusting an event payload.
    const unsubscribeWalletsChanged = client.on('wallets:changed', () => {
      if (!mounted) return;
      const revision = ++walletsRevision;
      client
        .listWallets()
        .then((next) => {
          if (mounted && revision === walletsRevision) {
            setWallets(next);
            setIsLoading(false);
          }
        })
        .catch(() => {
          /* transient discovery failure, keep the current list */
        });
    });

    return () => {
      mounted = false;
      unsubscribeConnect();
      unsubscribeDisconnect();
      unsubscribeExpired();
      unsubscribeError();
      unsubscribeWalletsChanged();
    };
  }, [client]);

  return (
    <PartyLayerContext.Provider
      value={{
        client,
        session,
        wallets,
        isLoading,
        error,
        store,
      }}
    >
      <TransactionHistoryProvider client={client} session={session} journal={transactionJournal}>{children}</TransactionHistoryProvider>
    </PartyLayerContext.Provider>
  );
}
