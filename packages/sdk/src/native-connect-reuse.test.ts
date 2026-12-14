// @vitest-environment jsdom
/**
 * Connecting a browser-native (hosted, remote or announced) wallet while the
 * native owner is busy, and reusing a prepared connection.
 *
 * - A click while the saved session is restoring, or while the previous wallet
 *   is disconnecting ("switch wallet"), waits and connects instead of failing
 *   with an uncoded error.
 * - A second click while a wallet window is already opening gets a coded error.
 * - `prepareConnect().connect` still connects after a disconnect released the
 *   native client it was prepared with.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, OfficialProviderAdapter, StorageAdapter } from '@partylayer/core';
import { WalletNotFoundError, toWalletId } from '@partylayer/core';
import { createPartyLayer } from './client';

const clients: ReturnType<typeof createPartyLayer>[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  localStorage.clear();
});

function storage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => { values.set(key, value); },
    remove: async (key) => { values.delete(key); },
    clear: async () => values.clear(),
  };
}

const WALLET = toWalletId('native-test');

function fixture() {
  let disconnectDelay = 0;
  let restoreDelay = 0;
  let connectGate: Promise<void> | null = null;
  const request = vi.fn(async ({ method }: { method: string }): Promise<unknown> => {
    if (method === 'connect') {
      if (connectGate) await connectGate;
      return { isConnected: true };
    }
    if (method === 'disconnect') {
      if (disconnectDelay) await new Promise((resolve) => setTimeout(resolve, disconnectDelay));
      return null;
    }
    if (method === 'status') {
      return { provider: { id: 'native-test', providerType: 'browser' }, connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
    }
    if (method === 'getPrimaryAccount') return { primary: true, partyId: 'party::alice', networkId: 'canton:da-devnet' };
    if (method === 'getActiveNetwork') return { networkId: 'canton:da-devnet' };
    if (method === 'listAccounts') return [{ primary: true, partyId: 'party::alice', networkId: 'canton:da-devnet' }];
    return null;
  });
  const provider: CIP0103Provider = {
    request: request as CIP0103Provider['request'],
    on: () => provider,
    removeListener: () => provider,
    emit: () => false,
  };
  const source: OfficialProviderAdapter = {
    providerId: 'native-test',
    name: 'Native Test',
    type: 'browser',
    detect: async () => true,
    provider: () => provider,
    restore: vi.fn(async () => {
      if (restoreDelay) await new Promise((resolve) => setTimeout(resolve, restoreDelay));
      return provider;
    }),
    teardown: vi.fn(),
  };
  const shared = storage();
  const client = () => {
    const c = createPartyLayer({
      network: 'devnet',
      app: { name: 'Native connect fixture', origin: 'https://dapp.test' },
      adapters: [source],
      storage: shared,
      discovery: { announce: false },
      crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
    });
    vi.spyOn(c.registryClient, 'getWallets').mockResolvedValue([]);
    vi.spyOn(c.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
    clients.push(c);
    return c;
  };
  return {
    client, request,
    slowDisconnect: (ms: number) => { disconnectDelay = ms; },
    slowRestore: (ms: number) => { restoreDelay = ms; },
    source,
    holdConnect: () => {
      let release!: () => void;
      connectGate = new Promise<void>((resolve) => { release = resolve; });
      return () => { connectGate = null; release(); };
    },
  };
}

describe('connecting while the native owner is busy', () => {
  it('waits for a running disconnect and then connects ("switch wallet")', async () => {
    const f = fixture();
    const c = f.client();
    await c.connect({ walletId: WALLET });
    f.slowDisconnect(50);
    const disconnecting = c.disconnect();
    await expect(c.connect({ walletId: WALLET })).resolves.toMatchObject({ walletId: WALLET });
    await disconnecting;
  });

  it('waits for the saved session to finish restoring on page load and then connects', async () => {
    const f = fixture();
    await f.client().connect({ walletId: WALLET });
    clients.splice(0).forEach((client) => client.destroy());
    f.slowRestore(50);
    const reloaded = f.client();
    reloaded.initialize();
    await vi.waitFor(() => expect(f.source.restore).toHaveBeenCalled());
    await expect(reloaded.connect({ walletId: WALLET })).resolves.toMatchObject({ walletId: WALLET });
  });

  it('refuses a second click while the wallet window is already opening, with a coded error and no error event', async () => {
    const f = fixture();
    const c = f.client();
    await c.listWallets();
    const release = f.holdConnect();
    const errors: unknown[] = [];
    c.on('error', (event) => { errors.push((event as { error: unknown }).error); });
    const first = c.connect({ walletId: WALLET });
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledWith({ method: 'connect' }));
    const second = await c.connect({ walletId: WALLET }).catch((error: unknown) => error);
    expect(second).toMatchObject({ code: 'TRANSPORT_ERROR', details: { busy: true } });
    // The pending connect goes on: the refusal of this click is not a failure to show.
    expect(errors).toEqual([]);
    release();
    await expect(first).resolves.toMatchObject({ walletId: WALLET });
  });
});

describe('prepareConnect().connect reuse', () => {
  it('connects again after a disconnect released the prepared native client', async () => {
    const f = fixture();
    const c = f.client();
    const prepared = await c.prepareConnect({ walletId: WALLET });
    await expect(prepared.connect()).resolves.toMatchObject({ walletId: WALLET });
    await c.disconnect();
    await expect(prepared.connect()).resolves.toMatchObject({ walletId: WALLET });
    expect((await c.getActiveSession())?.walletId).toBe(WALLET);
  });
});
