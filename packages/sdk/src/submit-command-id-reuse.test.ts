// @vitest-environment jsdom
/**
 * A command id is never a double-spend hazard within one client.
 *
 * - A second submit of a command id whose first call has not answered is
 *   refused before anything is sent, as SUBMISSION_OUTCOME_UNKNOWN.
 * - A definite refusal of a command id this client already handed to the wallet
 *   (for example -32602 "Command ID was already used", or a duplicate the
 *   ledger rejects as -32003) is SUBMISSION_OUTCOME_UNKNOWN, never a failure:
 *   the earlier submission may have committed, and a definite failure invites
 *   a resubmit under a new command id.
 *
 * Both through `client.submitTransaction` and through `asProvider()`'s native
 * `prepareExecuteAndWait`, on a generic stub provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, OfficialProviderAdapter, StorageAdapter } from '@partylayer/core';
import { UserRejectedError, WalletNotFoundError, toWalletId } from '@partylayer/core';
import { createPartyLayer } from './client';
import { DispatchedCommands } from './dispatched-commands';
import type { TxStatusEvent } from './events';

const UPDATE = '1220' + 'ef'.repeat(32);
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
const executed = (commandId: string) => ({ tx: { status: 'executed', commandId, payload: { updateId: UPDATE, completionOffset: 1 } } });

async function fixture() {
  const submit = vi.fn<[Record<string, unknown>], Promise<unknown>>(async (params) => executed(String(params.commandId)));
  const provider: CIP0103Provider = {
    request: (async ({ method, params }: { method: string; params?: Record<string, unknown> }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
      if (method === 'getPrimaryAccount') return { partyId: 'party::alice', networkId: 'canton:da-devnet', primary: true };
      if (method === 'getActiveNetwork') return { networkId: 'canton:da-devnet' };
      if (method === 'prepareExecuteAndWait') return submit(params ?? {});
      return null;
    }) as CIP0103Provider['request'],
    on: () => provider,
    removeListener: () => provider,
    emit: () => false,
  };
  const source: OfficialProviderAdapter = {
    providerId: 'reuse-test', name: 'Reuse Test', type: 'browser',
    detect: async () => true, provider: () => provider, restore: async () => provider,
  };
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Reuse fixture', origin: 'https://dapp.test' },
    adapters: [source],
    storage: storage(),
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  await client.connect({ walletId: toWalletId('reuse-test') });
  const events: TxStatusEvent[] = [];
  client.on('tx:status', (event) => { events.push(event as TxStatusEvent); });
  const terminal = () => events.filter((event) => ['committed', 'failed', 'rejected'].includes(event.status));
  return { client, submit, events, terminal };
}

const tx = (commandId: string) => ({ signedTx: { commandId, commands: [] } });

describe('client.submitTransaction: command id reuse', () => {
  it('refuses a second submit of a command id still in flight, before dispatch', async () => {
    const { client, submit, terminal } = await fixture();
    let finish!: () => void;
    submit.mockImplementationOnce((params) => new Promise((resolve) => { finish = () => resolve(executed(String(params.commandId))); }));
    const first = client.submitTransaction(tx('twice'));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await expect(client.submitTransaction(tx('twice'))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'twice', reason: 'command_in_flight' },
    });
    expect(submit).toHaveBeenCalledTimes(1);
    finish();
    await expect(first).resolves.toMatchObject({ commandId: 'twice', updateId: UPDATE });
    expect(terminal().map((event) => [event.status, event.commandId])).toEqual([['committed', 'twice']]);
  });

  it('reports a wallet refusal of an id this client already submitted as unknown, never failed', async () => {
    const { client, submit, terminal } = await fixture();
    submit.mockRejectedValueOnce(rpcError(-32603, 'Internal error'));
    await expect(client.submitTransaction(tx('used'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    submit.mockRejectedValueOnce(rpcError(-32602, 'Command ID was already used in this provider session'));
    await expect(client.submitTransaction(tx('used'))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'used', reason: 'command_id_already_submitted' },
    });
    expect(terminal()).toEqual([]);
  });

  it('keeps a duplicate the ledger rejects (-32003) after an accepted submission unknown', async () => {
    const { client, submit, terminal } = await fixture();
    submit.mockResolvedValueOnce(null);
    await client.submitTransaction(tx('acked'));
    submit.mockRejectedValueOnce(rpcError(-32003, 'Transaction rejected'));
    await expect(client.submitTransaction(tx('acked'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    await expect(client.submitTransaction(tx('acked'))).resolves.toMatchObject({ updateId: UPDATE });
    // The user declining a later approval proves nothing about the earlier one either.
    submit.mockRejectedValueOnce(rpcError(4001, 'User rejected'));
    await expect(client.submitTransaction(tx('acked'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(terminal().map((event) => event.status)).toEqual(['committed']);
  });

  it('keeps definite answers definite for an id the wallet proved did not commit, or never received', async () => {
    const { client, submit, terminal } = await fixture();
    submit.mockRejectedValueOnce(rpcError(4001, 'User rejected'));
    await expect(client.submitTransaction(tx('declined'))).rejects.toMatchObject({ code: 'USER_REJECTED' });
    submit.mockRejectedValueOnce(rpcError(4001, 'User rejected'));
    await expect(client.submitTransaction(tx('declined'))).rejects.toMatchObject({ code: 'USER_REJECTED' });
    submit.mockRejectedValueOnce(rpcError(-32602, 'Invalid params'));
    const fresh = await client.submitTransaction(tx('fresh')).catch((error) => error);
    expect(fresh.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(terminal().map((event) => event.status)).toEqual(['rejected', 'rejected']);
  });
});

describe('asProvider native prepareExecuteAndWait: command id reuse', () => {
  it('refuses an in-flight duplicate with -32002 before dispatch', async () => {
    const { client, submit } = await fixture();
    const provider = client.asProvider();
    let finish!: () => void;
    submit.mockImplementationOnce((params) => new Promise((resolve) => { finish = () => resolve(executed(String(params.commandId))); }));
    const first = provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'native-twice', commands: [] } });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await expect(provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'native-twice', commands: [] } }))
      .rejects.toMatchObject({ code: -32002 });
    // The same id through the client is refused too.
    await expect(client.submitTransaction(tx('native-twice'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(submit).toHaveBeenCalledTimes(1);
    finish();
    await expect(first).resolves.toEqual(executed('native-twice'));
  });

  it('turns a definite refusal of an already submitted id into -32002 with no terminal status', async () => {
    const { client, submit, terminal } = await fixture();
    const provider = client.asProvider();
    submit.mockResolvedValueOnce(null);
    await provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'native-used', commands: [] } });
    submit.mockRejectedValueOnce(rpcError(-32003, 'Transaction rejected'));
    await expect(provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'native-used', commands: [] } }))
      .rejects.toMatchObject({ code: -32002 });
    expect(terminal()).toEqual([]);
  });

  it('keeps a definite refusal of a fresh id definite', async () => {
    const { client, submit, terminal } = await fixture();
    submit.mockRejectedValueOnce(rpcError(-32003, 'Transaction rejected'));
    await expect(client.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId: 'native-fresh', commands: [] } }))
      .rejects.toMatchObject({ code: -32003 });
    expect(terminal().map((event) => event.status)).toEqual(['failed']);
  });
});

describe('DispatchedCommands', () => {
  it('stays bounded, forgetting the oldest settled id and never one in flight', () => {
    const commands = new DispatchedCommands();
    const held = commands.begin('held', 'w')!;
    for (let index = 0; index < 300; index += 1) commands.begin(`id-${index}`, 'w')!.accepted();
    expect(() => commands.assertNotInFlight('held', 'w')).toThrow(/still waiting/);
    // id-0 was forgotten: a refusal of it is no longer converted.
    const again = commands.begin('id-0', 'w')!;
    expect(again.dispatchedBefore).toBe(false);
    expect(commands.begin('id-299', 'w')!.dispatchedBefore).toBe(true);
    held.accepted();
    expect(() => commands.assertNotInFlight('held', 'w')).not.toThrow();
  });

  it('forgets ids proven not committed before ids that may have committed', () => {
    const commands = new DispatchedCommands();
    commands.begin('maybe', 'w')!.accepted();
    for (let index = 0; index < 300; index += 1) {
      commands.begin(`refused-${index}`, 'w')!.failed(new UserRejectedError('submitTransaction'), null);
    }
    expect(commands.begin('maybe', 'w')!.dispatchedBefore).toBe(true);
  });

  it('marks an id reused only once it is dispatched again after it may have committed', () => {
    const commands = new DispatchedCommands();
    commands.begin('a', 'w')!.failed(new UserRejectedError('submitTransaction'), null);
    commands.begin('a', 'w')!.accepted();
    expect(commands.reused('a')).toBe(false);
    commands.begin('a', 'w');
    expect(commands.reused('a')).toBe(true);
  });
});
