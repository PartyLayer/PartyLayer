/**
 * <WalletTable kind="networks" | "capabilities" />: the wallet catalog, from
 * src/lib/wallets.generated.ts. That module is generated from the registry
 * (registry/v1/stable/registry.json) and the SDK's effective capabilities by
 * scripts/gen-readme.mjs, and `pnpm gate:readme` fails when it drifts.
 */
import type { RootContent } from 'mdast';
import { GENERATED_WALLETS } from '../../wallets.generated';
import { type Attributes, table } from './mdast';

const SETUP: Record<string, string> = {
  walletconnect: 'Your project ID',
  bron: 'Your OAuth/API configuration',
};

export function walletTable({ kind }: Attributes): RootContent {
  if (kind === 'networks') {
    return table(['Wallet', 'Networks', 'Opt-in', 'Additional setup'], GENERATED_WALLETS.map((w) => [
      w.name,
      w.networks.map((n) => (w.additionalNetworks.includes(n) ? `${n} (additional)` : n)).join(', '),
      w.optIn ? 'Yes' : 'No',
      SETUP[w.id] ?? 'Included',
    ]));
  }
  if (kind === 'capabilities') {
    const keys = ['signMessage', 'signTransaction', 'submitTransaction', 'ledgerApi', 'restore'] as const;
    return table(['Wallet', 'connect', ...keys], GENERATED_WALLETS.map((w) => [
      w.name,
      'supported',
      ...keys.map((k) => (w.capabilities[k] ? 'supported' : 'none')),
    ]));
  }
  throw new Error(`<WalletTable kind="${kind}">: kind is "networks" or "capabilities"`);
}
