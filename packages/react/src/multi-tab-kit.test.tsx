// @vitest-environment jsdom
/**
 * The kit's other tab follows the session: a connect, a switch and a logout
 * in tab A show in tab B (client session and session store alike), and tab B
 * does not try to reconnect a session tab A ended.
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
  type PersistedSession,
  type Session,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer, type PartyLayerClient } from '@partylayer/sdk';
import type { WalletRegistryV1 } from '@partylayer/registry-client';
import { PartyLayerProvider } from './context';
import { useClientSession } from './hooks';
import { useSession } from './session-hooks';

const clients: PartyLayerClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.destroy());
  vi.restoreAllMocks();
  localStorage.clear();
});

class TabWallet implements WalletAdapter {
  readonly walletId = toWalletId('tabwallet');
  readonly name = 'Tab wallet';
  party = 'party::alice';
  connects = 0;
  disconnect = vi.fn(async () => {});
  getCapabilities(): CapabilityKey[] { return ['connect', 'disconnect', 'restore']; }
  async detectInstalled() { return { installed: true }; }
  async connect(): Promise<AdapterConnectResult> {
    this.connects += 1;
    return { partyId: toPartyId(this.party), session: { walletId: this.walletId }, capabilities: this.getCapabilities() };
  }
  async restore(_ctx: unknown, persisted: PersistedSession): Promise<Session | null> {
    return { ...persisted } as Session;
  }
}

function tab() {
  const wallet = new TabWallet();
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'tabs', origin: window.location.origin },
    adapters: [wallet],
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'k' },
  });
  clients.push(client);
  const registry = { metadata: { registryVersion: '1.0.0', schemaVersion: '1.0.0', publishedAt: '2026-01-01T00:00:00.000Z', channel: 'stable', sequence: 1 }, wallets: [] };
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry as unknown as WalletRegistryV1);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  return { client, wallet };
}

function mount(client: PartyLayerClient) {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    <PartyLayerProvider client={client}>{children}</PartyLayerProvider>;
  return renderHook(() => ({ client: useClientSession(), store: useSession() }), { wrapper }).result;
}

const otherTabWrote = () => window.dispatchEvent(new StorageEvent('storage', { key: 'partylayer_active_session' }));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

it('tab B follows a connect, a switch and a logout in tab A', async () => {
  const a = tab();
  const b = tab();
  const view = mount(b.client);
  await settle();
  expect(view.current.client).toBeNull();

  await act(async () => { await a.client.connect({ walletId: 'tabwallet' }); });
  await act(async () => { otherTabWrote(); });
  await settle();
  expect(String(view.current.client?.partyId)).toBe('party::alice');
  expect(view.current.store.status).toBe('connected');
  expect(String(view.current.store.account?.partyId)).toBe('party::alice');

  a.wallet.party = 'party::bob';
  await act(async () => { await a.client.disconnect(); await a.client.connect({ walletId: 'tabwallet' }); });
  await act(async () => { otherTabWrote(); });
  await settle();
  expect(String(view.current.client?.partyId)).toBe('party::bob');
  expect(String(view.current.store.account?.partyId)).toBe('party::bob');

  await act(async () => { await a.client.disconnect(); });
  await act(async () => { otherTabWrote(); });
  await settle();
  expect(view.current.client).toBeNull();
  expect(view.current.store.status).toBe('disconnected');
  await settle();
  expect(view.current.store.status).toBe('disconnected'); // no reconnect of a session tab A ended
  expect(b.wallet.connects).toBe(0);
  expect(b.wallet.disconnect).not.toHaveBeenCalled();
});
