/**
 * Execute-verb negotiation on the generic CIP-0103 paths.
 *
 * The behavioural contract, in order of how much damage getting it wrong would
 * do:
 *
 *   1. It never submits twice. A fallback fires a second submit, so it may only
 *      happen when the wallet rejected the METHOD and nothing reached the ledger.
 *   2. A wallet with the awaited verb gets a receipt carrying a real update id.
 *   3. A wallet without it gets a normalized acknowledgement with no invented
 *      ledger identifiers, and the reduced confirmation signal is reported once.
 */
import { describe, it, expect, vi } from 'vitest';
import type { CIP0103Provider, LoggerAdapter } from '@partylayer/core';
import { submitViaPrepareExecute, type ExecuteVerbState } from './prepare-execute';
import { TimeoutError, TransactionRejectedError, TransportError, UserRejectedError } from '@partylayer/core';

/** A wallet that rejects a method it does not implement, the way a real one does. */
function unsupported(code = 4200): Error {
  return Object.assign(new Error('Unsupported CIP-0103 method'), { code });
}

function makeProvider(handler: (method: string) => unknown): {
  provider: CIP0103Provider;
  calls: string[];
  request: ReturnType<typeof vi.fn>;
} {
  const calls: string[] = [];
  const request = vi.fn(async (args: { method: string }) => {
    calls.push(args.method);
    return handler(args.method);
  });
  const provider = {
    request,
    on: () => provider,
    emit: () => false,
    removeListener: () => provider,
  } as unknown as CIP0103Provider;
  return { provider, calls, request };
}

function makeLogger(): LoggerAdapter & { warn: ReturnType<typeof vi.fn> } {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } as unknown as LoggerAdapter & { warn: ReturnType<typeof vi.fn> };
}

// Canton update ids are SHA-256 multihashes; only those are receipts' updateId.
const UPDATE_1 = '1220' + '1a'.repeat(32);
const ONESWAP_UPDATE = '1220' + '2b'.repeat(32);
const LEDGER_UPDATE = '1220' + '3c'.repeat(32);

const EXECUTED = {
  tx: { commandId: 'cmd-1', payload: { updateId: UPDATE_1, completionOffset: 9 } },
};

const PARAMS = { signedTx: { commands: [{ CreateCommand: {} }] } };

function opts(state: ExecuteVerbState = {}, logger?: LoggerAdapter) {
  return { walletId: 'testwallet', state, logger };
}

