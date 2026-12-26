/** Reviewed official SDKs and hosted profiles. Registry metadata never becomes executable imports. */
import type { NetworkId, WalletAdapter } from '@partylayer/core';
import type { DefaultWalletFactory } from './client-base';
import type { PartyLayerConfig } from './config';
import { getWalletConnectOptionSetup, toCAIP2Network } from '@partylayer/core';
import { markOwnWindowRules } from './hosted-window';
import { warnWalletConnectSetupOnce } from './walletconnect-dev-warning';

// The browser client registers no wallet adapter when it is created. Every
// default wallet comes from the registry: announce wallets (Console, Send,
// Nightly) through the generic CIP-0103 announce path, and the wallets below
// through a loader, on demand, only where the registry lists them for the
// client's network. The deprecated LoopAdapter and NightlyAdapter are still
// exported for an app that passes them in `adapters` or `additionalAdapters`;
// an adapter the app registers under an id shadows that id's loader.

/**
 * Ledger reads are switched on here, by the SDK that implements them, not by a
 * registry flag. Published SDKs up to 0.22.x honour `capabilities.ledgerApi`
 * from the registry but strip `query` from the call, so a registry flag would
 * turn on a broken proxy for them the moment the CDN deploys. An explicit
 * registry value still wins (it can switch reads off).
 */
const LEDGER_READS = { ledgerApi: true } as const;

// Keep these imports dynamic: official SDKs may be ESM-only or browser-only.
// Loading completes during discovery, before the user's popup-opening click.
const loaders: Record<string, (network: NetworkId, config: PartyLayerConfig) => Promise<DefaultWalletFactory>> = {
  walley: async () => {
    const { walleyHostedAdapterFactory } = await import('#partylayer-hosted-walley');
    // The shipped provider supports ledger reads even if a saved registry
    // entry predates the capability. An explicit registry value still wins.
    return { ...walleyHostedAdapterFactory, defaultCapabilities: { ledgerApi: true } };
  },
  cauri: async () => {
    const { cauriHostedAdapterFactory } = await import('#partylayer-hosted-cauri');
    return { ...cauriHostedAdapterFactory, defaultCapabilities: LEDGER_READS };
  },
  oneswap: async (network) => {
    const { createOneSwapHostedAdapter } = await import('#partylayer-hosted-wallet-profiles');
    // The hosted popup channel applies its own window rules.
    return markOwnWindowRules({
      providerId: 'oneswap',
      create: (host) => createOneSwapHostedAdapter({
        walletUrl: host,
        walletId: 'oneswap',
        networkId: toCAIP2Network(network).networkId,
      }),
    });
  },
  vala: async () => {
    const { valaHostedAdapterFactory } = await import('#partylayer-hosted-vala');
    return { ...valaHostedAdapterFactory, defaultCapabilities: LEDGER_READS };
  },
  // Loop's own CIP-0103 provider. Shadowed when the app registers the
  // deprecated LoopAdapter itself; the two paths never both initialize Loop
  // on one page (see hosted-loop.ts).
  loop: async (network, config) => {
    const { createLoopHostedFactory, LOOP_WALLET_HOSTS } = await import('#partylayer-hosted-loop');
    // Loop's provider emits txChanged; an explicit registry value still wins.
    // The vendor's own hosts serve a registry entry that predates this path
    // (no networkHosts); a registry host map replaces them whole.
    return {
      ...createLoopHostedFactory(network, config.app.name),
      defaultCapabilities: { ...LEDGER_READS, events: true },
      defaultNetworkHosts: LOOP_WALLET_HOSTS,
    };
  },
  // Not listed by any registry channel yet, so the default client never loads
  // it. The vendor SDK itself loads only on the first connect or restore.
  'console-mobile': async (network, config) => {
    const { createConsoleMobileFactory } = await import('#partylayer-hosted-console-mobile');
    // Console's relay pushes txChanged; an explicit registry value still wins.
    return {
      ...createConsoleMobileFactory(network, config.app.name, config.app.origin),
      defaultCapabilities: { ...LEDGER_READS, events: true },
    };
  },
  supanova: async (network, config) => {
    const { createSupanovaHostedAdapter } = await import('#partylayer-hosted-supanova');
    return { ...createSupanovaHostedAdapter(network, config.supanova?.projectId), defaultCapabilities: LEDGER_READS };
  },
};

export async function loadDefaultWallet(
  id: string,
  config: PartyLayerConfig,
  origin: string,
): Promise<DefaultWalletFactory | WalletAdapter | undefined> {
  if (id === 'walletconnect') {
    // The catalog offers WalletConnect on this network. It needs the app's own
    // project id (PartyLayer never substitutes a shared one) and the separate
    // WalletConnect package, whose factory the option carries. Without either the
    // row stays hidden and a development build says how to enable it.
    const setup = getWalletConnectOptionSetup(config.walletConnect);
    if (setup.status !== 'ready' || !config.walletConnect) {
      warnWalletConnectSetupOnce(setup);
      return undefined;
    }
    const { createAdapter, ...options } = config.walletConnect;
    return createAdapter({
      ...options,
      projectId: setup.projectId,
      metadata: options.metadata ?? {
        name: config.app.name, description: config.app.name,
        url: origin === 'unknown' ? '' : origin, icons: [],
      },
    });
  }
  if (id === 'cantor8') {
    // Listed, restored or connected only through the registry entry, which
    // gates it to the networks the wallet supports.
    const { Cantor8Adapter } = await import('@partylayer/adapter-cantor8');
    return new Cantor8Adapter();
  }
  if (id === 'bron' && config.bron) {
    const { BronAdapter } = await import('@partylayer/adapter-bron');
    return new BronAdapter(config.bron);
  }
  return Object.prototype.hasOwnProperty.call(loaders, id) ? loaders[id](config.network, config) : undefined;
}
