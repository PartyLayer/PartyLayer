// @vitest-environment jsdom
/**
 * A write on a session whose network was assumed (the wallet reported none at
 * connect) asks the wallet again first, as the ledger reader does before a
 * read: a write the wallet now places on another network is refused before
 * anything is sent, on client.submitTransaction, requestTransfer and
 * asProvider(). The flag follows the wallet's latest identity report.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, OfficialProviderAdapter, StorageAdapter } from '@partylayer/core';
import { NetworkMismatchError, WalletNotFoundError, toWalletId } from '@partylayer/core';
import { createPartyLayer } from './client';

const clients: ReturnType<typeof createPartyLayer>[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => { clients.splice(0).forEach((client) => client.destroy()); localStorage.clear(); });

function storage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => { values.set(key, value); },
    remove: async (key) => { values.delete(key); },
    clear: async () => values.clear(),
  };
}

async function fixture(networkEnforcement?: 'guard' | 'strict', network?: string, appNetwork: 'devnet' | 'mainnet' = 'devnet') {
  const wallet: { network?: string; party: string } = { party: 'party::alice', network };
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const emit = (event: string, payload: unknown) => { for (const listener of listeners.get(event) ?? []) listener(payload); };
  const submit = vi.fn(async (params: Record<string, unknown>) => ({ tx: { status: 'executed', commandId: params.commandId, payload: { updateId: '1220' + 'ab'.repeat(32), completionOffset: 1 } } }));
  const transfer = vi.fn(async () => ({ updateId: '1220' + 'cd'.repeat(32), commandId: 'x1', completionOffset: 2 }));
  const provider: CIP0103Provider = {
    request: (async ({ method, params }: { method: string; params?: Record<string, unknown> }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'status') return { connection: { isConnected: true }, ...(wallet.network ? { network: { networkId: wallet.network } } : {}) };
      if (method === 'getPrimaryAccount') return { partyId: wallet.party, primary: true };
      if (method === 'getActiveNetwork') throw Object.assign(new Error('Unsupported method'), { code: -32601 });
      if (method === 'prepareExecuteAndWait') return submit(params ?? {});
      return null;
    }) as CIP0103Provider['request'],
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener as (...args: unknown[]) => void);
      listeners.set(event, set);
      return provider;
    },
    removeListener: (event, listener) => { listeners.get(event)?.delete(listener as (...args: unknown[]) => void); return provider; },
    emit: () => false,
  };
  const source = {
    providerId: 'unreported-net', name: 'Unreported Net', type: 'browser',
    detect: async () => true, provider: () => provider, restore: async () => provider,
    requestTransfer: transfer,
  } as unknown as OfficialProviderAdapter;
  const client = createPartyLayer({
    network: appNetwork,
    app: { name: 'Network recheck', origin: 'https://dapp.test' },
    adapters: [source],
    storage: storage(),
    discovery: { announce: false },
    ...(networkEnforcement ? { networkEnforcement } : {}),
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  const session = await client.connect({ walletId: toWalletId('unreported-net') });
  return { client, wallet, submit, transfer, session, emit };
}

const intent = { receiver: 'party::bob', amount: '1', instrumentId: { admin: 'party::registry', id: 'CC' } };

describe('a write on a session whose network was assumed', () => {
  it('is refused before anything is sent when the wallet now reports another network', async () => {
    const { client, wallet, submit, transfer, session } = await fixture();
    expect(session.networkReported).toBe(false);
    wallet.network = 'canton:mainnet';
    await expect(client.submitTransaction({ signedTx: { commandId: 'w1', commands: [] } }))
      .rejects.toBeInstanceOf(NetworkMismatchError);
    await expect(client.requestTransfer(intent)).rejects.toBeInstanceOf(NetworkMismatchError);
    await expect(client.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId: 'w2', commands: [] } }))
      .rejects.toThrow(/network/i);
    expect(submit).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
  });

  it('goes ahead when the wallet now reports the expected network, or still names none', async () => {
    const { client, wallet, submit } = await fixture();
    await client.submitTransaction({ signedTx: { commandId: 'w3', commands: [] } });
    wallet.network = 'canton:devnet';
    await client.submitTransaction({ signedTx: { commandId: 'w4', commands: [] } });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('follows the wallet\'s latest identity report: a wallet that stops naming its network is re-checked', async () => {
    const { client, wallet, submit, session, emit } = await fixture(undefined, 'canton:devnet');
    expect(session.networkReported).toBeUndefined();
    wallet.network = undefined;
    wallet.party = 'party::bob';
    emit('statusChanged', { connection: { isConnected: true }, partyId: 'party::bob' });
    await vi.waitFor(async () => expect(String((await client.getActiveSession())?.partyId)).toBe('party::bob'));
    expect((await client.getActiveSession())?.networkReported).toBe(false);
    wallet.network = 'canton:mainnet';
    await expect(client.submitTransaction({ signedTx: { commandId: 'w5', commands: [] } }))
      .rejects.toBeInstanceOf(NetworkMismatchError);
    expect(submit).not.toHaveBeenCalled();
  });

  it('under strict on mainnet, refuses a write while the wallet names no network', async () => {
    const { client, wallet, submit, emit } = await fixture('strict', 'canton:mainnet', 'mainnet');
    wallet.network = undefined;
    wallet.party = 'party::bob';
    emit('statusChanged', { connection: { isConnected: true }, partyId: 'party::bob' });
    await vi.waitFor(async () => expect((await client.getActiveSession())?.networkReported).toBe(false));
    await expect(client.submitTransaction({ signedTx: { commandId: 'w6', commands: [] } }))
      .rejects.toMatchObject({ code: 'NETWORK_MISMATCH', details: expect.objectContaining({ actual: 'unreported' }) });
    expect(submit).not.toHaveBeenCalled();
  });
});
