/**
 * The landing page's wallet list, and the filters its directory offers.
 *
 * Pure: no manifest is imported here. The page's server component reads the
 * stable and beta manifests (landing-registry.ts) and passes the result down,
 * so the browser gets only these fields, never a manifest file.
 */
import { registryIconUrl } from './registry-icon';
import { sortByCanonicalOrder } from './wallet-order';

/** One wallet as the landing page lists it. */
export interface LandingWallet {
  id: string;
  name: string;
  icon: string;
  /** Beta in the picker: the entry's `beta` flag, or published in beta only. */
  beta: boolean;
  description: string;
  supportedNetworks: readonly string[];
  native: boolean;
  adapter?: { transport?: string };
  installation?: { windowProperty?: string; deeplink?: string; oauth?: boolean; scriptTag?: string; extensionId?: string; remote?: boolean };
  /** The registry's capability flags that are on (signMessage, ledgerApi, ...). */
  capabilities: readonly string[];
}

/** The fields of a registry entry this list reads. */
export interface RegistryEntryInput {
  id: string;
  name: string;
  icon?: string;
  beta?: boolean;
  description?: string;
  supportedNetworks?: readonly string[];
  cip0103?: { native?: boolean };
  adapter?: { transport?: string };
  installation?: LandingWallet['installation'];
  capabilities?: Record<string, unknown>;
}

function toLandingWallet(entry: RegistryEntryInput, betaOnly: boolean): LandingWallet {
  const i = entry.installation;
  return {
    id: entry.id,
    name: entry.name,
    icon: registryIconUrl(entry.icon ?? ''),
    beta: betaOnly || entry.beta === true,
    description: entry.description ?? '',
    supportedNetworks: [...(entry.supportedNetworks ?? [])],
    native: entry.cip0103?.native === true,
    ...(entry.adapter?.transport ? { adapter: { transport: entry.adapter.transport } } : {}),
    // Only the hints the directory reads, not the whole installation block.
    ...(i ? {
      installation: {
        ...(i.windowProperty ? { windowProperty: i.windowProperty } : {}),
        ...(i.deeplink ? { deeplink: i.deeplink } : {}),
        ...(i.oauth ? { oauth: true } : {}),
        ...(i.scriptTag ? { scriptTag: i.scriptTag } : {}),
        ...(i.extensionId ? { extensionId: i.extensionId } : {}),
        ...(i.remote ? { remote: true } : {}),
      },
    } : {}),
    capabilities: Object.entries(entry.capabilities ?? {}).filter(([, on]) => on === true).map(([key]) => key),
  };
}

/**
 * The stable channel's wallets, then any wallet published only in beta, in
 * the canonical display order. A stable wallet keeps its stable entry; a
 * beta-only wallet is always marked Beta, whatever its own flag says.
 */
export function mergeRegistryWallets(
  stable: readonly RegistryEntryInput[],
  beta: readonly RegistryEntryInput[],
): LandingWallet[] {
  const stableIds = new Set(stable.map(entry => entry.id));
  const wallets = [
    ...stable.map(entry => toLandingWallet(entry, false)),
    ...beta.filter(entry => !stableIds.has(entry.id)).map(entry => toLandingWallet(entry, true)),
  ];
  return sortByCanonicalOrder(wallets, wallet => wallet.id);
}

/* ─── Directory filters ───────────────────────────────────────────────────── */

export const NETWORK_ORDER = ['devnet', 'testnet', 'mainnet'] as const;
export type NetworkFilter = 'all' | (typeof NETWORK_ORDER)[number];
export type WalletKind = 'extension' | 'popup' | 'mobile' | 'remote' | 'script';
export const KIND_ORDER: readonly WalletKind[] = ['extension', 'popup', 'mobile', 'remote', 'script'];

/** How a wallet connects, from its registry entry: an announced or injected
 *  extension, a wallet-hosted popup (discovery adapter), a mobile connection,
 *  a remote signer or relay, or a script the dApp loads. */
export function walletKinds(w: LandingWallet): WalletKind[] {
  const kinds: WalletKind[] = [];
  const i = w.installation ?? {};
  if (w.adapter?.transport === 'announce' || i.windowProperty || i.extensionId) kinds.push('extension');
  if (w.adapter?.transport === 'discovery-adapter') kinds.push('popup');
  if (w.capabilities.includes('mobileConnect')) kinds.push('mobile');
  if (i.oauth || i.remote) kinds.push('remote');
  if (i.scriptTag) kinds.push('script');
  return kinds;
}

export function walletMatches(w: LandingWallet, net: NetworkFilter, kind: WalletKind | 'all'): boolean {
  return (net === 'all' || w.supportedNetworks.includes(net)) && (kind === 'all' || walletKinds(w).includes(kind));
}

/** How many wallets each filter choice would show, given the other filter. */
export function facetCounts(wallets: readonly LandingWallet[], net: NetworkFilter, kind: WalletKind | 'all') {
  const count = (n: NetworkFilter, k: WalletKind | 'all') => wallets.filter(w => walletMatches(w, n, k)).length;
  return {
    shown: count(net, kind),
    networks: Object.fromEntries((['all', ...NETWORK_ORDER] as NetworkFilter[]).map(n => [n, count(n, kind)])) as Record<NetworkFilter, number>,
    kinds: Object.fromEntries((['all', ...KIND_ORDER] as (WalletKind | 'all')[]).map(k => [k, count(net, k)])) as Record<WalletKind | 'all', number>,
  };
}
