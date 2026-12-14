/**
 * Every tab of an origin shares one saved session. A tab that ends its own,
 * older session must leave a newer session another tab saved in place.
 */
import { describe, it, expect, vi } from 'vitest';
import type { WalletAdapter, Session, PersistedSession, Storage } from '@partylayer/core';
import { toWalletId, toPartyId } from '@partylayer/core';

vi.mock('@partylayer/registry-client', async () => {
  const actual = await vi.importActual<typeof import('@partylayer/registry-client')>('@partylayer/registry-client');
  const core = await vi.importActual<typeof import('@partylayer/core')>('@partylayer/core');
  class OfflineRegistryClient {
    async getWallets() { return []; }
    async listWallets() { return []; }
    async getWalletEntry(id: string) { throw new core.WalletNotFoundError(id); }
    async getRegistry() { return { wallets: [], metadata: {} }; }
    async refreshRegistry() { return { wallets: [], metadata: {} }; }
    getStatus() { return { state: 'offline', lastFetchAt: null, lastError: null }; }
    onStatusChange() { return () => {}; }
  }
  return { ...actual, RegistryClient: OfflineRegistryClient };
});

import { createPartyLayer } from './index';

function sharedStorage(): Storage {
  const data = new Map<string, string>();
  return {
    async get(key) { return data.get(key) ?? null; },
    async set(key, value) { data.set(key, value); },
    async remove(key) { data.delete(key); },
    async clear() { data.clear(); },
  };
}

class Wallet implements WalletAdapter {
  readonly walletId;
  readonly name;
  expiresAt?: number;
  revoke: () => Promise<void> = async () => {};
  constructor(id: string, private readonly party: string) {
    this.walletId = toWalletId(id);
    this.name = id;
  }
  getCapabilities() {
    return ['connect', 'disconnect', 'restore'] as ReturnType<WalletAdapter['getCapabilities']>;
  }
  async detectInstalled() { return { installed: true }; }
  async connect() {
    return {
      partyId: toPartyId(this.party),
      session: {
        walletId: this.walletId, network: 'devnet' as const, createdAt: Date.now(), metadata: {},
        ...(this.expiresAt ? { expiresAt: this.expiresAt } : {}),
      },
      capabilities: ['connect'] as ReturnType<WalletAdapter['getCapabilities']>,
    };
  }
  async disconnect() { await this.revoke(); }
  async restore(_ctx: unknown, persisted: PersistedSession): Promise<Session | null> {
    return { ...persisted, walletId: this.walletId };
  }
}

const tab = (storage: Storage, adapters: WalletAdapter[] = [new Wallet('wallet-a', 'party::a'), new Wallet('wallet-b', 'party::b')]) => createPartyLayer({
  network: 'devnet',
  app: { name: 'tabs', origin: 'https://tabs.example' },
  registryUrl: 'https://unused.invalid',
  adapters,
  storage,
});

describe('a session saved by another tab', () => {
  it('is not deleted when this tab ends its own older session', async () => {
    const storage = sharedStorage();
    const first = tab(storage);
    const original = await first.connect({ walletId: toWalletId('wallet-a') });
    const second = tab(storage);
    expect((await second.getActiveSession())?.sessionId).toBe(original.sessionId);

    // Tab 1 switches to wallet B; tab 2 then ends its copy of wallet A.
    await first.disconnect();
    const switched = await first.connect({ walletId: toWalletId('wallet-b') });
    await second.disconnect();

    const reloaded = tab(storage);
    expect(await reloaded.getActiveSession()).toMatchObject({ sessionId: switched.sessionId, partyId: 'party::b' });
    first.destroy();
    second.destroy();
    reloaded.destroy();
  });

  it('still removes this tab\'s own session', async () => {
    const storage = sharedStorage();
    const first = tab(storage);
    await first.connect({ walletId: toWalletId('wallet-a') });
    await first.disconnect();
    expect(await storage.get('active_session')).toBeNull();
    first.destroy();
  });
});

describe('ending a session', () => {
  it('ends locally when the wallet cannot revoke, so logout never fails', async () => {
    const storage = sharedStorage();
    const wallet = new Wallet('wallet-a', 'party::a');
    wallet.revoke = async () => { throw new TypeError('relay unreachable: fetch failed'); };
    const client = tab(storage, [wallet]);
    await client.connect({ walletId: toWalletId('wallet-a') });
    const events: string[] = [];
    client.on('session:disconnected', () => events.push('disconnected'));
    client.on('error', () => events.push('error'));
    await expect(client.disconnect()).resolves.toBeUndefined();
    expect(await client.getActiveSession()).toBeNull();
    expect(await storage.get('active_session')).toBeNull();
    expect(events).toEqual(['disconnected']);
    client.destroy();
  });

  it('reports an expired session once, as expired only, however many readers notice it', async () => {
    const storage = sharedStorage();
    const wallet = new Wallet('wallet-a', 'party::a');
    wallet.expiresAt = Date.now() + 60_000;
    wallet.revoke = async () => { throw new TypeError('relay unreachable'); };
    const client = tab(storage, [wallet]);
    await client.connect({ walletId: toWalletId('wallet-a') });
    const events: string[] = [];
    client.on('session:disconnected', () => events.push('disconnected'));
    client.on('session:expired', () => events.push('expired'));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 120_000);
    try {
      const [first, second] = await Promise.all([client.getActiveSession(), client.getActiveSession()]);
      expect(first).toBeNull();
      expect(second).toBeNull();
      await expect(client.signMessage({ message: 'm' })).rejects.toThrow();
    } finally {
      clock.mockRestore();
    }
    expect(events).toEqual(['expired']);
    expect(await storage.get('active_session')).toBeNull();
    client.destroy();
  });
});

describe('session:connected', () => {
  it('says whether the session is new or restored', async () => {
    const storage = sharedStorage();
    const first = tab(storage);
    const reasons: unknown[] = [];
    first.on('session:connected', (event) => reasons.push(event.reason));
    await first.connect({ walletId: toWalletId('wallet-a') });
    const reloaded = tab(storage);
    reloaded.on('session:connected', (event) => reasons.push(event.reason));
    expect(await reloaded.getActiveSession()).not.toBeNull();
    expect(reasons).toEqual(['connect', 'restore']);
    first.destroy();
    reloaded.destroy();
  });
});
