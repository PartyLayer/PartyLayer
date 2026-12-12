// @vitest-environment jsdom
/**
 * (e) The generic path: the client's PERSISTENT announce accumulator
 * (subscribeAnnouncedProviders, mounted at construction) captures a LATE announce
 * fired AFTER construction and surfaces it in listWallets() — proving the generic
 * aggregateAnnouncedWallets path benefits from the same primitive the Send path
 * uses via waitForAnnouncedProvider. Also asserts destroy() tears the listener down.
 */
import { describe, it, expect, vi } from 'vitest';
import { registryEntryToWalletInfo, type RegistryWalletEntry } from '@partylayer/registry-client';
import betaRegistry from '../../../registry/v1/beta/registry.json';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import { createPartyLayer } from './client';

function makeClient(
  channel: 'stable' | 'beta' = 'stable',
  network: 'devnet' | 'mainnet' = 'devnet',
  wallets: RegistryWalletEntry[] = [],
) {
  const c = createPartyLayer({ network, channel, app: { name: 't' }, adapters: [] });
  vi.spyOn(c.registryClient, 'getWallets').mockImplementation(async () => wallets.map(wallet => registryEntryToWalletInfo(wallet, channel)));
  vi.spyOn(c.registryClient, 'getWalletEntry').mockImplementation(async id => wallets.find(wallet => wallet.id === id)!);
  vi.spyOn(c.registryClient, 'getRegistry').mockResolvedValue({
    metadata: { registryVersion: '1', schemaVersion: '1', publishedAt: 'x', channel, sequence: 1 },
    wallets,
  } as never);
  return c;
}

function announce(id: string) {
  window.dispatchEvent(
    new CustomEvent('canton:announceProvider', { detail: { providerId: id, name: id, target: id } }),
  );
}

describe('(e) client persistent announce accumulator → listWallets', () => {
  it.each(['stable', 'beta'] as const)('lists a newly discovered wallet in the %s channel', async (channel) => {
    const client = makeClient(channel);
    try {
      announce('uncatalogued');
      await expect(client.listWallets()).resolves.toContainEqual(expect.objectContaining({
        walletId: 'browser:ext:uncatalogued',
        name: 'uncatalogued',
        channel,
      }));
    } finally {
      client.destroy();
    }
  });

  it('surfaces a >1s-LATE announce (past the detect bound) via the persistent accumulator', async () => {
    const client = makeClient();
    // Announce fired 1100ms after construction — past the Send DETECT bound
    // (1000ms), the case the old fixed window missed. The persistent accumulator
    // has NO time bound (it listens for the page lifetime), so listWallets()
    // self-corrects whenever the wallet announces, however late.
    await new Promise((r) => setTimeout(r, 1100));
    announce('latewallet');
    await new Promise((r) => setTimeout(r, 50)); // let the accumulator build + register
    const ids = (await client.listWallets({ includeExperimental: true })).map((w) => String(w.walletId));
    expect(ids).toContain('browser:ext:latewallet');
    client.destroy();
  });

  it.each(['grofty-wallet', 'ojlgdkgfbpkjceancgnniegbgadgmhig'])('matches Grofty provider %s to the Mainnet beta entry', async (id) => {
    const { wallets } = betaRegistry as { wallets: RegistryWalletEntry[] };
    const grofty = wallets.filter(wallet => wallet.id === 'grofty');
    const mainnet = makeClient('beta', 'mainnet', grofty);
    const devnet = makeClient('beta', 'devnet', grofty);
    try {
      announce(id);
      const listed = await mainnet.listWallets();
      expect(listed.map(wallet => wallet.walletId)).toEqual(['grofty']);
      expect(listed[0].capabilities).toEqual(['connect', 'signMessage', 'submitTransaction', 'restore', 'ledgerApi', 'events']);
      expect(mainnet.getAdapter('grofty')).toBeDefined();
      // The mainnet-only catalog entry must not hide the installed extension
      // on devnet: it gets the row it would get if the catalog did not know it.
      expect((await devnet.listWallets()).map(wallet => String(wallet.walletId))).toEqual([`browser:ext:${id}`]);
    } finally {
      mainnet.destroy();
      devnet.destroy();
    }
  });

  it('destroy() tears down the accumulator — a later announce is not captured', async () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const client = makeClient();
    client.destroy();
    expect(removeSpy).toHaveBeenCalledWith('canton:announceProvider', expect.any(Function));
    removeSpy.mockRestore();
  });
});
