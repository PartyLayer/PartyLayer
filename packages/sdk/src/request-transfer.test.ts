/**
 * client.requestTransfer: the typed transfer path at the SDK boundary.
 *
 * The core-level allowlist is pinned in @partylayer/core's transfer.test.ts.
 * What THIS suite pins is that the client actually applies it, and applies it
 * BEFORE the adapter is called — so an adapter (and therefore a wallet) can
 * never observe a caller-supplied option, whatever the adapter does with what it
 * is handed.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  toPartyId,
  toWalletId,
  toSessionId,
  CapabilityNotSupportedError,
  TransportError,
  UserRejectedError,
  type Session,
  type TransferIntent,
  type TransferResult,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericDiscoveryAdapter } from './discovery-adapter';

function makeSession(walletId: string): Session {
  return {
    sessionId: toSessionId('sess-1'),
    walletId: toWalletId(walletId),
    partyId: toPartyId('party::alice'),
    network: 'devnet',
    createdAt: Date.now(),
    origin: 'https://test.example.com',
    capabilitiesSnapshot: ['connect', 'transfer'],
  };
}

/** A client with `adapter` registered and an active session already in place. */
function makeClient(adapter: WalletAdapter) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'transfer-test', origin: 'https://test.example.com' },
    discovery: { announceTimeoutMs: 0 },
    adapters: [],
    storage: {
      get: async () => null,
      set: async () => {},
      remove: async () => {},
      clear: async () => {},
    } as never,
    crypto: {
      encrypt: async (d: unknown) => d,
      decrypt: async (d: unknown) => d,
      generateKey: async () => 'k',
    } as never,
  });
  client.registerAdapter(adapter);
  vi.spyOn(client, 'getActiveSession').mockResolvedValue(makeSession(adapter.walletId));
  return client;
}

/** A wallet adapter that records exactly what the client handed it. */
function recordingAdapter(walletId = 'recorder') {
  const seen: TransferIntent[] = [];
  const adapter: WalletAdapter = {
    walletId: toWalletId(walletId),
    name: 'Recorder',
    getCapabilities: () => ['connect', 'transfer'],
    detectInstalled: async () => ({ installed: true }),
    connect: async () => ({
      partyId: toPartyId('party::alice'),
      session: {},
      capabilities: ['connect', 'transfer'],
    }),
    disconnect: async () => {},
    requestTransfer: async (_ctx, session, intent): Promise<TransferResult> => {
      seen.push(intent);
      return {
        updateId: `1220${'ab'.repeat(32)}`,
        commandId: 'cmd-1',
        completionOffset: 42,
        partyId: session.partyId,
      };
    },
  };
  return { adapter, seen };
}

const UPDATE = `1220${'ab'.repeat(32)}`;

const INTENT: TransferIntent = {
  receiver: 'party::bob',
  amount: '10.5',
  instrumentId: { admin: 'party::registry', id: 'CC' },
};

describe('client.requestTransfer', () => {
  it('returns the adapter result, including the real update id', async () => {
    const { adapter } = recordingAdapter();
    const result = await makeClient(adapter).requestTransfer(INTENT);

    expect(result.updateId).toBe(UPDATE);
    expect(result.commandId).toBe('cmd-1');
    expect(result.completionOffset).toBe(42);
    expect(String(result.partyId)).toBe('party::alice');
  });

  it('throws CapabilityNotSupportedError when the wallet does not implement it', async () => {
    const { adapter } = recordingAdapter('no-transfer');
    delete (adapter as { requestTransfer?: unknown }).requestTransfer;

    await expect(makeClient(adapter).requestTransfer(INTENT)).rejects.toThrow(
      CapabilityNotSupportedError,
    );
  });

  describe('the adapter never sees a caller-supplied option', () => {
    it('strips an approval-suppressing flag before the adapter is called', async () => {
      const { adapter, seen } = recordingAdapter();
      await makeClient(adapter).requestTransfer({
        ...INTENT,
        skipConfirmation: true,
        autoApprove: true,
      } as unknown as TransferIntent);

      expect(seen).toHaveLength(1);
      expect(seen[0]).not.toHaveProperty('skipConfirmation');
      expect(seen[0]).not.toHaveProperty('autoApprove');
      expect(seen[0]).toEqual(INTENT);
    });

    it('strips a caller-supplied sender, so the acting party can only be the session party', async () => {
      const { adapter, seen } = recordingAdapter();
      const result = await makeClient(adapter).requestTransfer({
        ...INTENT,
        sender: 'party::mallory',
        actAs: ['party::mallory'],
      } as unknown as TransferIntent);

      expect(seen[0]).not.toHaveProperty('sender');
      expect(seen[0]).not.toHaveProperty('actAs');
      // The party on the result is the session's, not the one the caller asked for.
      expect(String(result.partyId)).toBe('party::alice');
    });

    it('strips caller-chosen holdings and raw commands', async () => {
      const { adapter, seen } = recordingAdapter();
      await makeClient(adapter).requestTransfer({
        ...INTENT,
        inputHoldingCids: ['cid::1'],
        commands: [{ CreateCommand: {} }],
      } as unknown as TransferIntent);

      expect(seen[0]).not.toHaveProperty('inputHoldingCids');
      expect(seen[0]).not.toHaveProperty('commands');
    });

    it('rejects a numeric amount before the adapter is called', async () => {
      const { adapter, seen } = recordingAdapter();
      await expect(
        makeClient(adapter).requestTransfer({
          ...INTENT,
          amount: 10.5,
        } as unknown as TransferIntent),
      ).rejects.toThrow(/decimal string, not a number/);

      // The adapter was never reached: a malformed intent stops at the boundary.
      expect(seen).toHaveLength(0);
    });
  });

  describe('the outcome contract', () => {
    function failingClient(behaviour: () => Promise<TransferResult>) {
      const { adapter } = recordingAdapter();
      adapter.requestTransfer = async () => behaviour();
      const client = makeClient(adapter);
      const statuses: Array<Record<string, unknown>> = [];
      client.on('tx:status', (e) => { statuses.push(e as never); });
      return { client, statuses };
    }

    it.each([
      ['no update id', { commandId: 'cmd-1' }],
      ['an update id that is not a Canton update id', { commandId: 'cmd-1', updateId: 'update-abc' }],
    ])('treats an executed transfer with %s as an unknown outcome, never a transport error', async (_name, result) => {
      const { client, statuses } = failingClient(async () => ({ ...result, partyId: toPartyId('party::alice') }) as TransferResult);
      const error = await client.requestTransfer(INTENT).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: expect.objectContaining({ commandId: 'cmd-1' }) });
      // The wallet handed it on; no terminal status is claimed.
      expect(statuses.map(e => e.status)).toEqual(['submitted']);
    });

    it('treats an ambiguous wallet failure as an unknown outcome with no terminal tx:status', async () => {
      const { client, statuses } = failingClient(async () => {
        throw new Error('The wallet did not report a command id; the transfer may still have been submitted');
      });
      await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      expect(statuses).toEqual([]);
    });

    it('reports a definite wallet failure with exactly one terminal tx:status', async () => {
      const { client, statuses } = failingClient(async () => {
        throw new TransportError('The wallet reported the transfer failed', undefined, { transactionStatus: 'failed', commandId: 'cmd-f' });
      });
      await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({
        code: 'TRANSPORT_ERROR', details: expect.objectContaining({ transactionStatus: 'failed' }),
      });
      expect(statuses).toEqual([expect.objectContaining({ status: 'failed', commandId: 'cmd-f' })]);
    });

    it('reports a user rejection as rejected, once', async () => {
      const { client, statuses } = failingClient(async () => { throw new UserRejectedError('requestTransfer'); });
      await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({ code: 'USER_REJECTED' });
      expect(statuses.map(e => e.status)).toEqual(['rejected']);
    });
  });
});

