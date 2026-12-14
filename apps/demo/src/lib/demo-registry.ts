import registry from '../../../../registry/v1/beta/registry.json';
import { registryIconUrl } from './registry-icon';
import { sortByCanonicalOrder } from './wallet-order';

/** Derived from the same manifest the demo serves; no hand-maintained logo list. */
export const DEMO_WALLET_ICONS = Object.fromEntries(
  registry.wallets.map(wallet => [wallet.id, registryIconUrl(wallet.icon)]),
);

/**
 * Every wallet in the bundled manifest, in the canonical display order, for
 * lists that must paint on the server (the landing page's registry band).
 */
export const DEMO_REGISTRY_WALLETS: readonly { id: string; name: string; icon: string; beta: boolean }[] =
  sortByCanonicalOrder(
    registry.wallets.map(wallet => ({
      id: wallet.id,
      name: wallet.name,
      icon: registryIconUrl(wallet.icon),
      beta: (wallet as { beta?: boolean }).beta === true,
    })),
    wallet => wallet.id,
  );
