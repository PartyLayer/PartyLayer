/**
 * One command, one terminal `tx:status`, and never a receipt for another
 * command.
 *
 * Wallets often answer without naming the command: Loop pushes `failed` for
 * the command and then throws a bare 4001; Console pushes `executed` and then
 * returns only `{ submittedAt }`. The client knows which command it submitted,
 * so it reports under that id, and a wallet's earlier terminal report is
 * never followed by a second terminal one or by a downgrade to `submitted`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { toPartyId, toWalletId, WalletNotFoundError, type TxReceipt, type WalletAdapter } from '@partylayer/core';
import { createPartyLayer } from './native';
import type { TxStatusEvent } from './events';

const UPDATE = '1220' + 'ab'.repeat(32);
const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach((client) => client.destroy()); vi.unstubAllGlobals(); });

async function fixture(submit: (fire: (payload: unknown) => void) => Promise<TxReceipt>) {
  vi.stubGlobal('crypto', webcrypto);
  const handlers = new Set<(payload: unknown) => void>();
  const fire = (payload: unknown) => handlers.forEach((handler) => handler(payload));
  const adapter: WalletAdapter = {
    walletId: toWalletId('status-fixture'), name: 'Status fixture',
    getCapabilities: () => ['connect', 'submitTransaction'],
    detectInstalled: async () => ({ installed: true }),
    connect: async () => ({ partyId: toPartyId('party::fixture'), session: { network: 'devnet' }, capabilities: ['connect', 'submitTransaction'] }),
    disconnect: async () => {},
    submitTransaction: async () => submit(fire),
    on: (event, handler) => {
      if (event !== 'txStatus') return () => {};
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const data = new Map<string, string>();
  const client = createPartyLayer({ network: 'devnet', app: { name: 'Status fixture', origin: 'https://app.example' },
    adapters: [adapter], deferInitialization: true,
    storage: { get: async (key) => data.get(key) ?? null, set: async (key, value) => { data.set(key, value); }, remove: async (key) => { data.delete(key); }, clear: async () => { data.clear(); } },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ metadata: { registryVersion: '1', schemaVersion: '1', publishedAt: '2026-12-10T00:00:00Z', sequence: 1, channel: 'stable' }, wallets: [] });
  await client.connect({ walletId: adapter.walletId });
  const events: TxStatusEvent[] = [];
  client.on('tx:status', (event) => { events.push(event as TxStatusEvent); });
  return { client, events };
}

const statuses = (events: TxStatusEvent[]) => events.map((event) => [event.status, event.commandId ?? null]);

describe('client.submitTransaction tx:status correlation', () => {
  it('does not add a second terminal status when the wallet error names no command', async () => {
    const { client, events } = await fixture(async (fire) => {
      fire({ status: 'failed', commandId: 'c1' });
      throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    });
    await expect(client.submitTransaction({ signedTx: { commandId: 'c1', commands: [] } })).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(statuses(events)).toEqual([['failed', 'c1']]);
  });

  it('never follows a wallet-reported commit with submitted when the receipt names no command', async () => {
    const { client, events } = await fixture(async (fire) => {
      fire({ status: 'executed', commandId: 'c1', payload: { updateId: UPDATE } });
      return { submittedAt: 1 } as TxReceipt;
    });
    const receipt = await client.submitTransaction({ signedTx: { commandId: 'c1', commands: [] } });
    expect(statuses(events)).toEqual([['committed', 'c1']]);
    // The receipt is the submitted command's, reported under its id.
    expect(receipt.commandId).toBe('c1');
  });

  it('reports a bare acknowledgement as submitted under the submitted command id', async () => {
    const { client, events } = await fixture(async () => ({ submittedAt: 1 } as TxReceipt));
    await client.submitTransaction({ signedTx: { commandId: 'c1', commands: [] } }, { requestCommandId: 'app-1' });
    expect(events).toEqual([expect.objectContaining({ status: 'submitted', commandId: 'c1', requestCommandId: 'app-1' })]);
  });

  it('uses requestCommandId to keep the report single when the payload carries no command id', async () => {
    const { client, events } = await fixture(async (fire) => {
      fire({ status: 'failed', commandId: 'app-1' });
      throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    });
    await expect(client.submitTransaction({ signedTx: { opaque: true } }, { requestCommandId: 'app-1' })).rejects.toThrow();
    expect(statuses(events)).toEqual([['failed', 'app-1']]);
  });

  it('refuses a receipt that names another command instead of reporting it committed', async () => {
    const { client, events } = await fixture(async () => ({
      submittedAt: 1, commandId: 'someone-else', updateId: UPDATE, transactionHash: UPDATE,
    } as TxReceipt));
    await expect(client.submitTransaction({ signedTx: { commandId: 'c1', commands: [] } })).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
      details: { commandId: 'c1', reportedCommandId: 'someone-else', updateId: UPDATE },
    });
    expect(events.filter((event) => event.status === 'committed')).toEqual([]);
  });

  it('still reports a matching receipt as committed', async () => {
    const { client, events } = await fixture(async () => ({ submittedAt: 1, commandId: 'c1', updateId: UPDATE } as TxReceipt));
    await expect(client.submitTransaction({ signedTx: { commandId: 'c1' } })).resolves.toMatchObject({ commandId: 'c1', updateId: UPDATE });
    expect(statuses(events)).toEqual([['committed', 'c1']]);
  });

  // A pushed failure naming no command cannot be tied to any submission: it
  // must not show a failure next to the command that committed.
  it('never reports a wallet failure that names no command', async () => {
    const { client, events } = await fixture(async (fire) => {
      fire({ status: 'failed' });
      fire({ status: 'committed', commandId: 'c2', updateId: UPDATE });
      return { submittedAt: 1, commandId: 'c2', updateId: UPDATE };
    });
    await client.submitTransaction({ signedTx: { commandId: 'c2', commands: [] } });
    expect(statuses(events)).toEqual([['committed', 'c2']]);
  });
});
