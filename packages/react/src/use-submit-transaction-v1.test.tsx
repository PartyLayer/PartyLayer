// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSubmitTransaction } from './hooks';

const state = vi.hoisted(() => ({ client: { submitTransaction: vi.fn() } }));
vi.mock('./context', () => ({ usePartyLayerContext: () => state }));

describe('v1 useSubmitTransaction', () => {
  it('refuses a second call while the first runs, without reaching the wallet', async () => {
    let finish!: (value: unknown) => void;
    state.client.submitTransaction.mockReset().mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const { result } = renderHook(() => useSubmitTransaction());
    let first!: Promise<unknown>;
    act(() => { first = result.current.submitTransaction({ signedTx: { commands: [] } }); });
    let second: unknown;
    await act(async () => { second = await result.current.submitTransaction({ signedTx: { commands: [] } }); });
    expect(second).toBeNull();
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ submittedAt: 1 }); await first; });
  });

  it.each([
    ['SUBMISSION_OUTCOME_UNKNOWN', {}, 'unknown'],
    ['TIMEOUT', {}, 'unknown'],
    ['USER_REJECTED', {}, 'rejected'],
    ['TRANSPORT_ERROR', { transactionStatus: 'failed' }, 'failed'],
  ])('tells an unknown outcome from a failure (%s)', async (code, details, outcome) => {
    state.client.submitTransaction.mockReset().mockRejectedValue(Object.assign(new Error('x'), { code, details }));
    const { result } = renderHook(() => useSubmitTransaction());
    await act(async () => { await result.current.submitTransaction({ signedTx: { commands: [] } }); });
    expect(result.current.outcome).toBe(outcome);
  });

  it('refuses every later call after an unknown outcome until acknowledgeUnknown()', async () => {
    state.client.submitTransaction.mockReset()
      .mockRejectedValueOnce(Object.assign(new Error('Lost response'), { code: 'SUBMISSION_OUTCOME_UNKNOWN' }))
      .mockResolvedValue({ submittedAt: 1 });
    const { result } = renderHook(() => useSubmitTransaction());
    await act(async () => { await result.current.submitTransaction({ signedTx: { commands: [] } }); });
    expect(result.current.outcome).toBe('unknown');
    expect(result.current.hasUnresolved).toBe(true);
    let second: unknown = 'not called';
    await act(async () => { second = await result.current.submitTransaction({ signedTx: { commands: [] } }); });
    expect(second).toBeNull();
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    // The unknown outcome stays on display; the refusal is its own error.
    expect(result.current.outcome).toBe('unknown');
    expect(result.current.error).toMatchObject({ code: 'UNRESOLVED_TRANSACTION' });
    act(() => { result.current.acknowledgeUnknown(); });
    expect(result.current.hasUnresolved).toBe(false);
    expect(result.current.outcome).toBeNull();
    await act(async () => { expect(await result.current.submitTransaction({ signedTx: { commands: [] } })).toEqual({ submittedAt: 1 }); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
  });

  it('does not block after a rejection', async () => {
    state.client.submitTransaction.mockReset()
      .mockRejectedValueOnce(Object.assign(new Error('Declined'), { code: 'USER_REJECTED' }))
      .mockResolvedValue({ submittedAt: 1 });
    const { result } = renderHook(() => useSubmitTransaction());
    await act(async () => { await result.current.submitTransaction({ signedTx: { commands: [] } }); });
    expect(result.current.hasUnresolved).toBe(false);
    await act(async () => { await result.current.submitTransaction({ signedTx: { commands: [] } }); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
  });
});
