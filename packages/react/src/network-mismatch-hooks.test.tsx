// @vitest-environment jsdom
/**
 * A wallet on another network than the app's: the default UI says "Wrong
 * network" and operations are refused with NETWORK_MISMATCH, so the hooks
 * must say so too. `isConnected` stays true (the app offers reconnect or
 * disconnect); `networkMismatch` names both networks.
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
  type NetworkId,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer, type PartyLayerClient } from '@partylayer/sdk';
import { PartyLayerProvider } from './context';
import { useAccount, useSession } from './session-hooks';

const clients: PartyLayerClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.destroy());
  vi.restoreAllMocks();
  localStorage.clear();
});

class Wallet implements WalletAdapter {
  readonly walletId = toWalletId('netwallet');
  readonly name = 'Net wallet';
  constructor(private readonly network: string) {}
  getCapabilities(): CapabilityKey[] { return ['connect', 'disconnect']; }
  async detectInstalled() { return { installed: true }; }
  async connect(): Promise<AdapterConnectResult> {
    return {
      partyId: toPartyId('alice::1220aa'),
      session: { walletId: this.walletId, network: this.network as NetworkId },
      capabilities: this.getCapabilities(),
    };
  }
  async disconnect() {}
}

function setup(walletNetwork: string) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'net', origin: window.location.origin },
    adapters: [new Wallet(walletNetwork)],
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'k' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    <PartyLayerProvider client={client}>{children}</PartyLayerProvider>;
  const view = renderHook(() => ({ account: useAccount(), session: useSession() }), { wrapper }).result;
  return { client, view };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

it('flags a wallet on the wrong network in useAccount and useSession', async () => {
  const { client, view } = setup('mainnet');
  await settle();
  expect(view.current.account.networkMismatch).toBeNull();
  await act(async () => { await client.connect({ walletId: 'netwallet' }); });
  await settle();
  expect(view.current.account.isConnected).toBe(true);
  expect(view.current.account.networkMismatch).toEqual({ expected: 'canton:da-devnet', actual: 'canton:da-mainnet' });
  expect(view.current.session.networkMismatch).toEqual({ expected: 'canton:da-devnet', actual: 'canton:da-mainnet' });
  await act(async () => { await client.disconnect(); });
  await settle();
  expect(view.current.account.networkMismatch).toBeNull();
});

it('reports no mismatch for a wallet on the app network', async () => {
  const { client, view } = setup('devnet');
  await settle();
  await act(async () => { await client.connect({ walletId: 'netwallet' }); });
  await settle();
  expect(view.current.account.isConnected).toBe(true);
  expect(view.current.account.networkMismatch).toBeNull();
});
