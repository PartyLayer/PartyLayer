import registry from '../../../../registry/v1/beta/registry.json';
import { registryIconUrl } from './registry-icon';
import { sortByCanonicalOrder } from './wallet-order';

/** Derived from the same manifest the demo serves; no hand-maintained logo list. */
export const DEMO_WALLET_ICONS = Object.fromEntries(
  registry.wallets.map(wallet => [wallet.id, registryIconUrl(wallet.icon)]),
);

/** One wallet of the bundled manifest, as the landing page lists it. */
export interface DemoRegistryWallet {
  id: string;
  name: string;
  icon: string;
  beta: boolean;
  description: string;
  supportedNetworks: readonly string[];
  native: boolean;
  adapter?: { transport?: string };
  installation?: { windowProperty?: string; deeplink?: string; oauth?: boolean; scriptTag?: string; extensionId?: string; remote?: boolean };
  /** The registry's capability flags that are on (signMessage, ledgerApi, ...). */
  capabilities: readonly string[];
}

type ManifestWallet = (typeof registry.wallets)[number] & {
  beta?: boolean;
  description?: string;
  supportedNetworks?: string[];
  cip0103?: { native?: boolean };
  adapter?: { transport?: string };
  installation?: DemoRegistryWallet['installation'];
  capabilities?: Record<string, boolean>;
};

/**
 * Every wallet in the bundled manifest, in the canonical display order, for
 * lists that must paint on the server (the landing page's registry band,
 * architecture panel and wallet table).
 */
export const DEMO_REGISTRY_WALLETS: readonly DemoRegistryWallet[] = sortByCanonicalOrder(
  (registry.wallets as ManifestWallet[]).map(wallet => ({
    id: wallet.id,
    name: wallet.name,
    icon: registryIconUrl(wallet.icon),
    beta: wallet.beta === true,
    description: wallet.description ?? '',
    supportedNetworks: wallet.supportedNetworks ?? [],
    native: wallet.cip0103?.native === true,
    adapter: wallet.adapter,
    installation: wallet.installation,
    capabilities: Object.entries(wallet.capabilities ?? {}).filter(([, on]) => on === true).map(([key]) => key),
  })),
  wallet => wallet.id,
);

/**
 * What the Registry-Backed card shows of the published stable registry: its
 * header and first entry. The page's server component reads the manifest and
 * passes only this down, so the stable file never ships to the browser.
 */
export interface RegistryCardSummary {
  readonly path: string;
  readonly schemaVersion: string;
  readonly channel: string;
  readonly sequence: number;
  readonly publishedAt: string;
  readonly wallets: number;
  readonly entry: {
    readonly id: string;
    readonly name: string;
    readonly supportedNetworks: readonly string[];
    readonly transport?: string;
    readonly native: boolean;
  };
}
