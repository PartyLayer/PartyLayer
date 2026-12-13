/**
 * Console adapter: requestTransfer.
 *
 * What matters here is the contract, not the plumbing:
 *   - the intent maps onto Console's typed sign-and-send, with the acting party
 *     taken from the SESSION and never from the caller;
 *   - the update id comes from the txChanged stream and is real, or the call
 *     throws — never a command id, a signature, or a generated string;
 *   - a user rejection is an error, not a silent success;
 *   - fields Console cannot carry are refused, not dropped.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConsoleAdapter } from './console-adapter';
import type { AdapterContext, Session, TransferIntent } from '@partylayer/core';
import { toPartyId, toSessionId, toWalletId } from '@partylayer/core';

const mockConsoleWallet = vi.hoisted(() => ({
  checkExtensionAvailability: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  isConnected: vi.fn(),
  getPrimaryAccount: vi.fn(),
  getActiveNetwork: vi.fn(),
  status: vi.fn(),
  signMessage: vi.fn(),
  submitCommands: vi.fn(),
  ledgerApi: vi.fn(),
  onConnectionStatusChanged: vi.fn(),
  onTxStatusChanged: vi.fn(),
}));

vi.mock('@console-wallet/dapp-sdk', () => ({ consoleWallet: mockConsoleWallet }));

/** Emit into whatever handler the adapter installed on the txChanged stream. */
let emitTx: (event: unknown) => void = () => {};

function ctx(): AdapterContext {
  return {
    appName: 'Test',
    origin: 'https://test.example.com',
    network: 'devnet',
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    registry: { getWallet: vi.fn() },
    crypto: {} as never,
    storage: {} as never,
    timeout: (() => new Promise(() => {})) as never,
  } as unknown as AdapterContext;
}

function session(): Session {
  return {
    sessionId: toSessionId('s-1'),
    walletId: toWalletId('console'),
    partyId: toPartyId('party::alice'),
    network: 'devnet',
    createdAt: Date.now(),
    origin: 'https://test.example.com',
    capabilitiesSnapshot: ['connect', 'transfer'],
  };
}

/** A Canton update id: `1220` followed by 64 hex digits. */
const UPDATE_ID = `1220${'ab'.repeat(32)}`;

const INTENT: TransferIntent = {
  receiver: 'party::bob',
  amount: '10.5',
  instrumentId: { admin: 'party::registry', id: 'CC' },
  executeBefore: '2026-12-31T23:59:59Z',
};