describe('submitViaPrepareExecute', () => {
  it.each(['awaited', 'plain'] as const)('rejects an unrelated %s receipt without resubmitting', async (verb) => {
    const { provider, calls } = makeProvider(() => EXECUTED);
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId: 'different-command', commands: [] } },
      opts({ verb }))).rejects.toThrow(/commandId.*outcome.*unknown/i);
    expect(calls).toEqual([verb === 'plain' ? 'prepareExecute' : 'prepareExecuteAndWait']);
  });

  describe('it never submits twice', () => {
    it('does not fall back after a user rejection', async () => {
      // The wallet DID show the transaction and the user declined. Falling back
      // would put it in front of them again.
      const rejected = Object.assign(new Error('User rejected'), { code: 4001 });
      const { provider, calls } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw rejected;
        return { transactionHash: 'should-never-happen' };
      });

      await expect(submitViaPrepareExecute(provider, PARAMS, opts())).rejects.toThrow(
        /User rejected/,
      );
      expect(calls).toEqual(['prepareExecuteAndWait']);
    });

    it('does not fall back after an uncoded failure', async () => {
      const { provider, calls } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw new Error('network went away');
        return { transactionHash: 'should-never-happen' };
      });

      await expect(submitViaPrepareExecute(provider, PARAMS, opts())).rejects.toThrow(
        /network went away/,
      );
      expect(calls).toEqual(['prepareExecuteAndWait']);
    });

    it('does not fall back when the awaited verb succeeds without an update id', async () => {
      // The transaction is already committed; a second submit would be far worse
      // than a thin receipt.
      const { provider, calls } = makeProvider((m) =>
        m === 'prepareExecuteAndWait' ? { tx: { commandId: 'c' } } : { transactionHash: 'x' },
      );

      const receipt = await submitViaPrepareExecute(provider, PARAMS, opts());

      expect(calls).toEqual(['prepareExecuteAndWait']);
      expect(receipt).toEqual({ commandId: 'c', submittedAt: expect.any(Number) });
    });
  });

  describe('a wallet with the awaited verb', () => {
    it('returns a receipt carrying the real update id', async () => {
      const { provider } = makeProvider((m) => (m === 'prepareExecuteAndWait' ? EXECUTED : null));

      const receipt = await submitViaPrepareExecute(provider, PARAMS, opts());

      expect(receipt.updateId).toBe(UPDATE_1);
      expect(receipt.completionOffset).toBe(9);
      expect(receipt.commandId).toBe('cmd-1');
      expect(String(receipt.transactionHash)).toBe(UPDATE_1);
      expect(receipt.submittedAt).toBeTypeOf('number');
    });

    it('forwards the inner CIP-0103 command payload without the SDK envelope', async () => {
      const { provider, request } = makeProvider(() => EXECUTED);

      await submitViaPrepareExecute(provider, PARAMS, opts());

      expect(request).toHaveBeenCalledWith({
        method: 'prepareExecuteAndWait',
        params: PARAMS.signedTx,
      });
    });
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '9'])('omits an invalid ledger completion offset: %j', completionOffset => {
    const { provider } = makeProvider(() => ({ tx: { payload: { updateId: UPDATE_1, completionOffset } } }));
    return expect(submitViaPrepareExecute(provider, PARAMS, opts())).resolves.not.toHaveProperty('completionOffset');
  });

  describe('a wallet without the awaited verb', () => {
    it('normalizes a plain receipt without changing its ledger identifiers', async () => {
      // The OneSwap shape returns an ISO timestamp; normalize its type while
      // preserving the wallet-reported identifiers.
      const plain = { transactionHash: '0xabc', updateId: ONESWAP_UPDATE, submittedAt: '2026-01-01' };
      const { provider, calls } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw unsupported(4200);
        return plain;
      });

      const receipt = await submitViaPrepareExecute(provider, PARAMS, opts());

      expect(calls).toEqual(['prepareExecuteAndWait', 'prepareExecute']);
      expect(receipt).toEqual({ ...plain, submittedAt: Date.parse(plain.submittedAt) });
    });

    it('also falls back on JSON-RPC method-not-found', async () => {
      const { provider, calls } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw unsupported(-32601);
        return { transactionHash: '0xabc' };
      });

      await submitViaPrepareExecute(provider, PARAMS, opts());

      expect(calls).toEqual(['prepareExecuteAndWait', 'prepareExecute']);
    });

    it('normalizes a null acknowledgement without inventing a ledger identifier', async () => {
      // A conformant prepareExecute returns Null. Return an acknowledgement
      // with a timestamp and no hash/update id; do not invent confirmation.
      const { provider } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw unsupported();
        return null;
      });

      await expect(submitViaPrepareExecute(provider, PARAMS, opts())).resolves.toEqual({ submittedAt: expect.any(Number) });
    });
  });

  it('passes the same complete command payload to the plain fallback exactly once', async () => {
    const payload = { commandId: 'send-1', commands: [{ ExerciseCommand: { contractId: 'contract-1' } }],
      actAs: ['alice'], readAs: ['bob'], disclosedContracts: [{ contractId: 'contract-2' }], synchronizerId: 'sync' };
    const { provider, request } = makeProvider(method => {
      if (method === 'prepareExecuteAndWait') throw unsupported();
      return { updateId: LEDGER_UPDATE, submittedAt: '2026-01-01T00:00:00Z' };
    });
    const receipt = await submitViaPrepareExecute(provider, { signedTx: payload }, opts());
    expect(request.mock.calls.map(([args]) => args)).toEqual([
      { method: 'prepareExecuteAndWait', params: payload }, { method: 'prepareExecute', params: payload },
    ]);
    expect(receipt.updateId).toBe(LEDGER_UPDATE);
    expect(receipt.transactionHash).toBe(LEDGER_UPDATE);
    expect(receipt.submittedAt).toBeTypeOf('number');
  });

  describe('it asks, and says so, once', () => {
    it('probes the awaited verb only on the first submit', async () => {
      const state: ExecuteVerbState = {};
      const { provider, calls } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw unsupported();
        return { transactionHash: '0xabc' };
      });

      await submitViaPrepareExecute(provider, PARAMS, opts(state));
      await submitViaPrepareExecute(provider, PARAMS, opts(state));
      await submitViaPrepareExecute(provider, PARAMS, opts(state));

      expect(calls.filter((m) => m === 'prepareExecuteAndWait')).toHaveLength(1);
      expect(calls.filter((m) => m === 'prepareExecute')).toHaveLength(3);
    });

    it('logs the missing verb once, naming the wallet', async () => {
      const state: ExecuteVerbState = {};
      const logger = makeLogger();
      const { provider } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw unsupported();
        return { transactionHash: '0xabc' };
      });

      await submitViaPrepareExecute(provider, PARAMS, opts(state, logger));
      await submitViaPrepareExecute(provider, PARAMS, opts(state, logger));

      expect(logger.warn).toHaveBeenCalledTimes(1);
      const message = String(logger.warn.mock.calls[0][0]);
      expect(message).toContain('testwallet');
      expect(message).toContain('prepareExecuteAndWait');
    });

    it('says nothing when the wallet supports the awaited verb', async () => {
      const logger = makeLogger();
      const { provider } = makeProvider(() => EXECUTED);

      await submitViaPrepareExecute(provider, PARAMS, opts({}, logger));

      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('works with no logger supplied', async () => {
      const { provider } = makeProvider((m) => {
        if (m === 'prepareExecuteAndWait') throw unsupported();
        return { transactionHash: '0xabc' };
      });

      await expect(submitViaPrepareExecute(provider, PARAMS, opts())).resolves.toEqual({
        transactionHash: '0xabc', submittedAt: expect.any(Number),
      });
    });
  });
});


