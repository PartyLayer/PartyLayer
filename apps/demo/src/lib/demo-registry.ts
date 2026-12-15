import registry from '../../../../registry/v1/beta/registry.json';
import { registryIconUrl } from './registry-icon';

/** Derived from the same manifest the demo serves; no hand-maintained logo list. */
export const DEMO_WALLET_ICONS = Object.fromEntries(
  registry.wallets.map(wallet => [wallet.id, registryIconUrl(wallet.icon)]),
);

/**
 * What the Registry-Backed card shows of the published stable registry: its
 * header and first entry. landing-registry.ts builds it on the server and the
 * page passes only this down, so the stable file never ships to the browser.
 * (The landing page's wallet list is in landing-wallets.ts.)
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