describe('ConsoleAdapter.requestTransfer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConsoleWallet.onTxStatusChanged.mockImplementation((cb: (e: unknown) => void) => {
      emitTx = cb;
    });
  });

  it('declares the transfer capability', () => {
    expect(new ConsoleAdapter().getCapabilities()).toContain('transfer');
  });

  it('returns the real update id from the executed event', async () => {
    mockConsoleWallet.submitCommands.mockImplementation(async () => {
      // The wallet signs, then executes; both arrive on the shared stream.
      queueMicrotask(() => {
        emitTx({ status: 'signed', commandId: 'cmd-9', payload: { signature: 'sig-abc' } });
        emitTx({
          status: 'executed',
          commandId: 'cmd-9',
          payload: { updateId: UPDATE_ID, completionOffset: 77 },
        });
      });
      return { status: true, signature: 'sig-abc' };
    });

    const result = await new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT);

    expect(result.updateId).toBe(UPDATE_ID);
    expect(result.commandId).toBe('cmd-9');
    expect(result.completionOffset).toBe(77);
    expect(String(result.partyId)).toBe('party::alice');
  });

  it('sends the session party as the sender, and the intent fields as the transfer', async () => {
    mockConsoleWallet.submitCommands.mockImplementation(async () => {
      queueMicrotask(() => {
        emitTx({ status: 'signed', commandId: 'c1', payload: { signature: 's1' } });
        emitTx({ status: 'executed', commandId: 'c1', payload: { updateId: UPDATE_ID } });
      });
      return { status: true, signature: 's1' };
    });

    await new ConsoleAdapter().requestTransfer(ctx(), session(), {
      ...INTENT,
      meta: { memo: 'invoice-7' },
    });

    expect(mockConsoleWallet.submitCommands).toHaveBeenCalledWith({
      from: 'party::alice',
      to: 'party::bob',
      token: 'CC',
      amount: '10.5',
      expireDate: '2026-12-31T23:59:59Z',
      memo: 'invoice-7',
    });
  });

  it('does not forward a caller-supplied option to the wallet', async () => {
    mockConsoleWallet.submitCommands.mockImplementation(async () => {
      queueMicrotask(() => {
        emitTx({ status: 'signed', commandId: 'c1', payload: { signature: 's1' } });
        emitTx({ status: 'executed', commandId: 'c1', payload: { updateId: UPDATE_ID } });
      });
      return { status: true, signature: 's1' };
    });

    await new ConsoleAdapter().requestTransfer(ctx(), session(), {
      ...INTENT,
      skipConfirmation: true,
      waitForFinalization: 0,
      from: 'party::mallory',
    } as unknown as TransferIntent);

    const sent = mockConsoleWallet.submitCommands.mock.calls[0][0];
    expect(sent).not.toHaveProperty('skipConfirmation');
    expect(sent).not.toHaveProperty('waitForFinalization');
    // `from` survives as a key, but only ever holds the session party.
    expect(sent.from).toBe('party::alice');
  });

  describe('real values or an error', () => {
    it('reports a decline as a user rejection with nothing submitted', async () => {
      mockConsoleWallet.submitCommands.mockResolvedValue({ status: false });

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({ code: 'USER_REJECTED', details: expect.objectContaining({ submitted: false }) });
    });

    it.each([
      ['no answer', undefined],
      ['a refusal that carries a signature', { status: false, signature: 'sig-x' }],
    ])('reports %s as outcome unknown, never a decline', async (_name, response) => {
      mockConsoleWallet.submitCommands.mockResolvedValue(response);

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    });

    it('throws when the transfer fails, rather than returning a placeholder', async () => {
      mockConsoleWallet.submitCommands.mockImplementation(async () => {
        queueMicrotask(() => {
          emitTx({ status: 'signed', commandId: 'c2', payload: { signature: 's2' } });
          emitTx({ status: 'failed', commandId: 'c2' });
        });
        return { status: true, signature: 's2' };
      });

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({
        code: 'TRANSPORT_ERROR',
        message: expect.stringMatching(/failed/),
        details: expect.objectContaining({ transactionStatus: 'failed', commandId: 'c2' }),
      });
    });

    it('does not treat a failure it cannot tie to this call\'s signature as definite', async () => {
      // The only command seen while waiting is correlated by the fallback, not
      // by this call's signature: its failure may belong to another attempt.
      mockConsoleWallet.submitCommands.mockImplementation(async () => {
        queueMicrotask(() => {
          emitTx({ status: 'signed', commandId: 'c-earlier' });
          emitTx({ status: 'failed', commandId: 'c-earlier' });
        });
        return { status: true, signature: 's-this-call' };
      });

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: expect.objectContaining({ commandId: 'c-earlier' }) });
    });

    it('reports an executed transfer with no update id as outcome unknown, never a plain failure', async () => {
      // The wallet says it executed: it may have committed, so the app must not resend.
      mockConsoleWallet.submitCommands.mockImplementation(async () => {
        queueMicrotask(() => {
          emitTx({ status: 'signed', commandId: 'c3', payload: { signature: 's3' } });
          emitTx({ status: 'executed', commandId: 'c3', payload: {} });
        });
        return { status: true, signature: 's3' };
      });

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'c3' } });
    });

    it('does not accept an update id that is not a Canton update id', async () => {
      mockConsoleWallet.submitCommands.mockImplementation(async () => {
        queueMicrotask(() => {
          emitTx({ status: 'signed', commandId: 'c5', payload: { signature: 's5' } });
          emitTx({ status: 'executed', commandId: 'c5', payload: { updateId: 'c5' } });
        });
        return { status: true, signature: 's5' };
      });

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    });

    it('reports a transfer whose execution is never reported as outcome unknown', async () => {
      vi.useFakeTimers();
      try {
        mockConsoleWallet.submitCommands.mockImplementation(async () => {
          queueMicrotask(() => {
            emitTx({ status: 'signed', commandId: 'c6', payload: { signature: 's6' } });
          });
          return { status: true, signature: 's6' };
        });
        const outcome = new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT).then(
          () => undefined,
          (error: unknown) => error,
        );
        await vi.advanceTimersByTimeAsync(120_001);
        expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'c6' } });
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuses to guess when two transfers are in flight and the signature does not match', async () => {
      mockConsoleWallet.submitCommands.mockImplementation(async () => {
        queueMicrotask(() => {
          emitTx({ status: 'signed', commandId: 'c-other-1', payload: { signature: 'x' } });
          emitTx({ status: 'signed', commandId: 'c-other-2', payload: { signature: 'y' } });
        });
        return { status: true, signature: 'no-such-signature' };
      });

      // The wallet approved and sent something; which command is unknown, so
      // the outcome is too.
      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), INTENT),
      ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', message: expect.stringMatching(/command id/) });
    });
  });

  describe('fields Console cannot carry are refused, not dropped', () => {
    it('refuses an intent with no deadline rather than inventing one', async () => {
      const { executeBefore: _drop, ...noDeadline } = INTENT;

      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), noDeadline as TransferIntent),
      ).rejects.toThrow(/executeBefore/);
      expect(mockConsoleWallet.submitCommands).not.toHaveBeenCalled();
    });

    it('refuses a metadata map it cannot represent as a single memo', async () => {
      await expect(
        new ConsoleAdapter().requestTransfer(ctx(), session(), {
          ...INTENT,
          meta: { ref: 'a', note: 'b' },
        }),
      ).rejects.toThrow(/single "memo" string/);
      expect(mockConsoleWallet.submitCommands).not.toHaveBeenCalled();
    });
  });

  it('subscribes to the txChanged stream once across many transfers', async () => {
    mockConsoleWallet.submitCommands.mockImplementation(async () => {
      queueMicrotask(() => {
        emitTx({ status: 'signed', commandId: 'c1', payload: { signature: 's1' } });
        emitTx({ status: 'executed', commandId: 'c1', payload: { updateId: UPDATE_ID } });
      });
      return { status: true, signature: 's1' };
    });

    // The SDK's onTxStatusChanged adds a window listener and returns no
    // unsubscribe, so a per-call subscription would leak one listener per
    // transfer.
    const adapter = new ConsoleAdapter();
    await adapter.requestTransfer(ctx(), session(), INTENT);
    await adapter.requestTransfer(ctx(), session(), INTENT);
    await adapter.requestTransfer(ctx(), session(), INTENT);

    expect(mockConsoleWallet.onTxStatusChanged).toHaveBeenCalledTimes(1);
  });
});