describe('execution receipt evidence', () => {
  const commandId = '9beaf047-87ad-422e-a4f7-487010432af7';
  const updateId = '1220' + 'ab'.repeat(32);
  it.each(['failed', 'rejected'])('surfaces explicit %s instead of returning an acknowledgement', async status => {
    const { provider, calls } = makeProvider(() => ({ tx: { status, commandId, payload: { updateId } } }));
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()))
      .rejects.toMatchObject({ code: 'TRANSACTION_REJECTED', details: { transactionStatus: status, commandId } });
    expect(calls).toEqual(['prepareExecuteAndWait']);
  });
  it.each([
    { updateId: commandId }, { transactionHash: commandId },
    { tx: { commandId, payload: { updateId: commandId, completionOffset: 10 } } },
    { updateId: 'a744f0dc-bb37-4b14-b8b1-f3a2ac653dae' },
  ])('keeps a command identifier out of ledger receipt fields: %j', async result => {
    const { provider, calls } = makeProvider(() => result);
    const receipt = await submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts());
    expect(receipt).toMatchObject({ commandId });
    expect(receipt.updateId).toBeUndefined();
    expect(receipt.transactionHash).toBeUndefined();
    expect(calls).toEqual(['prepareExecuteAndWait']);
  });
  it.each(['transactionHash', 'txId'])('recognizes a Canton update hash in the %s alias without requiring a status', async alias => {
    const { provider } = makeProvider(() => ({ [alias]: updateId }));
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()))
      .resolves.toMatchObject({ commandId, updateId, transactionHash: updateId });
  });
  it.each(['awaited', 'plain'] as const)('rejects contradictory explicit update IDs from the %s verb without retrying', async verb => {
    const { provider, calls } = makeProvider(() => ({
      updateId: 'different-ledger-update',
      tx: { commandId, payload: { updateId, completionOffset: 4 } },
    }));
    // A valid ledger update ID is still opaque even when no command was supplied.
    const params = verb === 'plain' ? { signedTx: { commandId } } : PARAMS;
    await expect(submitViaPrepareExecute(provider, params, opts({ verb }))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', message: expect.stringMatching(/conflicting update IDs.*outcome is unknown/i),
      details: { walletId: 'testwallet', commandId, updateIds: ['different-ledger-update', updateId].sort() },
    });
    expect(calls).toEqual([verb === 'plain' ? 'prepareExecute' : 'prepareExecuteAndWait']);
  });

  it('preserves equal explicit update IDs and their completion offset', async () => {
    const { provider } = makeProvider(() => ({
      commandId, updateId, transactionHash: 'legacy-transaction-hash',
      tx: { commandId, payload: { updateId, completionOffset: 4 } },
    }));
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts())).resolves.toMatchObject({
      commandId, updateId, completionOffset: 4, transactionHash: 'legacy-transaction-hash',
    });
  });

  it('keeps the real update when another field contains only a command acknowledgement', async () => {
    const { provider } = makeProvider(() => ({
      updateId: commandId, tx: { commandId, payload: { updateId, completionOffset: 4 } },
    }));
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts())).resolves.toMatchObject({
      commandId, updateId, completionOffset: 4, transactionHash: updateId,
    });
  });

  it('reports a rewritten command id as an unknown outcome with every identifier, without retrying', async () => {
    const { provider, calls } = makeProvider(() => ({ tx: { commandId: 'wallet-cmd', payload: { updateId } } }));
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts())).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
      details: { walletId: 'testwallet', commandId, reportedCommandId: 'wallet-cmd', updateId },
    });
    expect(calls).toEqual(['prepareExecuteAndWait']);
  });

  it('preserves request correlation when a nested receipt omits commandId', async () => {
    const { provider } = makeProvider(() => ({ tx: { payload: { updateId, completionOffset: 4 } } }));
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()))
      .resolves.toMatchObject({ commandId, updateId, completionOffset: 4 });
  });
});