describe('client.requestTransfer through the generic discovery bridge', () => {
  function bridged(hook: (intent: TransferIntent, context: { partyId: string; network: string }) => Promise<unknown>) {
    const requestTransfer = vi.fn(hook);
    const official = {
      providerId: 'hooked', name: 'Hooked', type: 'browser',
      detect: async () => true,
      provider: () => ({ request: async () => null, on: () => {}, emit: () => false, removeListener: () => {} }),
      requestTransfer,
    };
    const client = makeClient(new GenericDiscoveryAdapter({ official: official as never }));
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => { statuses.push(e as never); });
    return { client, requestTransfer, statuses };
  }
  const rpc = (code: number, message: string) => Object.assign(new Error(message), { code });

  it('hands the hook only the allowlisted intent and the session party, and reports a commit once', async () => {
    const { client, requestTransfer, statuses } = bridged(async () => ({ updateId: UPDATE, commandId: 'xfer-1', completionOffset: 9 }));
    const result = await client.requestTransfer({
      ...INTENT, skipConfirmation: true, sender: 'party::mallory', commands: [{ raw: true }],
    } as unknown as TransferIntent);
    expect(requestTransfer).toHaveBeenCalledWith(INTENT, { partyId: 'party::alice', network: 'devnet' });
    expect(result).toEqual({ updateId: UPDATE, commandId: 'xfer-1', completionOffset: 9, partyId: 'party::alice' });
    expect(statuses.map((e) => [e.status, e.commandId])).toEqual([['committed', 'xfer-1']]);
  });

  it('never reports a commit without a Canton update id', async () => {
    const { client, statuses } = bridged(async () => ({ updateId: 'not-a-ledger-id', commandId: 'xfer-2' }));
    await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: expect.objectContaining({ commandId: 'xfer-2', reportedUpdateId: 'not-a-ledger-id' }),
    });
    expect(statuses.map((e) => e.status)).toEqual(['submitted']);
  });

  it.each([
    ['an internal error', rpc(-32603, 'Internal error')],
    ['a timeout', Object.assign(new Error('timed out'), { name: 'TimeoutError' })],
    ['an uncoded error', new Error('socket closed')],
  ])('reports %s after the wallet had the request as unknown, with no terminal status', async (_name, error) => {
    const { client, statuses } = bridged(async () => { throw error; });
    await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(statuses).toEqual([]);
  });

  it('reports a definite -32003 as failed once and a refusal as rejected once', async () => {
    const failed = bridged(async () => { throw rpc(-32003, 'Transaction rejected'); });
    await expect(failed.client.requestTransfer(INTENT)).rejects.toMatchObject({ details: expect.objectContaining({ transactionStatus: 'failed' }) });
    expect(failed.statuses.map((e) => e.status)).toEqual(['failed']);
    const refused = bridged(async () => { throw rpc(4001, 'User rejected'); });
    await expect(refused.client.requestTransfer(INTENT)).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(refused.statuses.map((e) => e.status)).toEqual(['rejected']);
  });
});

