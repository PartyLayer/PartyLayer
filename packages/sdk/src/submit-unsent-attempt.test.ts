import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import {
  TransportError, toPartyId, toWalletId, WalletNotFoundError, type SignedTransaction, type TxReceipt, type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer } from './native';

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach(client => client.destroy()); vi.unstubAllGlobals(); });

const UPDATE_ID = `1220${'a'.repeat(64)}`;

/**
 * Two submissions. A second one of the same command id while the first is
 * still waiting is refused before dispatch. One that fails before sending anything
 * (an error that, like Loop's preparation errors and a remote wallet's
 * refusal, names no command). That proves only that the second call sent
 * nothing: the first may still commit, and its commit must be reported.
 */
async function fixture() {
  vi.stubGlobal('crypto', webcrypto);
  let finishFirst!: (receipt: TxReceipt) => void;
  let calls = 0;
  const adapter: WalletAdapter = {
    walletId: toWalletId('unsent-fixture'), name: 'Unsent fixture',
    getCapabilities: () => ['connect', 'submitTransaction'],
    detectInstalled: async () => ({ installed: true }),
    connect: async () => ({ partyId: toPartyId('party::fixture'), session: { network: 'devnet' }, capabilities: ['connect', 'submitTransaction'] }),
    submitTransaction: async () => {
      calls += 1;
      if (calls === 1) return new Promise<TxReceipt>(resolve => { finishFirst = resolve; });
      throw new TransportError('Wallet session check failed before sending', undefined, {
        stage: 'prepare', submitted: false, walletId: 'unsent-fixture',
      });
    },
  };
  const data = new Map<string, string>();
  const client = createPartyLayer({ network: 'devnet', app: { name: 'Unsent fixture', origin: 'https://app.example' },
    adapters: [adapter], deferInitialization: true,
    storage: { get: async key => data.get(key) ?? null, set: async (key, value) => { data.set(key, value); }, remove: async key => { data.delete(key); }, clear: async () => { data.clear(); } },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ metadata: { registryVersion: '1', schemaVersion: '1', publishedAt: '2026-12-10T00:00:00Z', sequence: 1, channel: 'stable' }, wallets: [] });
  await client.connect({ walletId: adapter.walletId });
  return { client, finishFirst: (receipt: TxReceipt) => finishFirst(receipt) };
}

describe('a submission that sent nothing', () => {
  it('never marks the command terminal, so another attempt’s commit is still reported', async () => {
    const { client, finishFirst } = await fixture();
    const events: Array<{ status: string; commandId?: string; updateId?: string }> = [];
    client.on('tx:status', event => { events.push(event); });
    const signedTx = { commandId: 'cmd-1' } as unknown as SignedTransaction;

    const first = client.submitTransaction({ signedTx });
    await Promise.resolve();
    // A second submit of cmd-1 while the first is still waiting is refused
    // before it reaches the wallet: the first may still commit.
    await expect(client.submitTransaction({ signedTx })).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-1' },
    });
    expect(events).toEqual([]);
    // An attempt that sent nothing is reported, but without claiming its command.
    const other = { commandId: 'cmd-2' } as unknown as SignedTransaction;
    await expect(client.submitTransaction({ signedTx: other })).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
    expect(events).toEqual([expect.objectContaining({ status: 'failed' })]);
    expect(events[0].commandId).toBeUndefined();

    finishFirst({ transactionHash: UPDATE_ID, updateId: UPDATE_ID, commandId: 'cmd-1', submittedAt: 1 } as unknown as TxReceipt);
    await first;
    expect(events.at(-1)).toMatchObject({ status: 'committed', commandId: 'cmd-1', updateId: UPDATE_ID });
  });
});
