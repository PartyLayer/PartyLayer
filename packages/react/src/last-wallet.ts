/**
 * The wallet this browser last connected with, so the picker can offer it
 * first. Only the wallet id and the network are stored; never a party, a
 * session or anything a wallet returned. Every access is guarded: storage may
 * be missing (server render), disabled (private mode) or full, and none of
 * that may break the picker.
 */

import { shortNetwork } from './ui-styles';

export const LAST_WALLET_KEY = 'partylayer:last-wallet:v1';

export interface LastWallet {
  walletId: string;
  network?: string;
}

/** Read the record; null when absent, unreadable or malformed. Call from effects or handlers only. */
export function readLastWallet(): LastWallet | null {
  try {
    const raw = window.localStorage.getItem(LAST_WALLET_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<LastWallet> | null;
    if (!value || typeof value.walletId !== 'string' || !value.walletId) return null;
    return { walletId: value.walletId, network: typeof value.network === 'string' ? value.network : undefined };
  } catch {
    return null;
  }
}

/** Remember a successful connection. Never throws. */
export function writeLastWallet(walletId: string, network?: string): void {
  try {
    const record: LastWallet = { walletId, network: network ? shortNetwork(network) : undefined };
    window.localStorage.setItem(LAST_WALLET_KEY, JSON.stringify(record));
  } catch {
    /* Storage disabled or full: the picker simply has no last-used row. */
  }
}

/**
 * The listed wallet to hoist, or null. It must still be in the list, and when
 * both networks are known they must match: a wallet used on Testnet is not
 * offered first on Mainnet.
 */
export function pickLastWallet<T extends { walletId: unknown }>(
  wallets: readonly T[],
  record: LastWallet | null,
  network: string | undefined,
): T | null {
  if (!record) return null;
  if (record.network && network && shortNetwork(record.network) !== shortNetwork(network)) return null;
  const id = normalize(record.walletId);
  return wallets.find((w) => normalize(String(w.walletId)) === id) ?? null;
}

function normalize(id: string): string {
  return id.replace(/^cip0103:/, '').toLowerCase();
}
