// @vitest-environment jsdom
/**
 * The submit call's own answer wins over a `failed` / `rejected` the wallet
 * pushes for the same command while the call is still running.
 *
 * Without it, the pushed status became the command's only terminal
 * `tx:status`, and the call's more precise answer (the user's refusal) was
 * dropped as a duplicate. A call that ends without a verdict of its own still
 * lets the pushed status through, and other commands' statuses are never held.
 * A failure pushed for a command id this client dispatched again after it may
 * have committed never ends the command, on any path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, OfficialProviderAdapter, StorageAdapter, TxReceipt } from '@partylayer/core';
import { WalletNotFoundError, toWalletId } from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericAnnounceAdapter } from './announce-adapter';
import { GenericDiscoveryAdapter } from './discovery-adapter';
import { bridgeInflight } from './inflight-tx';
import type { TxStatusEvent } from './events';

const UPDATE = '1220' + 'cd'.repeat(32);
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

type Submit = (emit: (event: unknown) => void) => Promise<unknown>;

function eventProvider(submit: Submit): CIP0103Provider {
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const emit = (event: unknown) => listeners.get('txChanged')?.forEach((listener) => listener(event));
  const provider: CIP0103Provider = {
    request: (async ({ method }: { method: string }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
      if (method === 'getPrimaryAccount') return { partyId: 'party::alice', networkId: 'canton:da-devnet', primary: true };
      if (method === 'getActiveNetwork') return { networkId: 'canton:da-devnet' };
      if (method === 'prepareExecuteAndWait') return submit(emit);
      return null;
    }) as CIP0103Provider['request'],
    on: (name, listener) => {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);
      return provider;
    },
    removeListener: (name, listener) => { listeners.get(name)?.delete(listener); return provider; },
    emit: (name, value) => { listeners.get(name)?.forEach((listener) => listener(value)); return true; },
  };
  return provider;
}

async function connectedClient(
  submit: Submit, transfer?: (emit: (event: unknown) => void) => Promise<unknown>, bridge: 'discovery' | 'announce' = 'discovery',
) {
  const provider = eventProvider(submit);
  const emit = (event: unknown) => provider.emit('txChanged', event);
  const source: OfficialProviderAdapter = {
    providerId: 'inflight-test', name: 'Inflight Test', type: 'browser',
    detect: async () => true, provider: () => provider, restore: async () => provider,
    ...(transfer ? { requestTransfer: async () => transfer(emit) as never } : {}),
  };
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Inflight fixture', origin: 'https://dapp.test' },
    adapters: [bridge === 'discovery'
      ? new GenericDiscoveryAdapter({ official: source })
      : new GenericAnnounceAdapter({ announceId: 'inflight-test', provider, walletId: toWalletId('inflight-test') })],
    storage: storage(),
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  await client.connect({ walletId: toWalletId('inflight-test') });
  const events: TxStatusEvent[] = [];
  client.on('tx:status', (event) => { events.push(event as TxStatusEvent); });
  return { client, events };
}

const statuses = (events: TxStatusEvent[]) => events.map((event) => [event.status, event.commandId ?? null]);
const submit = { signedTx: { commandId: 'c1', commands: [] } };

describe('discovery bridge: the call answers for a command it is submitting', () => {
  it('reports the user refusal once when the wallet pushed failed first', async () => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    });
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(statuses(events)).toEqual([['rejected', 'c1']]);
  });

  it('reports a definite -32003 as failed once', async () => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'rejected', commandId: 'c1' });
      throw Object.assign(new Error('Transaction rejected'), { code: -32003 });
    });
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ details: { transactionStatus: 'failed' } });
    expect(statuses(events)).toEqual([['failed', 'c1']]);
  });

  it('lets another command\'s failure through at once', async () => {
    let seenDuringCall: unknown[] = [];
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'other' });
      seenDuringCall = statuses(events);
      return { tx: { status: 'executed', commandId: 'c1', payload: { updateId: UPDATE, completionOffset: 3 } } };
    });
    await client.submitTransaction(submit);
    expect(seenDuringCall).toEqual([['failed', 'other']]);
    expect(statuses(events)).toEqual([['failed', 'other'], ['committed', 'c1']]);
  });

  it('keeps a committed receipt over a pushed failure', async () => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      return { tx: { status: 'executed', commandId: 'c1', payload: { updateId: UPDATE, completionOffset: 3 } } };
    });
    await expect(client.submitTransaction(submit)).resolves.toMatchObject({ updateId: UPDATE });
    expect(statuses(events)).toEqual([['committed', 'c1']]);
  });

  it('delivers the pushed failure when the call itself ends unknown', async () => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      throw Object.assign(new Error('Internal error'), { code: -32603 });
    });
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(statuses(events)).toEqual([['failed', 'c1']]);
  });

  it('passes pushed statuses through untouched once no call is running', async () => {
    let emitLater: (event: unknown) => void = () => {};
    const { client, events } = await connectedClient(async (emit) => {
      emitLater = emit;
      return { tx: { status: 'executed', commandId: 'c1', payload: { updateId: UPDATE, completionOffset: 3 } } };
    });
    await client.submitTransaction(submit);
    emitLater({ status: 'failed', commandId: 'c2' });
    expect(statuses(events)).toEqual([['committed', 'c1'], ['failed', 'c2']]);
  });
});

describe.each(['discovery', 'announce'] as const)('%s bridge: a failure pushed for a reused command id', (bridge) => {
  it.each([
    ['an acknowledgement', async () => null, 'resolves'],
    ['an unknown outcome', async () => { throw Object.assign(new Error('Internal error'), { code: -32603 }); }, 'rejects'],
  ] as const)('never ends the later attempt that answers with %s', async (_name, answer, settles) => {
    let attempt = 0;
    const { client, events } = await connectedClient(async (emit) => {
      attempt += 1;
      // The first attempt's outcome is lost: it may still commit.
      if (attempt === 1) throw Object.assign(new Error('Internal error'), { code: -32603 });
      // The wallet pushes failed for the id during the second attempt; it may
      // be the first attempt's.
      emit({ status: 'failed', commandId: 'c1' });
      return answer();
    }, undefined, bridge);
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    const second = client.submitTransaction(submit);
    if (settles === 'resolves') await second;
    else await expect(second).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(events.filter((event) => event.status === 'failed' || event.status === 'rejected')).toEqual([]);
  });

  it('still delivers it on a first dispatch of the id', async () => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      return null;
    }, undefined, bridge);
    await client.submitTransaction(submit);
    expect(statuses(events)).toEqual([['failed', 'c1']]);
  });
});

describe('discovery bridge: a typed transfer answers for its own command', () => {
  const intent = { receiver: 'party::bob', amount: '1.0', instrumentId: { admin: 'party::registry', id: 'CC' } };
  const terminal = (events: TxStatusEvent[]) => events
    .filter((event) => ['committed', 'failed', 'rejected'].includes(event.status))
    .map((event) => [event.status, event.commandId ?? null]);

  it.each([
    [4001, 'User rejected the request', 'rejected'],
    [-32003, 'Transaction rejected', 'failed'],
  ])('reports one terminal status, with the pushed command id, when the wallet pushed failed and answered %s', async (code, message, status) => {
    const { client, events } = await connectedClient(async () => null, async (emit) => {
      emit({ status: 'failed', commandId: 'xfer-1' });
      throw Object.assign(new Error(message), { code });
    });
    await expect(client.requestTransfer(intent)).rejects.toBeDefined();
    expect(terminal(events)).toEqual([[status, 'xfer-1']]);
  });

  it.each([
    ['refused', async () => { throw Object.assign(new Error('User rejected the request'), { code: 4001 }); }, ['rejected', null]],
    ['committed without naming its id', async () => ({ updateId: UPDATE }), ['committed', null]],
  ] as const)('never credits a later transfer, %s, with an earlier transfer\'s pushed failure', async (_name, second, own) => {
    let attempt = 0;
    const { client, events } = await connectedClient(async () => null, async (emit) => {
      attempt += 1;
      // The first transfer is acknowledged without an update id: unknown.
      if (attempt === 1) return { commandId: 'xfer-1' };
      // Its genuine failure arrives while the second transfer runs.
      emit({ status: 'failed', commandId: 'xfer-1' });
      return second();
    });
    await expect(client.requestTransfer(intent)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    await client.requestTransfer(intent).catch(() => undefined);
    expect(terminal(events)).toEqual([['failed', 'xfer-1'], [...own]]);
  });

  it('delivers the pushed failure when the transfer ends unknown', async () => {
    const { client, events } = await connectedClient(async () => null, async (emit) => {
      emit({ status: 'failed', commandId: 'xfer-1' });
      throw Object.assign(new Error('Internal error'), { code: -32603 });
    });
    await expect(client.requestTransfer(intent)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(terminal(events)).toEqual([['failed', 'xfer-1']]);
  });

  it('delivers another command\'s failure pushed during the transfer at once', async () => {
    let seenDuringCall: unknown[] = [];
    let fail = true;
    const { client, events } = await connectedClient(async () => {
      if (fail) { fail = false; throw Object.assign(new Error('Internal error'), { code: -32603 }); }
      return null;
    }, async (emit) => {
      // c1's single dispatch ended unknown; this is the wallet's answer for it.
      emit({ status: 'failed', commandId: 'c1' });
      seenDuringCall = statuses(events);
      throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    });
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    await expect(client.requestTransfer(intent)).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(seenDuringCall).toEqual([['failed', 'c1']]);
    expect(events.filter((event) => event.commandId === 'c1').map((event) => event.status)).toEqual(['failed']);
  });
});

describe('discovery bridge: an error without a verdict of its own', () => {
  it.each([
    [4100, 'Unauthorized'], [4900, 'Disconnected'], [-32602, 'Invalid params'],
  ])('delivers the pushed failure once after %s on a first dispatch', async (code, message) => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      throw Object.assign(new Error(message), { code });
    });
    await expect(client.submitTransaction(submit)).rejects.toBeDefined();
    expect(events.filter((event) => event.status === 'failed' || event.status === 'rejected').map((event) => [event.status, event.commandId]))
      .toEqual([['failed', 'c1']]);
  });
});

describe('a failure the wallet pushed for an id dispatched once', () => {
  it.each(['discovery', 'announce'] as const)('makes a same-id retry a first dispatch again (%s bridge)', async (bridge) => {
    let attempt = 0;
    let emitLater: (event: unknown) => void = () => {};
    const { client, events } = await connectedClient(async (emit) => {
      attempt += 1;
      emitLater = emit;
      if (attempt === 2) throw Object.assign(new Error('Transaction rejected'), { code: -32003 });
      return null;
    }, undefined, bridge);
    // Acknowledged, then the wallet pushes the definite failure.
    await client.submitTransaction(submit);
    emitLater({ status: 'failed', commandId: 'c1' });
    // The retry's own -32003 is definite, not an unknown outcome.
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ details: { transactionStatus: 'failed' } });
    // A third attempt's pushed failure is delivered too.
    await client.submitTransaction(submit);
    emitLater({ status: 'failed', commandId: 'c1' });
    expect(statuses(events).filter(([status]) => status === 'failed')).toEqual([['failed', 'c1'], ['failed', 'c1'], ['failed', 'c1']]);
  });
});

describe('a commit the wallet pushed after a failure', () => {
  it('keeps the id as may-have-committed, so a same-id retry\'s refusal stays unknown', async () => {
    let attempt = 0;
    let emitLater: (event: unknown) => void = () => {};
    const { client } = await connectedClient(async (emit) => {
      attempt += 1;
      emitLater = emit;
      if (attempt === 2) throw Object.assign(new Error('Transaction rejected'), { code: -32003 });
      return null;
    });
    await client.submitTransaction(submit);
    emitLater({ status: 'failed', commandId: 'c1' });
    emitLater({ status: 'executed', commandId: 'c1', payload: { updateId: UPDATE, completionOffset: 3 } });
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });
});

describe('a held failure after the session changed', () => {
  it('is not reported once another session is active', async () => {
    let release!: () => void;
    let attempt = 0;
    const { client, events } = await connectedClient(async (emit) => {
      attempt += 1;
      if (attempt > 1) return null;
      emit({ status: 'failed', commandId: 'c1' });
      await new Promise<void>((resolve) => { release = resolve; });
      throw Object.assign(new Error('Internal error'), { code: -32603 });
    });
    const call = client.submitTransaction(submit);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await client.disconnect();
    await client.connect({ walletId: toWalletId('inflight-test') });
    release();
    await expect(call).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(events.filter((event) => event.status === 'failed')).toEqual([]);
  });
});

describe('a failure pushed after an acknowledged retry', () => {
  it.each(['discovery', 'announce'] as const)('never ends the command (%s bridge)', async (bridge) => {
    let attempt = 0;
    let emitLater: (event: unknown) => void = () => {};
    const { client, events } = await connectedClient(async (emit) => {
      attempt += 1;
      emitLater = emit;
      if (attempt === 1) throw Object.assign(new Error('Internal error'), { code: -32603 });
      return null;
    }, undefined, bridge);
    await expect(client.submitTransaction(submit)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    await client.submitTransaction(submit);
    emitLater({ status: 'failed', commandId: 'c1' });
    expect(events.filter((event) => event.status === 'failed' || event.status === 'rejected')).toEqual([]);
  });
});

describe('asProvider native prepareExecuteAndWait: pushed failures', () => {
  const native = { commandId: 'c1', commands: [] };
  const terminal = (events: TxStatusEvent[]) => events
    .filter((event) => ['committed', 'failed', 'rejected'].includes(event.status))
    .map((event) => [event.status, event.commandId]);

  it('never reports a definite failure for a reused id, pushed or returned', async () => {
    let attempt = 0;
    const { client, events } = await connectedClient(async (emit) => {
      attempt += 1;
      if (attempt === 1) return null;
      emit({ status: 'failed', commandId: 'c1' });
      return { tx: { status: 'failed', commandId: 'c1' } };
    });
    const provider = client.asProvider();
    await provider.request({ method: 'prepareExecuteAndWait', params: native });
    await expect(provider.request({ method: 'prepareExecuteAndWait', params: native })).rejects.toMatchObject({ code: -32002 });
    expect(terminal(events)).toEqual([]);
  });

  it('reports the user refusal once on a first dispatch, over a pushed failure', async () => {
    const { client, events } = await connectedClient(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    });
    await expect(client.asProvider().request({ method: 'prepareExecuteAndWait', params: native })).rejects.toMatchObject({ code: 4001 });
    expect(terminal(events)).toEqual([['rejected', 'c1']]);
  });
});

describe('announce bridge: the call answers for a command it is submitting', () => {
  function announced(submitImpl: Submit) {
    const adapter = new GenericAnnounceAdapter({ announceId: 'inflight', provider: eventProvider(submitImpl) });
    const pushed: unknown[] = [];
    adapter.on!('txStatus', (payload) => pushed.push(payload));
    return { adapter, pushed };
  }
  const ctx = { network: 'canton:da-devnet' } as never;

  it('holds a pushed failure for the submitted command and drops it after a refusal', async () => {
    const { adapter, pushed } = announced(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      emit({ status: 'failed', commandId: 'other' });
      throw Object.assign(new Error('User rejected the request'), { code: 4001 });
    });
    await expect(adapter.submitTransaction(ctx, {} as never, submit)).rejects.toMatchObject({ code: 4001 });
    expect(pushed).toEqual([expect.objectContaining({ status: 'failed', commandId: 'other' })]);
  });

  it('keeps one held failure per command id however often another id is pushed', async () => {
    const { adapter, pushed } = announced(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      for (let index = 0; index < 40; index += 1) emit({ status: 'failed', commandId: 'other' });
      return null;
    });
    const inflight = bridgeInflight.get(adapter)!;
    const settleOther = inflight.begin('other');
    await adapter.submitTransaction(ctx, {} as never, submit);
    expect(pushed).toEqual([expect.objectContaining({ status: 'failed', commandId: 'c1' })]);
    settleOther(false);
    expect(pushed).toHaveLength(2);
  });

  it('delivers the held failure when the call returns only an acknowledgement', async () => {
    const { adapter, pushed } = announced(async (emit) => {
      emit({ status: 'failed', commandId: 'c1' });
      return null;
    });
    const receipt: TxReceipt = await adapter.submitTransaction(ctx, {} as never, submit);
    expect(receipt.updateId).toBeUndefined();
    expect(pushed).toEqual([expect.objectContaining({ status: 'failed', commandId: 'c1' })]);
  });
});