describe('a failure after the request reached the wallet', () => {
  const commandId = '9beaf047-87ad-422e-a4f7-487010432af7';
  const rpc = (code: number, data?: unknown) => Object.assign(new Error('wallet error'), { code, ...(data ? { data } : {}) });

  it.each([
    ['a timeout', () => new TimeoutError('submitTransaction', 30_000)],
    ['a transport failure', () => new TransportError('socket closed')],
    ['a JSON-RPC internal error', () => rpc(-32603)],
    ['a JSON-RPC server error', () => rpc(-32001)],
    // PartyLayer's own provider reports a TIMEOUT as -32000.
    ['an invalid-input/timeout server error', () => rpc(-32000)],
    // Loop's "outcome unknown".
    ['a resource-unavailable server error', () => rpc(-32002)],
    ['a disconnect after delivery', () => rpc(4900, { delivered: true })],
    ['an abort', () => Object.assign(new Error('aborted'), { name: 'AbortError' })],
  ])('turns %s into an unknown outcome carrying the command id, never resubmitting', async (_name, make) => {
    for (const verb of [undefined, 'plain'] as const) {
      const { provider, calls } = makeProvider(() => { throw make(); });
      await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts(verb ? { verb } : {})))
        .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'testwallet', commandId } });
      expect(calls).toHaveLength(1);
    }
  });

  it.each([
    ['a user rejection', () => rpc(4001), 4001],
    ['an unauthorized session', () => rpc(4100), 4100],
    ['a disconnect before sending', () => rpc(4900), 4900],
    ['invalid params', () => rpc(-32602), -32602],
    ['a typed rejection', () => new UserRejectedError('submitTransaction'), 'USER_REJECTED'],
    ['a session owner refusing an inactive session', () => new Error('Native wallet connection is no longer active'), undefined],
    ['a transport error that states nothing was submitted', () => new TransportError('refused before sending', undefined, { submitted: false, stage: 'prepare' }), 'TRANSPORT_ERROR'],
  ])('keeps %s definite', async (_name, make, code) => {
    const { provider } = makeProvider(() => { throw make(); });
    const error = await submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()).catch((e: unknown) => e);
    expect((error as { code?: unknown }).code).toBe(code);
  });
});

describe('CIP-0103 -32003 transaction rejected', () => {
  const commandId = '9beaf047-87ad-422e-a4f7-487010432af7';
  const rejected = (data?: unknown) =>
    Object.assign(new Error('Transaction rejected by the ledger'), { code: -32003, ...(data ? { data } : {}) });

  it.each([undefined, 'plain'] as const)('is a definite failure, not an unknown outcome (verb %s)', async (verb) => {
    const { provider, calls } = makeProvider(() => { throw rejected(); });
    const error = await submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts(verb ? { verb } : {}))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransactionRejectedError);
    expect(error).toMatchObject({
      code: 'TRANSACTION_REJECTED',
      details: { transactionStatus: 'failed', rpcCode: -32003, walletId: 'testwallet', commandId },
    });
    expect((error as { cause?: unknown }).cause).toMatchObject({ code: -32003 });
    expect(calls).toHaveLength(1);
  });

  it('stays definite even when the transport marks the request delivered', async () => {
    const { provider } = makeProvider(() => { throw rejected({ delivered: true }); });
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()))
      .rejects.toMatchObject({ details: { transactionStatus: 'failed' } });
  });
});

describe('a JSON-RPC error carried at err.error (gateway clients)', () => {
  const commandId = '9beaf047-87ad-422e-a4f7-487010432af7';
  // A JSON-RPC client that keeps the wire error object under `.error` and sets no `.code` of its own.
  const wrapped = (code: number, data?: unknown) =>
    Object.assign(new Error('gateway answered with an error'), { error: { code, message: `wallet said ${code}`, ...(data ? { data } : {}) } });

  it('reads -32003 at err.error.code as a definite failure', async () => {
    const { provider, calls } = makeProvider(() => { throw wrapped(-32003); });
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()))
      .rejects.toMatchObject({ code: 'TRANSACTION_REJECTED', details: { transactionStatus: 'failed', rpcCode: -32003, commandId } });
    expect(calls).toHaveLength(1);
  });

  it('reads -32603 at err.error.code as an unknown outcome', async () => {
    const { provider } = makeProvider(() => { throw wrapped(-32603); });
    await expect(submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId } });
  });

  it.each([4100, -32602, 4001])('keeps %s at err.error.code definite', async code => {
    const { provider } = makeProvider(() => { throw wrapped(code); });
    const error = await submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts()).catch((e: unknown) => e);
    expect((error as { code?: unknown }).code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect((error as { error?: { code?: unknown } }).error?.code).toBe(code);
  });

  it('falls back to the plain verb on 4200 at err.error.code', async () => {
    const { provider, calls } = makeProvider(method => {
      if (method === 'prepareExecuteAndWait') throw wrapped(4200);
      return null;
    });
    await submitViaPrepareExecute(provider, { signedTx: { commandId } }, opts());
    expect(calls).toEqual(['prepareExecuteAndWait', 'prepareExecute']);
  });
});
