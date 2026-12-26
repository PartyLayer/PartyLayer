'use client';

/**
 * PartyLayerKit: zero-config wrapper for PartyLayer dApp integration.
 *
 * Usage:
 *   <PartyLayerKit network="devnet" appName="My dApp">
 *     <ConnectButton />
 *     <App />
 *   </PartyLayerKit>
 */

import { useMemo, useEffect, useRef, createContext, useContext } from 'react';
import { createPartyLayer } from '@partylayer/sdk';
import type { PartyLayerClient, WalletAdapter, AdapterClass, OfficialProviderAdapter, OfficialAdapterFactory, PartyLayerConfig, NetworkId } from '@partylayer/sdk';
import type { SessionStoreOptions } from '@partylayer/session';
import { PartyLayerProvider } from './context';
import type { TransactionJournal } from './transaction-journal';
import { writeLastWallet } from './last-wallet';
import { ThemeProvider } from './theme';
import { adapterListKey, optionsKey, withLatestCallbacks } from './stable-options';
import { PartyLayerLocaleProvider, type PartyLayerDirection } from './localization';
import { getWalletConnectOptionSetup } from '@partylayer/core';
import { isDevelopmentBuild, type ConnectLayout, type WalletConnectSetupStatus } from './connect-layout';
import { PartyLayerAuthenticationProvider, type PartyLayerAuthenticationAdapter } from './authentication';
import type { ThemeInput } from './theme';

// ─── Wallet Icons Context ─────────────────────────────────────────────────────

/** Map of walletId → icon URL for custom wallet logos */
export type WalletIconMap = Record<string, string>;

const WalletIconsContext = createContext<WalletIconMap>({});

/** Access wallet icon overrides from PartyLayerKit */
export function useWalletIcons(): WalletIconMap {
  return useContext(WalletIconsContext);
}

// ─── Wallet Order Context ─────────────────────────────────────────────────────

const WalletOrderContext = createContext<readonly string[] | undefined>(undefined);

/** Access the wallet display-order override from PartyLayerKit */
export function useWalletOrder(): readonly string[] | undefined {
  return useContext(WalletOrderContext);
}

// ─── Attribution Context ──────────────────────────────────────────────────────

/** Footer attribution config threaded from PartyLayerKit to the modal. */
export interface AttributionConfig {
  showAttribution?: boolean;
  disclaimer?: React.ReactNode;
  rememberLastWallet?: boolean;
  /** The connect UI layout (see `ConnectLayout`). */
  layout?: ConnectLayout;
  /** The app's name and icon for the connect modal's brand header. */
  appName?: string;
  appIcon?: string;
  /** Development builds only: the WalletConnect setup check, for the setup-needed row. */
  walletConnectSetup?: WalletConnectSetupStatus | null;
}

const AttributionContext = createContext<AttributionConfig | undefined>(undefined);

/** Access the footer attribution config from PartyLayerKit. */
export function useAttribution(): AttributionConfig | undefined {
  return useContext(AttributionContext);
}

/**
 * Resolve icon URL for a wallet. Priority:
 * 1. walletIcons map (exact match or fuzzy)
 * 2. wallet.icons.sm from registry
 * 3. null (caller renders fallback)
 */
