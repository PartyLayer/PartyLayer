/**
 * <WalletTable kind="networks" | "capabilities" />: the wallet list, as the
 * registry and the SDK define it at build time.
 *
 * - Names, Beta labels, homepages and how each wallet connects come from the
 *   stable registry (registry/v1/stable/registry.json).
 * - Networks, opt-in setup and the capabilities the SDK enables come from
 *   src/lib/wallets.generated.ts, which scripts/gen-readme.mjs generates from
 *   the same registry and the SDK's effective capabilities; `pnpm gate:readme`
 *   fails when it drifts.
 *
 * The build fails if the two disagree on which wallets exist.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PhrasingContent, RootContent } from 'mdast';
import { GENERATED_WALLETS } from '../../wallets.generated';
import { type Attributes, REPO_ROOT, link, table, text } from './mdast';

interface RegistryEntry {
  id: string;
  name: string;
  beta?: boolean;
  homepage?: string;
  adapter?: { transport?: string };
}

const SETUP: Record<string, string> = {
  walletconnect: 'Your project ID',
  bron: 'Your OAuth/API configuration',
};

const CONNECTS: Record<string, string> = {
  announce: 'CIP-0103, announced in the browser',
  'discovery-adapter': 'CIP-0103, through its official provider SDK',
};

function registry(): Map<string, RegistryEntry> {
  const file = path.join(REPO_ROOT, 'registry/v1/stable/registry.json');
  const entries = (JSON.parse(readFileSync(file, 'utf8')) as { wallets: RegistryEntry[] }).wallets;
  const byId = new Map(entries.map((w) => [w.id, w]));
  const generated = GENERATED_WALLETS.map((w) => w.id).sort().join(',');
  if (generated !== [...byId.keys()].sort().join(',')) {
    throw new Error('<WalletTable>: src/lib/wallets.generated.ts and the stable registry list different wallets; run pnpm gen:readme');
  }
  return byId;
}

/** "Vala Wallet (Beta)", linked to the wallet's homepage. */
function walletName(entry: RegistryEntry): PhrasingContent[] {
  const name = entry.homepage ? link(entry.homepage, entry.name) : text(entry.name);
  return entry.beta ? [name, text(' (Beta)')] : [name];
}

export function walletTable({ kind }: Attributes): RootContent {
  const entries = registry();
  if (kind === 'networks') {
    return table(['Wallet', 'Networks', 'How it connects', 'Setup'], GENERATED_WALLETS.map((w) => {
      const entry = entries.get(w.id)!;
      return [
        walletName(entry),
        w.networks.map((n) => (w.additionalNetworks.includes(n) ? `${n} (additional)` : n)).join(', '),
        CONNECTS[entry.adapter?.transport ?? ''] ?? 'Dedicated integration',
        SETUP[w.id] ?? 'Included',
      ];
    }));
  }
  if (kind === 'capabilities') {
    const keys = ['signMessage', 'signTransaction', 'submitTransaction', 'ledgerApi', 'restore'] as const;
    return table(['Wallet', 'connect', 'signMessage', 'signTransaction', 'submitTransaction', 'ledgerApi', 'restore attempt'], GENERATED_WALLETS.map((w) => [
      walletName(entries.get(w.id)!),
      'supported',
      ...keys.map((k) => (w.capabilities[k] ? 'supported' : 'none')),
    ]));
  }
  throw new Error(`<WalletTable kind="${kind}">: kind is "networks" or "capabilities"`);
}
