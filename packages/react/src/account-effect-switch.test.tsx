// @vitest-environment jsdom
/**
 * useAccountEffect with the real SDK client: a wallet switch A → B ends A's
 * session and starts B's, even though the session store stays `connected`.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
import type { WalletRegistryV1 } from '@partylayer/registry-client';
import { PartyLayerProvider } from './context';
import { useAccountEffect } from './session-hooks';

const clients: PartyLayerClient[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  clients.splice(0).forEach(client => client.destroy());
  vi.restoreAllMocks();
  localStorage.clear();
});

class Wallet implements WalletAdapter {
  readonly walletId;
  readonly name;
  constructor(id: string, private readonly party: string) {
    this.walletId = toWalletId(id);
    this.name = id;
  }
  connect = vi.fn(async (): Promise<AdapterConnectResult> => ({
    partyId: toPartyId(this.party), session: { walletId: this.walletId }, capabilities: this.getCapabilities(),
  }));
  disconnect = vi.fn(async () => {});
  getCapabilities(): CapabilityKey[] { return ['connect', 'disconnect']; }
  async detectInstalled() { return { installed: true }; }
}

function makeClient(adapters: WalletAdapter[]) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'switch', origin: 'https://dapp.example' },
    adapters,
    discovery: { announce: false },
  });
  clients.push(client);
  const registry = { metadata: { registryVersion: '1.0.0', schemaVersion: '1.0.0', publishedAt: '2026-01-01T00:00:00.000Z', channel: 'stable', sequence: 1 }, wallets: [] };
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry as unknown as WalletRegistryV1);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  return client;
}

function mount(client: PartyLayerClient) {
  const log: string[] = [];
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    <PartyLayerProvider client={client}>{children}</PartyLayerProvider>;
  renderHook(() => useAccountEffect({
    onConnect: ({ account }) => log.push(`connect:${account?.partyId}`),
    onDisconnect: () => log.push('disconnect'),
  }), { wrapper });
  return log;
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

it('fires onDisconnect for A and onConnect for B on every switch', async () => {
  const client = makeClient([new Wallet('wallet-a', 'party::a'), new Wallet('wallet-b', 'party::b')]);
  const log = mount(client);
  await settle();
  await act(async () => { await client.connect({ walletId: toWalletId('wallet-a') }); });
  await settle();
  await act(async () => { await client.connect({ walletId: toWalletId('wallet-b') }); });
  await settle();
  await act(async () => { await client.connect({ walletId: toWalletId('wallet-a') }); });
  await settle();
  await act(async () => { await client.disconnect(); });
  await settle();
  expect(log).toEqual(['connect:party::a', 'disconnect', 'connect:party::b', 'disconnect', 'connect:party::a', 'disconnect']);
});

it('fires both also when the two wallets use the same party', async () => {
  const client = makeClient([new Wallet('wallet-a', 'party::same'), new Wallet('wallet-b', 'party::same')]);
  const log = mount(client);
  await settle();
  await act(async () => { await client.connect({ walletId: toWalletId('wallet-a') }); });
  await settle();
  await act(async () => { await client.connect({ walletId: toWalletId('wallet-b') }); });
  await settle();
  expect(log).toEqual(['connect:party::same', 'disconnect', 'connect:party::same']);
});
