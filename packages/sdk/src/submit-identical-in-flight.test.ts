/**
 * A double click is never two payments, and `tx:status` only moves forward.
 *
 * - A submission without a command id cannot be guarded or reconciled by id:
 *   an identical one while the first still waits is refused before it is sent.
 * - A second identical typed transfer while the first waits is refused too.
 * - A wallet that reports `pending` / `submitted` again after the client
 *   reported a later status does not move a listener backwards.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { SessionExpiredError, toPartyId, toWalletId, WalletNotFoundError, type TransferResult, type TxReceipt, type WalletAdapter } from '@partylayer/core';
import { createPartyLayer } from './native';
import type { TxStatusEvent } from './events';

const UPDATE = '1220' + 'cd'.repeat(32);
const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach((client) => client.destroy()); vi.unstubAllGlobals(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function fixture(adapterPart: Partial<WalletAdapter>) {
  vi.stubGlobal('crypto', webcrypto);
  const handlers = new Set<(payload: unknown) => void>();
  const fire = (payload: unknown) => handlers.forEach((handler) => handler(payload));
  const adapter: WalletAdapter = {
    walletId: toWalletId('double-fixture'), name: 'Double fixture',
    getCapabilities: () => ['connect', 'submitTransaction', 'transfer'],
    detectInstalled: async () => ({ installed: true }),
    connect: async () => ({ partyId: toPartyId('party::fixture'), session: { network: 'devnet' }, capabilities: ['connect', 'submitTransaction', 'transfer'] }),
    disconnect: async () => {},
    on: (event, handler) => {
      if (event !== 'txStatus') return () => {};
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    ...adapterPart,
  };
  const data = new Map<string, string>();
  const client = createPartyLayer({ network: 'devnet', app: { name: 'Double fixture', origin: 'https://app.example' },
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
  return { client, events, fire };
}

describe('identical requests in flight', () => {
  it('refuses an identical submission without a command id while the first waits', async () => {
    const answer = deferred<TxReceipt>();
    const submit = vi.fn(() => answer.promise);
    const { client } = await fixture({ submitTransaction: submit });
    const payload = { signedTx: { commands: [{ CreateCommand: { templateId: '#p:M:T', createArguments: { a: 1, b: 2 } } }] } };
    const first = client.submitTransaction(payload);
    // The same content with keys in another order is the same request.
    const reordered = { signedTx: { commands: [{ CreateCommand: { createArguments: { b: 2, a: 1 }, templateId: '#p:M:T' } }] } };
    await expect(client.submitTransaction(reordered)).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { reason: 'identical_request_in_flight' },
    });
    expect(submit).toHaveBeenCalledTimes(1);
    answer.resolve({ submittedAt: 1, updateId: UPDATE });
    await first;
    // Once it answered, a new submission is sent.
    submit.mockResolvedValueOnce({ submittedAt: 2 });
    await client.submitTransaction(payload);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('refuses an identical typed transfer while the first waits', async () => {
    const answer = deferred<TransferResult>();
    const transfer = vi.fn(() => answer.promise);
    const { client } = await fixture({ requestTransfer: transfer });
    const intent = { receiver: 'party::bob', amount: '5', instrumentId: { admin: 'party::admin', id: 'Amulet' } };
    const first = client.requestTransfer(intent as never);
    await expect(client.requestTransfer(intent as never)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(transfer).toHaveBeenCalledTimes(1);
    answer.resolve({ updateId: UPDATE, commandId: 't1', partyId: toPartyId('party::fixture') } as TransferResult);
    await first;
  });
});

describe('tx:status only moves forward', () => {
  it('does not report pending or submitted again after a later status', async () => {
    const answer = deferred<TxReceipt>();
    const { client, events, fire } = await fixture({ submitTransaction: () => answer.promise });
    const submitting = client.submitTransaction({ signedTx: { commandId: 'm1', commands: [] } });
    fire({ status: 'pending', commandId: 'm1' });
    fire({ status: 'signed', commandId: 'm1' });
    fire({ status: 'pending', commandId: 'm1' });
    fire({ status: 'signed', commandId: 'm1' });
    answer.resolve({ submittedAt: 1, commandId: 'm1' });
    await submitting;
    fire({ status: 'committed', commandId: 'm1', updateId: UPDATE });
    expect(events.map((event) => event.status)).toEqual(['pending', 'submitted', 'committed']);
  });
});

describe('a message signature that outlives its session', () => {
  it('is refused when the wallet ended the session while signing, even without expectedSessionId', async () => {
    let expire!: () => void;
    const answer = deferred<{ signature: string }>();
    const { client } = await fixture({
      getCapabilities: () => ['connect', 'signMessage'],
      signMessage: (async () => answer.promise) as never,
      on: (event, handler) => {
        if (event === 'sessionExpired') expire = () => handler({ reason: 'account changed' });
        return () => {};
      },
    });
    const signing = client.signMessage({ message: 'hello' });
    await Promise.resolve();
    expire();
    answer.resolve({ signature: 'c2lnbmF0dXJl' });
    await expect(signing).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });
});

describe('a wallet that no longer accepts the session', () => {
  const unauthorized = () => Object.assign(new Error('Unauthorized'), { code: 4100 });

  it.each([
    ['submitTransaction', (client: ReturnType<typeof createPartyLayer>) => client.submitTransaction({ signedTx: { commandId: 'e1', commands: [] } }), 'SESSION_EXPIRED'],
    ['signMessage', (client: ReturnType<typeof createPartyLayer>) => client.signMessage({ message: 'hi' }), 'SESSION_EXPIRED'],
  ])('ends the session once when %s is refused with 4100, and releases the wallet connection', async (_name, call, code) => {
    const disconnect = vi.fn(async () => {});
    const { client } = await fixture({
      disconnect,
      getCapabilities: () => ['connect', 'submitTransaction', 'signMessage', 'ledgerApi'],
      submitTransaction: async () => { throw unauthorized(); },
      signMessage: (async () => { throw unauthorized(); }) as never,
      ledgerApi: async () => { throw unauthorized(); },
    });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await expect(call(client)).rejects.toMatchObject({ code });
    expect(expired).toHaveBeenCalledOnce();
    // The wallet's side of the dead session (a pairing, an owner) is released too.
    await vi.waitFor(() => expect(disconnect).toHaveBeenCalledOnce());
    // Later calls fail as "not connected", typed, not on a dead session.
    await expect(client.submitTransaction({ signedTx: { commandId: 'e2', commands: [] } }))
      .rejects.toMatchObject({ code: 'SESSION_EXPIRED', details: { reason: 'no_active_session' } });
  });

  it('keeps the session when a ledgerApi read is refused with 4100: a scope refusal, not a lost session', async () => {
    const { client } = await fixture({
      getCapabilities: () => ['connect', 'submitTransaction', 'ledgerApi'],
      ledgerApi: async () => { throw Object.assign(new Error('Out of scope'), { code: 4100 }); },
    });
    const expired = vi.fn();
    client.on('session:expired', expired);
    const error = await client.ledgerApi({ requestMethod: 'GET', resource: '/v2/out-of-scope' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ details: expect.objectContaining({ walletRpcCode: 4100 }) });
    expect(expired).not.toHaveBeenCalled();
    expect(await client.getActiveSession()).not.toBeNull();
  });

  it('keeps the session when an adapter reports a ledgerApi 4100 already mapped to SESSION_EXPIRED', async () => {
    const mapped = new SessionExpiredError(undefined, { details: { rpcCode: 4100 } });
    const { client } = await fixture({
      getCapabilities: () => ['connect', 'ledgerApi'],
      ledgerApi: async () => { throw mapped; },
    });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await expect(client.ledgerApi({ requestMethod: 'GET', resource: '/v2/x' })).rejects.toBe(mapped);
    expect(expired).not.toHaveBeenCalled();
  });

  it('ends the session when a ledgerApi call reports the session over without a 4100', async () => {
    const { client } = await fixture({
      getCapabilities: () => ['connect', 'ledgerApi'],
      ledgerApi: async () => { throw new SessionExpiredError(); },
    });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await expect(client.ledgerApi({ requestMethod: 'GET', resource: '/v2/x' })).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(expired).toHaveBeenCalledOnce();
  });

  it('keeps a 4100 after signing an unknown outcome for the call, and still ends the session', async () => {
    const { client, fire } = await fixture({
      submitTransaction: async () => {
        fire({ status: 'signed', commandId: 'e3' });
        throw unauthorized();
      },
    });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await expect(client.submitTransaction({ signedTx: { commandId: 'e3', commands: [] } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'e3' } });
    expect(expired).toHaveBeenCalledOnce();
  });
});
