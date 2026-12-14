// @vitest-environment jsdom
/**
 * What the wallet pushed for a command outweighs a definite-looking answer
 * that follows it, and an error without a verdict after the request reached
 * the wallet is an unknown outcome on every surface.
 *
 * - The wallet pushed `committed` with a Canton update id, then the call
 *   failed (4001, -32003): the command committed, so the answer is
 *   SUBMISSION_OUTCOME_UNKNOWN carrying that update id, and the pushed
 *   `committed` stays the only terminal status.
 * - The wallet pushed `signed`, then refused (4001), lost the session (4100)
 *   or disconnected (4900): unknown, no terminal status, and the id is not
 *   recorded as "not committed".
 * - A network drop or timeout after dispatch: unknown on
 *   `client.submitTransaction` and -32002 on `asProvider()`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, OfficialProviderAdapter, StorageAdapter } from '@partylayer/core';
import { WalletNotFoundError, toWalletId } from '@partylayer/core';
import { createPartyLayer } from './client';
import type { TxStatusEvent } from './events';

const UPDATE = '1220' + 'ab'.repeat(32);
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

const rpcError = (code: number, message: string) => Object.assign(new Error(message), { code });

async function fixture() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const push = (event: Record<string, unknown>) => { for (const listener of listeners.get('txChanged') ?? []) listener(event); };
  const submit = vi.fn<[Record<string, unknown>], Promise<unknown>>();
  const other = vi.fn<[string], void>();
  const provider: CIP0103Provider = {
    request: (async ({ method, params }: { method: string; params?: Record<string, unknown> }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
      if (method === 'getPrimaryAccount') return { partyId: 'party::alice', networkId: 'canton:da-devnet', primary: true };
      if (method === 'getActiveNetwork') return { networkId: 'canton:da-devnet' };
      if (method === 'prepareExecuteAndWait') return submit(params ?? {});
      other(method);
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
  const source: OfficialProviderAdapter = {
    providerId: 'progress-test', name: 'Progress Test', type: 'browser',
    detect: async () => true, provider: () => provider, restore: async () => provider,
  };
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Progress fixture', origin: 'https://dapp.test' },
    adapters: [source],
    storage: storage(),
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  await client.connect({ walletId: toWalletId('progress-test') });
  const events: TxStatusEvent[] = [];
  client.on('tx:status', (event) => { events.push(event as TxStatusEvent); });
  const terminal = () => events.filter((event) => ['committed', 'failed', 'rejected'].includes(event.status))
    .map((event) => [event.status, event.commandId]);
  return { client, submit, push, terminal, other };
}

const tx = (commandId: string) => ({ signedTx: { commandId, commands: [] } });
const viaProvider = (client: ReturnType<typeof createPartyLayer>, commandId: string) =>
  client.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId, commands: [] } });

describe('a wallet answer after it pushed a commit', () => {
  it.each([
    ['a refusal (4001)', () => rpcError(4001, 'User rejected')],
    ['a ledger rejection (-32003)', () => rpcError(-32003, 'Transaction rejected')],
  ])('keeps %s after a pushed commit unknown, with the pushed update id', async (_name, failure) => {
    const { client, submit, push, terminal } = await fixture();
    submit.mockImplementationOnce(async (params) => {
      push({ status: 'executed', commandId: params.commandId, payload: { updateId: UPDATE, completionOffset: 3 } });
      throw failure();
    });
    await expect(client.submitTransaction(tx('c1'))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'c1', updateId: UPDATE, reason: 'wallet_reported_commit' },
    });
    expect(terminal()).toEqual([['committed', 'c1']]);
    // The id may have committed: a later refusal of it stays unknown too.
    submit.mockRejectedValueOnce(rpcError(4001, 'User rejected'));
    await expect(client.submitTransaction(tx('c1'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(terminal()).toEqual([['committed', 'c1']]);
  });

  it('keeps the same answer unknown on asProvider()', async () => {
    const { client, submit, push, terminal } = await fixture();
    submit.mockImplementationOnce(async (params) => {
      push({ status: 'executed', commandId: params.commandId, payload: { updateId: UPDATE, completionOffset: 3 } });
      throw rpcError(-32003, 'Transaction rejected');
    });
    await expect(viaProvider(client, 'p1')).rejects.toMatchObject({ code: -32002 });
    expect(terminal()).toEqual([['committed', 'p1']]);
  });
});

describe('a wallet answer after it pushed signed', () => {
  it.each([
    ['a refusal (4001)', 4001],
    ['an unauthorized session (4100)', 4100],
    ['a disconnect (4900)', 4900],
  ])('keeps %s after signing unknown, with no terminal status', async (_name, code) => {
    const { client, submit, push, terminal } = await fixture();
    submit.mockImplementationOnce(async (params) => {
      push({ status: 'pending', commandId: params.commandId });
      push({ status: 'signed', commandId: params.commandId });
      throw rpcError(code, 'ended after signing');
    });
    await expect(client.submitTransaction(tx('s1'))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 's1' },
    });
    expect(terminal()).toEqual([]);
    // A disconnect or an unauthorized answer also ends the session, so there is
    // no retry to check.
    if (code === 4900 || code === 4100) return;
    // Not recorded as "not committed": a refusal of a retry stays unknown.
    submit.mockRejectedValueOnce(rpcError(4001, 'User rejected'));
    await expect(client.submitTransaction(tx('s1'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });

  it('keeps a refusal after signing unknown on asProvider()', async () => {
    const { client, submit, push, terminal } = await fixture();
    submit.mockImplementationOnce(async (params) => {
      push({ status: 'signed', commandId: params.commandId });
      throw rpcError(4001, 'User rejected');
    });
    await expect(viaProvider(client, 's2')).rejects.toMatchObject({ code: -32002 });
    expect(terminal()).toEqual([]);
  });

  it('still reports the wallet\'s own -32003 after signing as failed', async () => {
    const { client, submit, push, terminal } = await fixture();
    submit.mockImplementationOnce(async (params) => {
      push({ status: 'signed', commandId: params.commandId });
      throw rpcError(-32003, 'Transaction rejected');
    });
    await expect(client.submitTransaction(tx('s3'))).rejects.toMatchObject({ details: { transactionStatus: 'failed' } });
    expect(terminal()).toEqual([['failed', 's3']]);
  });

  it('keeps a refusal before signing definite', async () => {
    const { client, submit, push, terminal } = await fixture();
    submit.mockImplementationOnce(async (params) => {
      push({ status: 'pending', commandId: params.commandId });
      throw rpcError(4001, 'User rejected');
    });
    await expect(client.submitTransaction(tx('s4'))).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(terminal()).toEqual([['rejected', 's4']]);
  });
});

describe('an error without a verdict after dispatch', () => {
  it.each([
    ['a network drop', () => new TypeError('Failed to fetch')],
    ['a wallet timeout', () => new Error('Request timed out')],
    ['an uncoded wallet error', () => new Error('socket hang up')],
  ])('reports %s as SUBMISSION_OUTCOME_UNKNOWN on client.submitTransaction', async (_name, failure) => {
    const { client, submit, terminal } = await fixture();
    submit.mockRejectedValueOnce(failure());
    await expect(client.submitTransaction(tx('d1'))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'd1' },
    });
    expect(terminal()).toEqual([]);
  });

  it('reports a network drop as -32002 on asProvider()', async () => {
    const { client, submit } = await fixture();
    submit.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(viaProvider(client, 'd2')).rejects.toMatchObject({ code: -32002 });
  });

  it('keeps the wallet\'s definite invalid-params answer definite', async () => {
    const { client, submit } = await fixture();
    submit.mockRejectedValueOnce(rpcError(-32602, 'Invalid params'));
    const error = await client.submitTransaction(tx('d3')).catch((caught) => caught);
    expect(error.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it('keeps a payload rejected before dispatch definite', async () => {
    const { client, submit } = await fixture();
    const error = await client.submitTransaction({ signedTx: 'not an object' } as never).catch((caught) => caught);
    expect(error.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('writes outside CIP-0103 on asProvider()', () => {
  it.each(['executeTransaction', 'signTransaction', 'prepareTransaction'])('refuses %s before it reaches a native wallet', async (method) => {
    const { client, other } = await fixture();
    await expect(client.asProvider().request({ method, params: { commandId: 'x' } })).rejects.toMatchObject({ code: 4200 });
    expect(other).not.toHaveBeenCalledWith(method);
  });
});
