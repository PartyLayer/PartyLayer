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
});
