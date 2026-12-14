// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { WalletNotFoundError, toWalletId, type StorageAdapter } from '@partylayer/core';
import { createPartyLayer } from './client';
import { LoopAdapter } from './builtin-adapters';

const vendor = vi.hoisted(() => {
  const onAccept = { current: undefined as ((provider: { party_id: string }) => void) | undefined };
  const connection = { isConnected: true, isNetworkConnected: true };
  const partyId = 'party::loop';
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === 'connect') {
      onAccept.current?.({ party_id: partyId });
      return connection;
    }
    if (method === 'status') return { connection, network: { networkId: 'canton:devnet' } };
    if (method === 'getPrimaryAccount') return { partyId, networkId: 'canton:devnet' };
    if (method === 'ledgerApi') return { offset: 456 };
    return null;
  });
  return {
    init: vi.fn((options: { onAccept: typeof onAccept.current }) => { onAccept.current = options.onAccept; }),
    getCip103Provider: () => ({ request }),
    request,
  };
});
vi.mock('@fivenorth/loop-sdk', () => ({ loop: vendor }));

// The deprecated LoopAdapter, passed explicitly by an app that keeps the old
// path: each client gets its own instance, as the default list once did, and
// they share one Loop initialization per page.
it('restores Loop on the same page after disposing a client with an active session (explicit LoopAdapter)', async () => {
  const data = new Map<string, string>();
  const storage: StorageAdapter = {
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => { data.set(key, value); },
    remove: async (key) => { data.delete(key); },
    clear: async () => { data.clear(); },
  };
  const makeClient = () => {
    const client = createPartyLayer({
      network: 'devnet', app: { name: 'Loop client test' },
      storage, crypto: {
        encrypt: async data => data, decrypt: async data => data, generateKey: async () => 'fixture',
      },
      discovery: { announce: false },
      additionalAdapters: [new LoopAdapter()],
    });
    vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
    vi.spyOn(client.registryClient, 'getWalletEntry').mockImplementation(async id => { throw new WalletNotFoundError(id); });
    return client;
  };

  const first = makeClient();
  const walletId = toWalletId('loop');
  const connected = await first.connect({ walletId });
  first.destroy();
  const replacement = makeClient();
  try {
    await expect(replacement.getActiveSession()).resolves.toMatchObject({
      walletId, partyId: connected.partyId, sessionId: connected.sessionId,
    });
    await expect(replacement.asProvider().request({
      method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' },
    })).resolves.toBeDefined();
    expect(vendor.init).toHaveBeenCalledTimes(1);
    expect(vendor.request.mock.calls.filter(([{ method }]) => method === 'connect')).toHaveLength(1);
    expect(vendor.request).not.toHaveBeenCalledWith({ method: 'disconnect' });
  } finally {
    replacement.destroy();
  }
});