export function resolveWalletIcon(
  walletId: string,
  walletIcons: WalletIconMap,
  registryIconUrl?: string,
): string | null {
  const id = walletId.replace(/^cip0103:/, '');
  // Exact match
  if (walletIcons[id]) return walletIcons[id];
  if (walletIcons[walletId]) return walletIcons[walletId];
  // Fuzzy match
  for (const [key, url] of Object.entries(walletIcons)) {
    if (id.toLowerCase().includes(key.toLowerCase())) return url;
  }
  // Registry fallback
  if (registryIconUrl) return registryIconUrl;
  return null;
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface PartyLayerKitProps {
  /** Canton network to connect to */
  network: 'devnet' | 'testnet' | 'mainnet';
  /** Application name shown to wallets during connection */
  appName: string;
  children: React.ReactNode;
  /**
   * Defaults to English. Pass a language tag (`'tr'`, `'de-DE'`) to choose one,
   * or `'auto'` to use the first supported browser language, falling back to English.
   */
  locale?: string;
  /** UI layout direction override. Arabic defaults to rtl; other languages use ltr. */
  direction?: PartyLayerDirection;
  /** Optional application-backend authentication; wallet connection alone is not sign-in. */
  authentication?: PartyLayerAuthenticationAdapter;

  /** Registry URL override (default: https://registry.partylayer.xyz) */
  registryUrl?: string;
  /** Optional trust roots for a signed registry. No production trust key is implied. */
  registryPublicKeys?: PartyLayerConfig['registryPublicKeys'];
  /** Optional pending-only journal. Supply a stable options object. Default: memory only. */
  transactionJournal?: TransactionJournal;
  /** Registry channel (default: 'stable') */
  channel?: 'stable' | 'beta';
  /**
   * Replace the default wallet catalog. Omit to enable all supported wallets.
   * The client is rebuilt when the list's wallet ids change; a new instance of
   * an adapter whose wallet id is already listed is not picked up.
   */
  adapters?: (
    | WalletAdapter
    | AdapterClass
    | OfficialProviderAdapter
    | OfficialAdapterFactory
  )[];
  /**
   * Extend the default catalog without replacing it. Keyed like `adapters`: the
   * client is rebuilt when the list's wallet ids change, or when a remote
   * wallet's `configKey` (URL and networks) changes under the same wallet id.
   */
  additionalAdapters?: PartyLayerConfig['additionalAdapters'];
  /** WalletConnect: `walletConnect({ projectId })` from `@partylayer/adapter-walletconnect`, installed separately. */
  walletConnect?: PartyLayerConfig['walletConnect'];
  /** Bron OAuth/API configuration; omitted means Bron is hidden. */
  bron?: PartyLayerConfig['bron'];
  /** Optional public Supanova project ID for the dApp identity shown during approval. */
  supanova?: PartyLayerConfig['supanova'];
  /**
   * Theme: a preset ('light' | 'dark' | 'auto'), a custom `PartyLayerTheme` object,
   * a callable theme result (`darkTheme({ accentColor, borderRadius, ... })`), or a
   * dynamic `{ lightMode, darkMode }` that follows the OS preference. Default: 'light'.
   */
  theme?: ThemeInput;
  /** Custom wallet icon URLs by walletId */
  walletIcons?: WalletIconMap;
  /**
   * Wallet ids in display order for the connect modal; wallets not listed fall
   * to the end. Sorts within the CIP-0103 Native / Available sections.
   */
  walletOrder?: readonly string[];
  /**
   * session-store options forwarded to `PartyLayerProvider`
   * (`reconnect`, `expiry`, `broadcast`, `persistSnapshot`, `storage`,
   * `onInvalidate`). Lets the app opt into encrypted persistence, auto-reconnect,
   * and multi-tab sync. Omitted ⇒ today's defaults. A provided `storage` holds
   * the session snapshot (party, network, timestamps) unless
   * `persistSnapshot: false`, so a server can read it (cookie SSR).
   */
  sessionOptions?: Partial<SessionStoreOptions>;
  /**
   * Show the muted "Powered by PartyLayer" line in the connect modal footer.
   * Default: false. Set true to show the attribution.
   */
  showAttribution?: boolean;
  /**
   * Optional legal disclaimer (Terms / Privacy) shown as a small muted line in
   * the connect modal footer. Accepts any node, so you can include links.
   */
  disclaimer?: React.ReactNode;
  /**
   * List the wallet of the last successful connection first in the connect
   * modal, marked "Last used". Stores only the wallet id and network in
   * localStorage (`partylayer:last-wallet:v1`). Default: true.
   */
  rememberLastWallet?: boolean;
  /**
   * Layout of the connect modal and account panel: `'compact'` (default), one
   * column with large wallet cards, or `'wide'`, the wallet list beside a
   * contextual pane on desktop. Both are a bottom sheet on phones.
   */
  layout?: ConnectLayout;
  /** URL of the app's icon, shown in the connect modal's header beside `appName`. */
  appIcon?: string;
}

// ─── Component ───────────────────────────────────────────────────────────────

export function PartyLayerKit({
  network,
  appName,
  children,
  registryUrl,
  registryPublicKeys,
  transactionJournal,
  channel,
  adapters,
  additionalAdapters,
  walletConnect,
  bron,
  supanova,
  theme = 'light',
  locale,
  direction,
  authentication,
  walletIcons = {},
  walletOrder,
  sessionOptions,
  showAttribution,
  disclaimer,
  rememberLastWallet,
  layout,
  appIcon,
}: PartyLayerKitProps) {
  // Configuration props are often written inline (`walletConnect={walletConnect({ projectId })}`),
  // so they are new objects on every parent render. The client is keyed on what
  // they contain, never on their identity: rebuilding it would destroy the live
  // client, abort an open wallet approval and drop the session. Adapter lists are
  // keyed on their wallet ids, so a list that gains or loses a wallet rebuilds.
  const latest = useRef({ adapters, additionalAdapters, walletConnect, bron, registryPublicKeys });
  latest.current = { adapters, additionalAdapters, walletConnect, bron, registryPublicKeys };
  const supanovaProjectId = supanova?.projectId;
  const adaptersKey = adapterListKey(adapters);
  const additionalAdaptersKey = adapterListKey(additionalAdapters);
  const walletConnectKey = optionsKey(walletConnect);
  const bronKey = optionsKey(bron);
  const registryPublicKeysKey = optionsKey(registryPublicKeys);

  const client = useMemo((): PartyLayerClient => {
    const current = latest.current;
    return createPartyLayer({
      deferInitialization: true,
      network: network as NetworkId,
      app: {
        name: appName,
        origin: typeof window !== 'undefined' ? window.location.origin : undefined,
      },
      registryUrl,
      registryPublicKeys: current.registryPublicKeys,
      channel,
      adapters: current.adapters,
      additionalAdapters: current.additionalAdapters,
      // Callbacks (WalletConnect `onUri`, ...) reach the latest prop's handler.
      walletConnect: withLatestCallbacks(current.walletConnect, () => latest.current.walletConnect),
      bron: withLatestCallbacks(current.bron, () => latest.current.bron),
      supanova: supanovaProjectId === undefined ? undefined : { projectId: supanovaProjectId },
    });
  }, [network, appName, registryUrl, registryPublicKeysKey, channel, adaptersKey, additionalAdaptersKey, walletConnectKey, bronKey, supanovaProjectId]);

  // StrictMode replays effects with the same client in development. Defer
  // disposal by one microtask so that replay does not destroy the live client
  // while its official wallet SDKs are still loading. A replaced client and a
  // real unmount still dispose normally.
  const mountedClientRef = useRef<PartyLayerClient | null>(null);
  useEffect(() => {
    mountedClientRef.current = client;
    client.initialize();
    return () => {
      mountedClientRef.current = null;
      queueMicrotask(() => {
        if (mountedClientRef.current !== client) client.destroy();
      });
    };
  }, [client]);

  // "Last used" is the last successful connection, whatever started it: the
  // modal, `useConnect()` or the client itself.
  useEffect(() => {
    if (rememberLastWallet === false) return;
    return client.on('session:connected', (event) => {
      if (event.reason !== 'connect' || event.session.networkMismatch) return;
      writeLastWallet(String(event.session.walletId), String(event.session.network ?? network));
    });
  }, [client, rememberLastWallet, network]);

  const themeValue = typeof theme === 'string' ? theme : theme;
  // Development builds only, and only for the default catalog (with `adapters`
  // the app chose its wallets): tell the developer WalletConnect is off and why.
  const walletConnectSetup = useMemo(() => {
    if (!isDevelopmentBuild() || adapters) return null;
    const setup = getWalletConnectOptionSetup(latest.current.walletConnect);
    return setup.status === 'needs-setup' ? setup : null;
  }, [adaptersKey, walletConnectKey]); // keyed on content, like the client
  const attribution = useMemo<AttributionConfig>(
    () => ({ showAttribution, disclaimer, rememberLastWallet, layout, appName, appIcon, walletConnectSetup }),
    [showAttribution, disclaimer, rememberLastWallet, layout, appName, appIcon, walletConnectSetup]);

  return (
    <PartyLayerLocaleProvider locale={locale} direction={direction}>
    <WalletIconsContext.Provider value={walletIcons}>
      <WalletOrderContext.Provider value={walletOrder}>
        <AttributionContext.Provider value={attribution}>
          <ThemeProvider theme={themeValue}>
            <PartyLayerProvider client={client} network={network} sessionOptions={sessionOptions} transactionJournal={transactionJournal}>
              {authentication ? <PartyLayerAuthenticationProvider adapter={authentication}>{children}</PartyLayerAuthenticationProvider> : children}
            </PartyLayerProvider>
          </ThemeProvider>
        </AttributionContext.Provider>
      </WalletOrderContext.Provider>
    </WalletIconsContext.Provider>
    </PartyLayerLocaleProvider>
  );
}
