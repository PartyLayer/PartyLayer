/**
 * Meta-test + worked example: a full connect → submit → finalize flow asserted
 * entirely offline against the mock — no DevNet, no live wallet, no network.
 *
 * This is the canonical example the README points to.
 */

import { describe, it, expect, vi } from 'vitest';
import { createMockWallet, mockUpdateId } from '../mock-wallet';
import { connectMock, recordTxEvents } from '../offline';

describe('offline example — connect → submit → finalize', () => {
  it('drives the whole happy path against the mock and asserts the tx event stream', async () => {
    const provider = createMockWallet();
    const rec = recordTxEvents(provider);

    // 1. connect (offline — resolves immediately)
    const connected = await connectMock(provider);
    expect(connected.isConnected).toBe(true);

    // 2. submit a transaction via the CIP-0103 prepareExecute lifecycle
    await provider.request({ method: 'prepareExecute', params: { commands: [{ CreateCommand: {} }], tx: { hello: 'world' } } });

    // 3. assert the full lifecycle was emitted
    expect(rec.statuses()).toEqual(['pending', 'signed', 'executed']);

    rec.stop();
  });

  it('is deterministic under fake timers with per-method delays', async () => {
    vi.useFakeTimers();
    try {
      const provider = createMockWallet({
        delays: { signTransaction: 100, submitTransaction: 100 },
      });
      const rec = recordTxEvents(provider);

      await connectMock(provider);
      const submit = provider.request({ method: 'prepareExecute', params: { commands: [{ CreateCommand: {} }], tx: {} } });

      // Session validation resolves first; signing still waits for its own delay.
      await vi.advanceTimersByTimeAsync(0);
      expect(rec.statuses()).toEqual(['pending']);
      await vi.advanceTimersByTimeAsync(100);
      expect(rec.statuses()).toEqual(['pending', 'signed']);
      await vi.advanceTimersByTimeAsync(100);
      await submit;
      expect(rec.statuses()).toEqual(['pending', 'signed', 'executed']);

      rec.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an explicit ledger rejection terminates the stream with failed', async () => {
    const provider = createMockWallet({
      scenarios: { submitTransaction: 'ledgerRejected' },
    });
    const rec = recordTxEvents(provider);

    await connectMock(provider);
    await expect(
      provider.request({ method: 'prepareExecute', params: { commands: [{ CreateCommand: {} }], tx: {} } }),
    ).rejects.toMatchObject({ code: -32003 });

    expect(rec.statuses()).toEqual(['pending', 'signed', 'failed']);
    rec.stop();
  });

  it('a user declining a submission refuses before signing (definite 4001)', async () => {
    const provider = createMockWallet({
      scenarios: { submitTransaction: 'userRejected' },
    });
    const rec = recordTxEvents(provider);

    await connectMock(provider);
    await expect(
      provider.request({ method: 'prepareExecute', params: { commands: [{ CreateCommand: {} }], tx: {} } }),
    ).rejects.toMatchObject({ code: 4001 });

    expect(rec.statuses()).toEqual(['pending', 'failed']);
    rec.stop();
  });

  it('commits by default with a well-formed Canton update id', async () => {
    const provider = createMockWallet();
    await connectMock(provider);
    const result = await provider.request<{ tx: { status: string; commandId: string; payload: { updateId: string } } }>({
      method: 'prepareExecuteAndWait', params: { commandId: 'cmd-1', commands: [{ CreateCommand: {} }] },
    });
    expect(result.tx.status).toBe('executed');
    expect(result.tx.payload.updateId).toMatch(/^1220[0-9a-f]{64}$/);
    expect(result.tx.payload.updateId).toBe(mockUpdateId('cmd-1'));
  });

  it('a timeout never invents a terminal failure or ledger completion', async () => {
    const provider = createMockWallet({ scenarios: { submitTransaction: 'transactionTimeout' } });
    const rec = recordTxEvents(provider);
    await connectMock(provider);
    await expect(provider.request({ method: 'prepareExecute', params: { commands: [{ CreateCommand: {} }], tx: {} } })).rejects.toMatchObject({ code: -32603 });
    expect(rec.statuses()).toEqual(['pending', 'signed']);
    rec.stop();
  });
});
