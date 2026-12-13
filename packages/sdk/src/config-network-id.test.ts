/**
 * `network` accepts a CAIP-2 id for a known Canton network. The catalog and
 * every adapter use short names, so a CAIP-2 id used to match nothing and the
 * wallet list was silently empty.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import { registryEntryToWalletInfo, type RegistryWalletEntry, type WalletRegistryV1 } from '@partylayer/registry-client';
import { createPartyLayer } from './client';

const entry = (id: string, supportedNetworks: string[]): RegistryWalletEntry => ({
  id, name: id, supportedNetworks,
  capabilities: { signMessage: true, signTransaction: false, submitTransaction: true, transactionStatus: true, switchNetwork: false, multiParty: false },
  adapter: { type: '@partylayer/adapter-console', transport: 'announce' },
} as RegistryWalletEntry);

const ENTRIES = [entry('devnetWallet', ['devnet']), entry('mainnetWallet', ['mainnet'])];

function clientOn(network: string) {
  const client = createPartyLayer({ network, app: { name: 'network id test' }, adapters: [] as never });
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({
    metadata: { registryVersion: '1.0.0', schemaVersion: 1, publishedAt: '2026-01-01T00:00:00Z' },
    wallets: ENTRIES,
  } as unknown as WalletRegistryV1);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue(ENTRIES.map((e) => registryEntryToWalletInfo(e, 'stable')));
  return client;
}

const ids = async (network: string) => {
  const client = clientOn(network);
  try {
    return (await client.listWallets()).map((w) => String(w.walletId)).sort();
  } finally {
    client.destroy();
  }
};

describe('config.network forms', () => {
  it.each(['devnet', 'canton:da-devnet', 'canton:devnet'])('%s lists the devnet catalog', async (network) => {
    expect(await ids(network)).toEqual(['devnetWallet']);
  });

  it.each(['mainnet', 'canton:da-mainnet', 'canton:mainnet'])('%s lists the mainnet catalog', async (network) => {
    expect(await ids(network)).toEqual(['mainnetWallet']);
  });

  it('leaves an unknown network as given', async () => {
    expect(await ids('canton:private-net')).toEqual([]);
  });
});
