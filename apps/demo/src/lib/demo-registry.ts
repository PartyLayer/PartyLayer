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
  installation?: { windowProperty?: string; deeplink?: string; oauth?: boolean; scriptTag?: string };
}

type ManifestWallet = (typeof registry.wallets)[number] & {
  beta?: boolean;
  description?: string;
  supportedNetworks?: string[];
  cip0103?: { native?: boolean };
  adapter?: { transport?: string };
  installation?: DemoRegistryWallet['installation'];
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
  })),
  wallet => wallet.id,
);

/** The bundled manifest's own header (channel, schema and sequence), as published. */
export const DEMO_REGISTRY_METADATA: {
  readonly registryVersion: string;
  readonly schemaVersion: string;
  readonly channel: string;
  readonly sequence: number;
  readonly publishedAt: string;
} = registry.metadata;
