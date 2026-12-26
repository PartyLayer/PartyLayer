/**
 * Title and description of a /wallets/<id> page, shared by the page's
 * metadata and its social card (/og/wallets/<id>), so the two never differ.
 */
import type { DirectoryWallet } from './wallet-directory';

/** Title and description of /wallets, shared by the page and its social card. */
export const WALLETS_DIRECTORY = {
  title: 'Supported Canton Wallets',
  description:
    'Wallets and connection options in the PartyLayer registry, with their integration paths, network coverage and SDK capabilities.',
};

/**
 * Several registry names already end in "Wallet" (Console Wallet, Cauri Wallet,
 * OneSwap V2 Wallet). Appending the word again reads as a typo in the title and
 * the H1, so strip it before composing.
 */
export function baseName(name: string): string {
  return name.replace(/\s+Wallet$/i, '');
}

export function walletSeo(w: DirectoryWallet): { title: string; description: string } {
  if (w.documentedAt) {
    return {
      title: `${w.name} on Canton`,
      description: `Registry entry for ${w.name}. The integration guide lives at ${w.documentedAt}.`,
    };
  }
  if (!w.indexable) {
    return {
      title: `${w.name} on Canton`,
      description: `Registry entry for ${w.name}: transport, networks and capability flags.`,
    };
  }
  return {
    title: `${baseName(w.name)} wallet integration for Canton dApps`,
    description: `Connect ${w.name} on Canton with PartyLayer's React kit. Wallet runtimes are included; check supported networks, application setup and capability limits.`,
  };
}
