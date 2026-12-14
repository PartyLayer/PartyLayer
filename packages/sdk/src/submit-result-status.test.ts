import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { toPartyId, toWalletId, WalletNotFoundError, type CIP0103Provider, type WalletAdapter } from '@partylayer/core';
import { createPartyLayer } from './native';
import { submitViaPrepareExecute } from './prepare-execute';

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach(client => client.destroy()); vi.unstubAllGlobals(); });

async function fixture(result: unknown, error?: Error) {
  vi.stubGlobal('crypto', webcrypto);
  const request = vi.fn(async () => { if (error) throw error; return result; });
  const adapter: WalletAdapter = {
    walletId: toWalletId('result-fixture'), name: 'Result fixture',
    getCapabilities: () => ['connect', 'submitTransaction', 'ledgerApi'],
    detectInstalled: async () => ({ installed: true }),
    connect: async () => ({ partyId: toPartyId('party::fixture'), session: { network: 'devnet' }, capabilities: ['connect', 'submitTransaction', 'ledgerApi'] }),
    submitTransaction: (_context, _session, params) => submitViaPrepareExecute({ request } as unknown as CIP0103Provider, params, { walletId: 'result-fixture', state: {} }),
    ledgerApi: vi.fn(async () => ({ response: '[]' })),
  };
  const data = new Map<string, string>();
  const client = createPartyLayer({ network: 'devnet', app: { name: 'Result fixture', origin: 'https://app.example' },
    adapters: [adapter], deferInitialization: true,
    storage: { get: async key => data.get(key) ?? null, set: async (key, value) => { data.set(key, value); }, remove: async key => { data.delete(key); }, clear: async () => { data.clear(); } },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ metadata: { registryVersion: '1', schemaVersion: '1', publishedAt: '2026-12-10T00:00:00Z', sequence: 1, channel: 'stable' }, wallets: [] });
  await client.connect({ walletId: adapter.walletId });
  return { client, adapter, request };
}

describe('explicit submit result status through the client and provider bridge', () => {
  it.each(['failed', 'rejected'])('reports %s once with original command correlation', async status => {
    const { client, request } = await fixture({ tx: { status, commandId: 'command' } });
    const sdkEvents: unknown[] = [], providerEvents: unknown[] = [];
    client.on('tx:status', event => { sdkEvents.push(event); });
    const provider = client.asProvider();
    provider.on('txChanged', event => { providerEvents.push(event); });
    await expect(provider.request({ method: 'prepareExecute', params: { commandId: 'command', commands: [] } })).rejects.toThrow(/Wallet reported/);
    expect(sdkEvents).toEqual([expect.objectContaining({ status: 'failed', raw: { commandId: 'command', status } })]);
    expect(providerEvents).toEqual([{ status: 'pending', commandId: 'command' }, { status: 'failed', commandId: 'command' }]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('leaves a lost wallet response unknown without retrying', async () => {
    const { client, request } = await fixture(undefined, Object.assign(new Error('Connection closed after dispatch'), { code: 4900 }));
    const events: unknown[] = [];
    const provider = client.asProvider();
    provider.on('txChanged', event => { events.push(event); });
    // A disconnect after dispatch proves nothing: -32002, never the raw 4900.
    await expect(provider.request({ method: 'prepareExecute', params: { commandId: 'command', commands: [] } }))
      .rejects.toMatchObject({ code: -32002 });
    expect(events).toEqual([{ status: 'pending', commandId: 'command' }]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('passes structured query and path parameters through client.ledgerApi', async () => {
    const { client, adapter } = await fixture(null);
    const params = { requestMethod: 'POST' as const, resource: '/v2/commands/completions',
      query: { limit: 100, stream_idle_timeout_ms: 500 }, path: { party: 'alice' }, body: { beginExclusive: 0 } };
    await client.ledgerApi(params);
    expect(adapter.ledgerApi).toHaveBeenCalledWith(expect.anything(), expect.anything(), params);
  });
});
