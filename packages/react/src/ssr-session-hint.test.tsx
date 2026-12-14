// @vitest-environment jsdom
/**
 * Cookie SSR hint: a storage the app provides through `sessionOptions` holds
 * the session snapshot (party, network, timestamps), so a server can decode it
 * with `decodeSessionEnvelope` and render "Last connected as …". Without a
 * provided storage nothing is persisted; `persistSnapshot: false` keeps only
 * the legacy '1' marker.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import * as React from 'react';
import {
  toPartyId,
  toWalletId,
  WalletNotFoundError,
  type AdapterConnectResult,
  type CapabilityKey,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer, type PartyLayerClient } from '@partylayer/sdk';
import { decodeSessionEnvelope, type SessionStorage } from '@partylayer/session';
import { PartyLayerProvider } from './context';
import { useSession } from './session-hooks';

const clients: PartyLayerClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.destroy());
  vi.restoreAllMocks();
  localStorage.clear();
});

class Wallet implements WalletAdapter {
  readonly walletId = toWalletId('hintwallet');
  readonly name = 'Hint wallet';
  getCapabilities(): CapabilityKey[] { return ['connect', 'disconnect']; }
  async detectInstalled() { return { installed: true }; }
  async connect(): Promise<AdapterConnectResult> {
    return { partyId: toPartyId('alice::1220aa'), session: { walletId: this.walletId }, capabilities: this.getCapabilities() };
  }
  async disconnect() {}
}

function setup(sessionOptions?: React.ComponentProps<typeof PartyLayerProvider>['sessionOptions']) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'hint', origin: window.location.origin },
    adapters: [new Wallet()],
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'k' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    <PartyLayerProvider client={client} sessionOptions={sessionOptions}>{children}</PartyLayerProvider>;
  const view = renderHook(() => useSession(), { wrapper }).result;
  return { client, view };
}

function cookieLike() {
  const values = new Map<string, string>();
  const storage: SessionStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
  return { storage, values };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

it('a provided storage holds the snapshot a server can decode', async () => {
  const { storage, values } = cookieLike();
  const { client, view } = setup({ storage });
  await settle();
  await act(async () => { await client.connect({ walletId: 'hintwallet' }); });
  await settle();
  expect(view.current.status).toBe('connected');
  const [raw] = [...values.values()];
  expect(raw).toBeDefined();
  const snapshot = decodeSessionEnvelope(raw!);
  expect(snapshot?.account?.partyId).toBe('alice::1220aa');
  expect(snapshot?.networkId).toBe('canton:da-devnet');
});

it('persistSnapshot: false keeps only the marker', async () => {
  const { storage, values } = cookieLike();
  const { client } = setup({ storage, persistSnapshot: false });
  await settle();
  await act(async () => { await client.connect({ walletId: 'hintwallet' }); });
  await settle();
  expect([...values.values()]).toEqual(['1']);
});
