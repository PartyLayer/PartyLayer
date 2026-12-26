import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PartyLayerClient as SDKBrowserClient } from '@partylayer/sdk';
import { registryEntryToWalletInfo, type WalletRegistryV1 } from '@partylayer/registry-client';
import { createReactNativeClient, PartyLayerClient } from '../client.web';
import { toWalletId } from '@partylayer/core';

describe('React Native Web factory', () => {
  it('preserves the browser SDK default catalog and constructor identity', async () => {
    const client = createReactNativeClient({ network: 'devnet', app: { name: 'Web fixture' }, deferInitialization: true });
    try {
      expect(client).toBeInstanceOf(SDKBrowserClient);
      expect(client).toBeInstanceOf(PartyLayerClient);
      // Loop (hosted CIP-0103 profile) and Cantor8 load on demand, once the
      // registry lists them for the network; nothing is registered eagerly.
      expect(client.getAdapter(toWalletId('loop'))).toBeUndefined();
      const stable = JSON.parse(readFileSync(
        new URL('../../../../registry/v1/stable/registry.json', import.meta.url), 'utf8',
      )) as WalletRegistryV1;
      const registry = { ...stable, wallets: stable.wallets.filter((w) => w.id === 'cantor8' || w.id === 'loop') };
      vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry);
      vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue(
        registry.wallets.map((w) => registryEntryToWalletInfo(w, 'stable')));
      expect((await client.listWallets()).map((w) => String(w.walletId))).toContain('cantor8');
      expect(client.getAdapter(toWalletId('cantor8'))).toBeDefined();
      expect((await client.listWallets()).map((w) => String(w.walletId))).toContain('loop');
      expect(client.getAdapter(toWalletId('loop'))).toBeDefined();
    } finally { client.destroy(); }
  });
  it('retains automatic browser configuration and explicit storage precedence', async () => {
    let reads = 0;
    const storage = { get: async () => { reads++; return null; }, set: async () => {}, remove: async () => {}, clear: async () => {} };
    const client = createReactNativeClient({ network: 'devnet', app: { name: 'Web fixture' }, walletConnect: { projectId: 'configured-test-project', createAdapter: () => { throw new Error('not reached'); } }, storage, deferInitialization: true });
    try { await client.getActiveSession(); expect(reads).toBeGreaterThan(0); } finally { client.destroy(); }
  });
});
