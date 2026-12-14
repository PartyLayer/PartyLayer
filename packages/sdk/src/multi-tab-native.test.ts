// @vitest-environment jsdom
/**
 * Multi-tab follow with native (CIP-0103) wallets. Tab A switches from wallet
 * A to wallet B; tab B ends its wallet A session locally and restores wallet
 * B. Tab B never asks wallet A to disconnect: the other-tab rule is "end
 * locally, no wallet disconnect".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WalletNotFoundError,
  toWalletId,
  type CIP0103Provider,
  type StorageAdapter,
} from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericAnnounceAdapter } from './announce-adapter';

const KEY = 'partylayer_active_session';

const shared = new Map<string, string>();
const storage: StorageAdapter = {
  get: async (key) => shared.get(key) ?? null,
  set: async (key, value) => { shared.set(key, value); },
  remove: async (key) => { shared.delete(key); },
  clear: async () => shared.clear(),
};

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach((client) => client.destroy()); shared.clear(); });

/** One tab's provider for a wallet that stays connected in every tab. */
function wallet(partyId: string, calls: string[], label: string) {
  const account = {
    primary: true, partyId, publicKey: 'k', namespace: 'n', networkId: 'canton:da-devnet',
    signingProviderId: 's', hint: '', status: 'allocated',
  };
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const provider: CIP0103Provider = {
    request: (async ({ method }: { method: string }) => {
      calls.push(`${label}:${method}`);
      if (method === 'connect') return { isConnected: true };
      if (method === 'status') {
        return {
          provider: { id: label, providerType: 'browser' },
          connection: { isConnected: true },
          network: { networkId: 'canton:da-devnet' },
        };
      }
      if (method === 'getPrimaryAccount') return account;
      if (method === 'listAccounts') return [account];
      if (method === 'getActiveNetwork') return { networkId: 'canton:da-devnet' };
      return null;
    }) as CIP0103Provider['request'],
    on: (name, listener) => {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);
      return provider;
    },
    removeListener: (name, listener) => { listeners.get(name)?.delete(listener); return provider; },
    emit: (name, value) => { listeners.get(name)?.forEach((listener) => listener(value)); return true; },
  };
  return new GenericAnnounceAdapter({
    announceId: label, walletId: toWalletId(label), name: label,
    provider, config: { restore: true, events: true },
  });
}

function tab() {
  const calls: string[] = [];
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Tabs', origin: window.location.origin },
    adapters: [wallet('alice::1220aa', calls, 'mocka'), wallet('bob::1220bb', calls, 'mockb')],
    storage,
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'k' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  const events: string[] = [];
  client.on('session:connected', (event) => { events.push(`connected:${String(event.session.partyId)}`); });
  client.on('session:disconnected', (event) => { events.push(`disconnected:${event.reason ?? ''}`); });
  client.on('session:expired', () => { events.push('expired'); });
  return { client, calls, events };
}

const otherTabWrote = () => window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const party = async (client: ReturnType<typeof createPartyLayer>) =>
  String((await client.getActiveSession())?.partyId ?? null);

describe('multi-tab follow with native wallets', () => {
  it('a wallet switch in tab A is followed in tab B, with no wallet disconnect from tab B', async () => {
    const a = tab();
    await a.client.connect({ walletId: toWalletId('mocka') });
    const b = tab();
    expect(await party(b.client)).toBe('alice::1220aa');
    b.calls.length = 0;

    await a.client.connect({ walletId: toWalletId('mockb') });
    expect(await party(a.client)).toBe('bob::1220bb');
    otherTabWrote();
    await settle();

    expect(await party(b.client)).toBe('bob::1220bb');
    expect(b.events).toEqual(['connected:alice::1220aa', 'disconnected:other_tab', 'connected:bob::1220bb']);
    expect(b.calls.filter((call) => call.endsWith(':disconnect'))).toEqual([]);
    expect(b.calls).not.toContain('mockb:connect'); // restored silently, no wallet prompt
  });

  it('a logout in tab A ends tab B locally, with no wallet disconnect from tab B', async () => {
    const a = tab();
    await a.client.connect({ walletId: toWalletId('mocka') });
    const b = tab();
    expect(await party(b.client)).toBe('alice::1220aa');
    b.calls.length = 0;

    await a.client.disconnect();
    otherTabWrote();
    await settle();

    expect(await party(b.client)).toBe('null');
    expect(b.events).toEqual(['connected:alice::1220aa', 'disconnected:other_tab']);
    expect(b.calls.filter((call) => call.endsWith(':disconnect'))).toEqual([]);
  });
});
