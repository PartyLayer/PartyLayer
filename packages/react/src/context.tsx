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
import { optionsKey, withLatestCallbacks } from './stable-options';
import type { TransactionJournal } from './transaction-journal';

interface PartyLayerContextValue {
  client: PartyLayerClient | null;
  session: Session | null;
  wallets: WalletInfo[];
  /** True until the first wallet list has loaded (or failed). */
  isLoading: boolean;
  /** The last wallet-list failure; cleared when a list loads. Never an operation error. */
  error: Error | null;
  /** True while the saved session is being restored (the first session read). */
  isRestoring: boolean;
  /** Load the wallet list again, for example after a registry failure. */
  refreshWallets: () => Promise<void>;
  /**
   * Shared framework-agnostic session store (Step 6b). Backed by the client's
   * CIP-0103 provider and a localStorage adapter. Read by `useAccount` /
   * `useAccountEffect`. Additive: existing consumers can ignore it; the
   * legacy `session` field above is unchanged.
   */
  store: SessionStore | null;
  /** The network given to the provider, when one was (used by the picker's last-used wallet). */
  network?: string;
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
  /** Network identifier. The picker uses it to show the last-used wallet only on the network it was used on. */
  network?: string;
  /**
   * session-store options merged into the shared store
   * (`reconnect`, `expiry`, `broadcast`, `persistSnapshot`, `onInvalidate`,
   * `storage`). Omitted ⇒ today's default (memory-only snapshot, no
   * reconnect/broadcast). A provided `storage` overrides the default and holds
   * the session snapshot (party, network, timestamps) unless
   * `persistSnapshot: false`, so a server can read it (cookie SSR).
   */
  sessionOptions?: Partial<SessionStoreOptions>;
  /** Opt-in persistence of pending transaction metadata only. Default: memory only. */
  transactionJournal?: TransactionJournal;
}

export function PartyLayerProvider({
  client,
  children,
  network,
  sessionOptions,
  transactionJournal,
}: PartyLayerProviderProps) {
  const [stateClient, setStateClient] = useState(client);
  const [session, setSession] = useState<Session | null>(null);
  const [wallets, setWallets] = useState<WalletInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRestoring, setIsRestoring] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const [refreshWallets] = useState(() => () => refreshRef.current());

  // Discard the previous client's snapshot before children render with a new client.
  if (stateClient !== client) {
    setStateClient(client);
    setSession(null);
    setWallets([]);
    setIsLoading(true);
    setIsRestoring(true);
    setError(null);
  }

  // ── Shared session store (6b) ──────────────────────────────────────────────
  // One store per client, created at render so the hooks can read it on first
  // paint. Recreated if the `client` prop changes. The mount effect below runs
  // init()/destroy(); on a StrictMode remount the ref is nulled by cleanup so
  // the render-phase guard rebuilds a fresh, re-subscribed store.
  // Re-create the store if the client OR the session options' CONTENT change.
  // Options are often written inline (`sessionOptions={{ storage }}`), so they
  // are compared by value (callbacks by presence, a storage adapter by
  // identity), never by object identity: rebuilding the store on every parent
  // render flickered `useAccount` and fired `onConnect` again. Callbacks such as
  // `onInvalidate` always reach the latest prop. A replaced store is destroyed by
  // the mount effect's cleanup, never during render.
  const sessionOptionsRef = useRef(sessionOptions);
  sessionOptionsRef.current = sessionOptions;
  const sessionOptionsKey = optionsKey(sessionOptions);
  const storeRef = useRef<{ client: PartyLayerClient; key: string; store: SessionStore } | null>(null);
  if (
    storeRef.current === null ||
    storeRef.current.client !== client ||
    storeRef.current.key !== sessionOptionsKey
  ) {
    storeRef.current = {
      client,
      key: sessionOptionsKey,
      // This store is a live UI projection of the SDK's provider, with no
      // independent persisted native identity. Explicit storage overrides remain
      // view caches: restoration still reads the live provider. A provided
      // storage holds the session snapshot (party, network, timestamps) by
      // default, so a server can read it as a display hint (cookie SSR);
      // `persistSnapshot: false` keeps only the legacy '1' marker.
      store: createSessionStore(client.asProvider(), {
        storage: createMemoryStorage(),
        persistSnapshot: sessionOptions?.storage !== undefined,
        ...withLatestCallbacks(sessionOptions, () => sessionOptionsRef.current),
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
    // Wallet-list requests are numbered when they START; a result is applied
    // only if it is newer than the last one APPLIED. A refresh that fails must
    // not cause an older successful list to be thrown away.
    let walletsRequested = 0;
    let walletsApplied = 0;
    const applyWallets = (revision: number, next: WalletInfo[]) => {
      if (!mounted || revision <= walletsApplied) return false;
      walletsApplied = revision;
      setWallets(next);
      setIsLoading(false);
      // A list that loaded supersedes an earlier failure.
      setError(null);
      return true;
    };
    // Every list request: a success is applied if it is the newest so far; a
    // failure is reported unless a newer list has already been applied.
    const requestWallets = (): Promise<void> => {
      const revision = ++walletsRequested;
      return client.listWallets().then(
        (next) => { applyWallets(revision, next); },
        (failure: unknown) => {
          if (!mounted) return;
          setIsLoading(false);
          // A newer list already on screen makes this failure stale.
          if (revision <= walletsApplied) return;
          setError(failure instanceof Error ? failure : new Error('Unknown error'));
        },
      );
    };
    refreshRef.current = requestWallets;

    function load() {
      const revision = sessionRevision;
      // The wallet list and the saved session load independently: a slow
      // restore (a hosted wallet re-probe) must not hold the picker on
      // "Loading wallets..." over a list that has already arrived.
      void requestWallets();
      client.getActiveSession().then(
        (active) => {
          if (mounted && revision === sessionRevision) setSession(active);
        },
        () => { /* no restorable session; the session events still apply */ },
      ).finally(() => {
        if (mounted) setIsRestoring(false);
      });
    }

    load();

    // Subscribe to events
    const unsubscribeConnect = client.on('session:connected', (event) => {
      if (!mounted) return;
      if (event.type === 'session:connected') {
        ++sessionRevision;
        setSession(event.session);
        setIsRestoring(false);
      }
    });

    const unsubscribeDisconnect = client.on('session:disconnected', () => {
      if (!mounted) return;
      ++sessionRevision;
      setSession(null);
      setIsRestoring(false);
    });

    const unsubscribeExpired = client.on('session:expired', () => {
      if (!mounted) return;
      ++sessionRevision;
      setSession(null);
      setIsRestoring(false);
    });

    // Reapply the SDK's wallet eligibility rules when discovery or the catalog changes.
    const refreshWallets = () => {
      if (!mounted) return;
      const revision = ++walletsRequested;
      client
        .listWallets()
        .then((next) => {
          applyWallets(revision, next);
        })
        .catch(() => {
          /* transient discovery failure, keep the current list */
        });
    };
    const unsubscribeWalletsChanged = client.on('wallets:changed', refreshWallets);
    const unsubscribeRegistryUpdated = client.on('registry:updated', refreshWallets);

    return () => {
      mounted = false;
      unsubscribeConnect();
      unsubscribeDisconnect();
      unsubscribeExpired();
      unsubscribeWalletsChanged();
      unsubscribeRegistryUpdated();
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
        isRestoring,
        refreshWallets,
        store,
        network,
      }}
    >
      <TransactionHistoryProvider client={client} session={session} journal={transactionJournal}>{children}</TransactionHistoryProvider>
    </PartyLayerContext.Provider>
  );
}
