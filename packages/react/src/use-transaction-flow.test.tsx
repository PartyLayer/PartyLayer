// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { PopupBlockedError, SubmissionOutcomeUnknownError, type SubmitTransactionParams, type TxReceipt } from '@partylayer/core';
import { UnresolvedTransactionError, useTransactionFlow, type TransactionFlowRecord, type TransactionConfirmation } from './use-transaction-flow';
import { TransactionHistoryProvider } from './transaction-history';
import type { TransactionJournal } from './transaction-journal';
import type { Session } from '@partylayer/core';

const state = vi.hoisted(() => ({
  session: { walletId: 'vala', partyId: 'alice::party', network: 'devnet', networkMismatch: undefined as unknown } as { sessionId?: string; walletId: string; partyId: string; network: string; networkMismatch?: unknown } | null,
  client: { submitTransaction: vi.fn(), getActiveSession: vi.fn(), on: vi.fn() },
  listeners: new Set<(event: unknown) => void>(),
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => state }));
const input: SubmitTransactionParams = { signedTx: { commandId: 'app-command', commands: [] } };
const receipt: TxReceipt = { submittedAt: 123, commandId: 'app-command' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
beforeEach(() => {
  state.session = { walletId: 'vala', partyId: 'alice::party', network: 'devnet' };
  state.client.submitTransaction.mockReset().mockResolvedValue(receipt);
  state.client.getActiveSession.mockReset().mockImplementation(async () => state.session);
  state.listeners.clear();
  state.client.on.mockReset().mockImplementation((_name: string, listener: (event: unknown) => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  });
});
const emitTx = (event: Record<string, unknown>) => act(async () => { for (const listener of [...state.listeners]) listener({ type: 'tx:status', ...event }); });
const UPDATE = `1220${'ab'.repeat(32)}`;
const LEDGER_UPDATE = `1220${'cd'.repeat(32)}`;
afterEach(cleanup);

describe('transaction lifecycle', () => {
  it.each(['new-session', 'live-mismatch'])('blocks %s while identity lookup is pending, before the wallet write', async kind => {
    state.session = { ...state.session!, sessionId: 'original' };
    const active = deferred<typeof state.session>();
    state.client.getActiveSession.mockReturnValue(active.promise);
    const view = renderHook(() => useTransactionFlow());
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    const live = { ...state.session!, ...(kind === 'new-session' ? { sessionId: 'replacement' } : { networkMismatch: true }) };
    await act(async () => { active.resolve(live); expect((await result).status).toBe('failed'); });
    expect(state.client.submitTransaction).not.toHaveBeenCalled();
  });
  it('separates wallet approval, submission and ledger confirmation', async () => {
    const submission = deferred<TxReceipt>();
    state.client.submitTransaction.mockReturnValue(submission.promise);
    const confirmation = deferred<TransactionConfirmation>();
    const confirm = vi.fn(() => confirmation.promise);
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    await waitFor(() => expect(view.result.current.transaction?.status).toBe('awaitingApproval'));
    await act(async () => { submission.resolve(receipt); });
    await waitFor(() => expect(view.result.current.transaction?.status).toBe('submitted'));
    expect(view.result.current.transaction?.updateId).toBeUndefined();
    await act(async () => { confirmation.resolve({ status: 'confirmed', updateId: LEDGER_UPDATE }); await result; });
    expect(view.result.current.transaction?.status).toBe('confirmed');
    expect(view.result.current.transaction?.updateId).toBe(LEDGER_UPDATE);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('leaves an acknowledgement submitted until an independent lookup confirms it', async () => {
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('submitted');
    expect(result.receipt).toEqual(receipt);
    expect(result.updateId).toBeUndefined();
  });

  it.each([4001, 'USER_REJECTED'])('recognizes explicit user rejection (%s)', async code => {
    state.client.submitTransaction.mockRejectedValue(Object.assign(new Error('Declined'), { code }));
    const view = renderHook(() => useTransactionFlow());
    await act(async () => { expect((await view.result.current.submitTransaction(input)).status).toBe('rejected'); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps a lost response unknown and reconciles without sending again', async () => {
    state.client.submitTransaction.mockRejectedValue(new Error('Timed out after request was accepted'));
    const confirm = vi.fn(async (_parameters: { transaction: TransactionFlowRecord; signal: AbortSignal }): Promise<TransactionConfirmation> => ({ status: 'confirmed', updateId: LEDGER_UPDATE }));
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => { result = await view.result.current.reconcile(result.id); });
    expect(result.status).toBe('confirmed');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].transaction.partyId).toBe('alice::party');
  });

  it('bounds confirmation time and allows a read-only retry after a timeout', async () => {
    const confirm = vi.fn(async ({ signal }: { signal: AbortSignal }): Promise<TransactionConfirmation> => {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      return { status: 'unknown' };
    });
    const view = renderHook(() => useTransactionFlow({ confirm, confirmationTimeoutMs: 10 }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
    confirm.mockResolvedValueOnce({ status: 'confirmed', updateId: LEDGER_UPDATE });
    await act(async () => { result = await view.result.current.reconcile(result.id); });
    expect(result.status).toBe('confirmed');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('blocks duplicate clicks and a changed account before any wallet submission', async () => {
    const active = deferred<typeof state.session>();
    state.client.getActiveSession.mockReturnValue(active.promise);
    const view = renderHook(() => useTransactionFlow());
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    await expect(view.result.current.submitTransaction(input)).rejects.toThrow(/already pending/);
    state.session = { ...state.session!, partyId: 'bob::party' };
    view.rerender();
    await act(async () => { active.resolve(state.session); expect((await result).status).toBe('failed'); });
    expect(state.client.submitTransaction).not.toHaveBeenCalled();
    expect(view.result.current.transactions).toEqual([]);
  });

  it('keeps late submission evidence bound to the original account and does not confirm against the new one', async () => {
    const pending = deferred<TxReceipt>();
    state.client.submitTransaction.mockReturnValue(pending.promise);
    const confirm = vi.fn(async (): Promise<TransactionConfirmation> => ({ status: 'confirmed', updateId: 'x' }));
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let submitted!: Promise<TransactionFlowRecord>;
    act(() => { submitted = view.result.current.submitTransaction(input); });
    await waitFor(() => expect(state.client.submitTransaction).toHaveBeenCalled());
    state.session = { ...state.session!, partyId: 'bob::party' };
    view.rerender();
    let result!: TransactionFlowRecord;
    await act(async () => { pending.resolve(receipt); result = await submitted; });
    expect(result.partyId).toBe('alice::party');
    expect(result.status).toBe('submitted');
    expect(confirm).not.toHaveBeenCalled();
    expect(view.result.current.transaction).toBeNull();
    await expect(view.result.current.reconcile(result.id)).rejects.toThrow(/does not belong/);
  });

  it('does not turn a missing/conflicting ledger id or a read error into confirmation', async () => {
    state.client.submitTransaction.mockResolvedValue({ ...receipt, updateId: 'original' });
    const confirm = vi.fn(async (): Promise<TransactionConfirmation> => ({ status: 'confirmed', updateId: 'different' }));
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
    confirm.mockRejectedValueOnce(new Error('Ledger unavailable'));
    await act(async () => { result = await view.result.current.reconcile(result.id); });
    expect(result.status).toBe('unknown');
    expect(result.updateId).toBeUndefined();
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps an authoritative ledger failure distinct from submission uncertainty', async () => {
    const confirm = vi.fn(async (): Promise<TransactionConfirmation> => ({ status: 'failed', reason: 'Ledger rejected command' }));
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('failed');
    await act(async () => { await view.result.current.reconcile(result.id); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps late results out of a replacement client even when the account identity is unchanged', async () => {
    const original = state.client;
    const pending = deferred<TxReceipt>();
    original.submitTransaction.mockReturnValue(pending.promise);
    const view = renderHook(() => useTransactionFlow());
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    await waitFor(() => expect(original.submitTransaction).toHaveBeenCalled());
    state.client = { getActiveSession: vi.fn(async () => state.session), submitTransaction: vi.fn(), on: vi.fn(() => () => {}) };
    try {
      view.rerender();
      expect(view.result.current.transaction).toBeNull();
      await act(async () => { pending.resolve(receipt); await result; });
      expect(view.result.current.transaction).toBeNull();
      expect(state.client.submitTransaction).not.toHaveBeenCalled();
    } finally { state.client = original; }
  });

  it('aborts only the read-only confirmation on unmount and retains an unknown outcome', async () => {
    let stopped = false;
    const confirm = vi.fn(async ({ signal }: { signal: AbortSignal }): Promise<TransactionConfirmation> => {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { stopped = true; resolve(); }, { once: true }));
      return { status: 'unknown' };
    });
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    view.unmount();
    expect((await result).status).toBe('unknown');
    expect(stopped).toBe(true);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid confirmation configuration before submitting anything', async () => {
    const view = renderHook(() => useTransactionFlow({ confirmationTimeoutMs: 0 }));
    await expect(view.result.current.submitTransaction(input)).rejects.toThrow(/confirmationTimeoutMs/);
    expect(state.client.submitTransaction).not.toHaveBeenCalled();
  });
});

describe('submission outcome classification', () => {
  it.each(['failed', 'rejected', 'FAILED'])('records an explicit ledger verdict (%s) as failed, not rejected or unknown', async transactionStatus => {
    state.client.submitTransaction.mockRejectedValue(Object.assign(new Error('Command failed'), {
      code: 'TRANSPORT_ERROR', details: { transactionStatus },
    }));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('failed');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([4001, 'USER_REJECTED'])('records a user rejection that also reports transactionStatus rejected (Loop) as rejected (%s)', async code => {
    state.client.submitTransaction.mockRejectedValue(Object.assign(new Error('User rejected the transaction'), {
      code, details: { transactionStatus: 'rejected' },
    }));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('rejected');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('records a user-coded rejection after the wallet already submitted as failed, not rejected', async () => {
    state.client.submitTransaction.mockRejectedValue(Object.assign(new Error('Rejected by ledger'), {
      code: 'USER_REJECTED', details: { transactionStatus: 'rejected', submitted: true },
    }));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('failed');
  });

  it('records an error that proves nothing was submitted as failed, not unknown', async () => {
    state.client.submitTransaction
      .mockRejectedValueOnce(Object.assign(new Error('Wallet could not prepare the command'), { code: 'TRANSPORT_ERROR', details: { submitted: false } }))
      .mockResolvedValueOnce(receipt);
    const view = renderHook(() => useTransactionFlow({ blockWhileUnknown: true }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('failed');
    expect(view.result.current.hasUnresolved).toBe(false);
    // Not blocked: the user can send again because nothing reached the ledger.
    await act(async () => { expect((await view.result.current.submitTransaction(input)).status).toBe('submitted'); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
  });

  it('keeps SUBMISSION_OUTCOME_UNKNOWN unknown even when details say submitted is false', async () => {
    state.client.submitTransaction.mockRejectedValue(new SubmissionOutcomeUnknownError('Lost response', { submitted: false }));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
  });

  it('keeps a submitted user-coded error without a verdict unknown', async () => {
    state.client.submitTransaction.mockRejectedValue(Object.assign(new Error('Closed after submit'), {
      code: 'USER_REJECTED', details: { submitted: true },
    }));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
  });

  it('records SUBMISSION_OUTCOME_UNKNOWN as unknown and never resubmits', async () => {
    state.client.submitTransaction.mockRejectedValue(new SubmissionOutcomeUnknownError('Lost response', { commandId: 'app-command' }));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('records a blocked approval window as failed: nothing reached the wallet', async () => {
    state.client.submitTransaction.mockRejectedValue(new PopupBlockedError('submitTransaction'));
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('failed');
  });
});

describe('submitTimeoutMs', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('records unknown and releases the lock at the deadline without cancelling or resubmitting', async () => {
    vi.useFakeTimers();
    const submission = deferred<TxReceipt>();
    state.client.submitTransaction.mockReturnValue(submission.promise);
    const confirm = vi.fn(async (): Promise<TransactionConfirmation> => ({ status: 'unknown' }));
    const view = renderHook(() => useTransactionFlow({ submitTimeoutMs: 1_000, confirm }));
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    const record = await result;
    expect(record.status).toBe('unknown');
    expect((record.error as { code?: string }).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(view.result.current.isPending).toBe(false);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);

    // The late wallet answer refines the same record; nothing is sent again.
    await act(async () => { submission.resolve(receipt); await vi.advanceTimersByTimeAsync(0); });
    expect(view.result.current.transaction?.id).toBe(record.id);
    expect(view.result.current.transaction?.receipt).toEqual(receipt);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not change a receipt that arrives before the deadline', async () => {
    vi.useFakeTimers();
    const view = renderHook(() => useTransactionFlow({ submitTimeoutMs: 1_000 }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('submitted');
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(view.result.current.transaction?.status).toBe('submitted');
  });

  it('rejects an invalid deadline before submitting anything', async () => {
    const view = renderHook(() => useTransactionFlow({ submitTimeoutMs: -1 }));
    await expect(view.result.current.submitTransaction(input)).rejects.toThrow(/submitTimeoutMs/);
    expect(state.client.submitTransaction).not.toHaveBeenCalled();
  });
});

describe('blockWhileUnknown', () => {
  const lost = () => state.client.submitTransaction.mockRejectedValueOnce(new SubmissionOutcomeUnknownError('Lost response'));

  it('is off by default: an explicit new submission after an unknown outcome is still sent (documented behaviour)', async () => {
    lost();
    const view = renderHook(() => useTransactionFlow());
    await act(async () => { expect((await view.result.current.submitTransaction(input)).status).toBe('unknown'); });
    expect(view.result.current.hasUnresolved).toBe(true);
    await act(async () => { expect((await view.result.current.submitTransaction(input)).status).toBe('submitted'); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
  });

  it('refuses a new submission while an earlier outcome is unknown, without calling the wallet', async () => {
    lost();
    const view = renderHook(() => useTransactionFlow({ blockWhileUnknown: true }));
    let first!: TransactionFlowRecord;
    await act(async () => { first = await view.result.current.submitTransaction(input); });
    expect(first.status).toBe('unknown');
    expect(view.result.current.hasUnresolved).toBe(true);
    const refused = view.result.current.submitTransaction(input);
    await expect(refused).rejects.toBeInstanceOf(UnresolvedTransactionError);
    await expect(refused).rejects.toMatchObject({ code: 'UNRESOLVED_TRANSACTION', transactionId: first.id });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    expect(view.result.current.isPending).toBe(false);
  });

  it('allows the next submission once reconcile resolves the unknown outcome', async () => {
    lost();
    const confirm = vi.fn(async (): Promise<TransactionConfirmation> => ({ status: 'confirmed', updateId: LEDGER_UPDATE }));
    const view = renderHook(() => useTransactionFlow({ blockWhileUnknown: true, confirm }));
    let first!: TransactionFlowRecord;
    await act(async () => { first = await view.result.current.submitTransaction(input); });
    await act(async () => { expect((await view.result.current.reconcile(first.id)).status).toBe('confirmed'); });
    expect(view.result.current.hasUnresolved).toBe(false);
    await act(async () => { await view.result.current.submitTransaction(input); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
  });

  it('allows the next submission after acknowledgeUnknown, which never touches the wallet', async () => {
    lost();
    const view = renderHook(() => useTransactionFlow({ blockWhileUnknown: true }));
    let first!: TransactionFlowRecord;
    await act(async () => { first = await view.result.current.submitTransaction(input); });
    let acknowledged!: TransactionFlowRecord;
    act(() => { acknowledged = view.result.current.acknowledgeUnknown(first.id); });
    expect(acknowledged).toMatchObject({ id: first.id, status: 'failed', acknowledged: true });
    expect(view.result.current.hasUnresolved).toBe(false);
    expect(() => view.result.current.acknowledgeUnknown(first.id)).toThrow(/unknown outcome/);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    await act(async () => { await view.result.current.submitTransaction(input); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
  });

  it('still lets a late wallet answer update an acknowledged record', async () => {
    vi.useFakeTimers();
    try {
      const submission = deferred<TxReceipt>();
      state.client.submitTransaction.mockReturnValueOnce(submission.promise);
      const view = renderHook(() => useTransactionFlow({ blockWhileUnknown: true, submitTimeoutMs: 1_000 }));
      let result!: Promise<TransactionFlowRecord>;
      act(() => { result = view.result.current.submitTransaction(input); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      const record = await result;
      act(() => { view.result.current.acknowledgeUnknown(record.id); });
      await act(async () => { submission.resolve(receipt); await vi.advanceTimersByTimeAsync(0); });
      expect(view.result.current.transaction).toMatchObject({ id: record.id, status: 'submitted', receipt });
      expect(view.result.current.transaction?.acknowledged).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it('blocks on an unknown record restored from the transaction journal for the same account only', async () => {
    const restored: TransactionFlowRecord = { id: 'restored-1', walletId: 'vala', partyId: 'alice::party', networkId: 'canton:da-devnet',
      status: 'unknown', restored: true, createdAt: Date.now() - 1_000, updatedAt: Date.now(), commandId: 'earlier-command' };
    const journal: TransactionJournal = { load: () => [restored], save: vi.fn(), clear: vi.fn() };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <TransactionHistoryProvider client={state.client} session={state.session as unknown as Session} journal={journal}>{children}</TransactionHistoryProvider>);
    const view = renderHook(() => useTransactionFlow({ blockWhileUnknown: true }), { wrapper });
    await waitFor(() => expect(view.result.current.hasUnresolved).toBe(true));
    await expect(view.result.current.submitTransaction(input)).rejects.toMatchObject({ transactionId: 'restored-1' });
    expect(state.client.submitTransaction).not.toHaveBeenCalled();

    // Another party is not blocked by it.
    state.session = { ...state.session!, partyId: 'bob::party' };
    view.rerender();
    expect(view.result.current.hasUnresolved).toBe(false);
    await act(async () => { await view.result.current.submitTransaction(input); });
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });
});

describe('session pin and command correlation', () => {
  it('pins the wallet call to the checked session and tags it with the app command id', async () => {
    state.session = { ...state.session!, sessionId: 'session-1' };
    const view = renderHook(() => useTransactionFlow());
    await act(async () => { await view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    expect(state.client.submitTransaction).toHaveBeenCalledWith(input, { expectedSessionId: 'session-1', requestCommandId: 'app-command' });
  });

  it('keeps the pre-submit ledger end on the record and refuses an invalid one before the wallet call', async () => {
    const view = renderHook(() => useTransactionFlow());
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input, { commandId: 'app-command', beginExclusive: 77 }); });
    expect(result.beginExclusive).toBe(77);
    await expect(view.result.current.submitTransaction(input, { commandId: 'app-command', beginExclusive: -1 })).rejects.toThrow(/beginExclusive/);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });
});

describe('refining from the wallet\'s tx:status', () => {
  const unknownOutcome = () => state.client.submitTransaction.mockRejectedValue(
    new SubmissionOutcomeUnknownError('lost', { commandId: 'app-command' }));
  async function unknownRecord(parameters: Parameters<typeof useTransactionFlow>[0] = {}) {
    state.session = { ...state.session!, sessionId: 'session-1' };
    unknownOutcome();
    const view = renderHook(() => useTransactionFlow(parameters));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    expect(result.status).toBe('unknown');
    return view;
  }

  it('a committed event with a real update id moves an unknown record on and confirms it read-only', async () => {
    const confirm = vi.fn(async ({ transaction }: { transaction: TransactionFlowRecord }): Promise<TransactionConfirmation> =>
      transaction.receipt?.updateId ? { status: 'confirmed', updateId: transaction.receipt.updateId } : { status: 'unknown' });
    const view = await unknownRecord({ confirm, blockWhileUnknown: true });
    expect(view.result.current.hasUnresolved).toBe(true);
    await emitTx({ sessionId: 'session-1', status: 'committed', commandId: 'app-command', updateId: UPDATE, source: 'wallet' });
    await waitFor(() => expect(view.result.current.transaction?.status).toBe('confirmed'));
    expect(view.result.current.transaction?.updateId).toBe(UPDATE);
    expect(view.result.current.hasUnresolved).toBe(false);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no real update id', { status: 'committed', commandId: 'app-command', updateId: 'app-command', txId: 'app-command' }],
    ['another command', { status: 'committed', commandId: 'other-command', updateId: UPDATE }],
    ['another session', { sessionId: 'session-0', status: 'committed', commandId: 'app-command', updateId: UPDATE }],
    ['a non-terminal status', { status: 'submitted', commandId: 'app-command', source: 'wallet' }],
    ['a failure the client derived from another call', { status: 'failed', commandId: 'app-command' }],
  ])('ignores %s', async (_name, event) => {
    const view = await unknownRecord();
    await emitTx({ sessionId: 'session-1', ...event });
    expect(view.result.current.transaction?.status).toBe('unknown');
    expect(view.result.current.transaction?.receipt).toBeUndefined();
  });

  it.each(['failed', 'rejected'] as const)('ends an unknown record when the wallet itself reports %s', async status => {
    const view = await unknownRecord({ blockWhileUnknown: true });
    await emitTx({ sessionId: 'session-1', status, commandId: 'app-command', source: 'wallet' });
    expect(view.result.current.transaction?.status).toBe(status);
    expect(view.result.current.hasUnresolved).toBe(false);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('refines a record restored from the journal', async () => {
    state.session = { ...state.session!, sessionId: 'session-2' };
    const restored: TransactionFlowRecord = { id: 'restored-1', walletId: 'vala', partyId: 'alice::party', networkId: 'canton:da-devnet',
      status: 'unknown', restored: true, createdAt: Date.now() - 1_000, updatedAt: Date.now(), commandId: 'earlier-command', beginExclusive: 9 };
    const journal: TransactionJournal = { load: () => [restored], save: vi.fn(), clear: vi.fn() };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <TransactionHistoryProvider client={state.client} session={state.session as unknown as Session} journal={journal}>{children}</TransactionHistoryProvider>);
    const view = renderHook(() => useTransactionFlow(), { wrapper });
    await waitFor(() => expect(view.result.current.hasUnresolved).toBe(true));
    await emitTx({ sessionId: 'session-2', status: 'committed', commandId: 'earlier-command', updateId: UPDATE, source: 'wallet' });
    expect(view.result.current.transaction).toMatchObject({ status: 'submitted', beginExclusive: 9, receipt: { updateId: UPDATE } });
  });

  it('adds an update id the wallet pushed before its own acknowledgement returned', async () => {
    state.session = { ...state.session!, sessionId: 'session-1' };
    const submission = deferred<TxReceipt>();
    state.client.submitTransaction.mockReturnValue(submission.promise);
    const view = renderHook(() => useTransactionFlow());
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    await waitFor(() => expect(view.result.current.transaction?.status).toBe('awaitingApproval'));
    await emitTx({ sessionId: 'session-1', status: 'committed', commandId: 'app-command', updateId: UPDATE, source: 'wallet' });
    expect(view.result.current.transaction?.status).toBe('awaitingApproval');
    await act(async () => { submission.resolve({ submittedAt: 5 }); await result; });
    expect(view.result.current.transaction).toMatchObject({ status: 'submitted', receipt: { submittedAt: 5, updateId: UPDATE } });
  });

  /** A submission still awaiting the wallet, with the app command id. */
  async function pendingSubmission(parameters: Parameters<typeof useTransactionFlow>[0] = {}) {
    state.session = { ...state.session!, sessionId: 'session-1' };
    const submission = deferred<TxReceipt>();
    let fail!: (reason: unknown) => void;
    const request = new Promise<TxReceipt>((resolve, reject) => { submission.promise.then(resolve); fail = reject; });
    state.client.submitTransaction.mockReturnValue(request);
    const view = renderHook(() => useTransactionFlow(parameters));
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    // Flushes microtasks only, so it also works under fake timers.
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(view.result.current.transaction?.status).toBe('awaitingApproval');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    return { view, result: () => result, resolve: submission.resolve, fail };
  }

  it.each(['failed', 'rejected'] as const)('keeps a wallet %s pushed while awaiting approval and applies it when the call fails without a verdict', async status => {
    const flow = await pendingSubmission({ blockWhileUnknown: true });
    await emitTx({ sessionId: 'session-1', status, commandId: 'app-command', source: 'wallet' });
    expect(flow.view.result.current.transaction?.status).toBe('awaitingApproval');
    await act(async () => { flow.fail(new Error('Transaction failed: insufficient funds')); await flow.result(); });
    expect(flow.view.result.current.transaction?.status).toBe(status);
    expect(flow.view.result.current.hasUnresolved).toBe(false);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('applies a wallet failure pushed while awaiting approval when the call answers with only an acknowledgement', async () => {
    const flow = await pendingSubmission();
    await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command', source: 'wallet' });
    await act(async () => { flow.resolve({ submittedAt: 5 }); await flow.result(); });
    expect(flow.view.result.current.transaction?.status).toBe('failed');
  });

  it('ignores a pushed failure the client derived rather than the wallet', async () => {
    const flow = await pendingSubmission();
    await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command' });
    await act(async () => { flow.fail(new Error('lost')); await flow.result(); });
    expect(flow.view.result.current.transaction?.status).toBe('unknown');
  });

  it('keeps a committed update id pushed while awaiting approval when the call then fails as unknown', async () => {
    const confirm = vi.fn(async ({ transaction }: { transaction: TransactionFlowRecord }): Promise<TransactionConfirmation> =>
      transaction.receipt?.updateId ? { status: 'confirmed', updateId: transaction.receipt.updateId } : { status: 'unknown' });
    const flow = await pendingSubmission({ confirm });
    await emitTx({ sessionId: 'session-1', status: 'committed', commandId: 'app-command', updateId: UPDATE, source: 'wallet' });
    // A contradictory later failure push does not outweigh the committed update id.
    await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command', source: 'wallet' });
    await act(async () => { flow.fail(new SubmissionOutcomeUnknownError('lost', { commandId: 'app-command' })); await flow.result(); });
    await waitFor(() => expect(flow.view.result.current.transaction?.status).toBe('confirmed'));
    expect(flow.view.result.current.transaction?.receipt?.updateId).toBe(UPDATE);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not let a pushed failure override a definite wallet answer of its own', async () => {
    const flow = await pendingSubmission();
    await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command', source: 'wallet' });
    await act(async () => { flow.fail(Object.assign(new Error('Declined'), { code: 4001 })); await flow.result(); });
    expect(flow.view.result.current.transaction?.status).toBe('rejected');
  });

  it('ends the record with a wallet failure pushed before the submit deadline', async () => {
    vi.useFakeTimers();
    try {
      const flow = await pendingSubmission({ submitTimeoutMs: 1_000 });
      await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command', source: 'wallet' });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); await flow.result(); });
      expect(flow.view.result.current.transaction?.status).toBe('failed');
      expect(flow.view.result.current.isPending).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('keeps a committed update id pushed before the submit deadline and confirms it read-only', async () => {
    vi.useFakeTimers();
    try {
      const confirm = vi.fn(async ({ transaction }: { transaction: TransactionFlowRecord }): Promise<TransactionConfirmation> =>
        transaction.receipt?.updateId ? { status: 'confirmed', updateId: transaction.receipt.updateId } : { status: 'unknown' });
      const flow = await pendingSubmission({ submitTimeoutMs: 1_000, confirm });
      await emitTx({ sessionId: 'session-1', status: 'committed', commandId: 'app-command', updateId: UPDATE, source: 'wallet' });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); await flow.result(); });
      expect(flow.view.result.current.transaction).toMatchObject({ status: 'confirmed', updateId: UPDATE });
      expect(flow.view.result.current.isPending).toBe(false);
      // A late definite error does not undo the pushed commit.
      await act(async () => { flow.fail(Object.assign(new Error('ledger'), { details: { transactionStatus: 'failed' } })); });
      expect(flow.view.result.current.transaction).toMatchObject({ status: 'confirmed', updateId: UPDATE });
      expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ['a refusal', () => Object.assign(new Error('Declined'), { code: 4001 })],
    ['a ledger failure', () => Object.assign(new Error('ledger'), { details: { transactionStatus: 'failed' } })],
  ])('keeps a committed update id pushed before %s instead of ending the record', async (_name, failure) => {
    const confirm = vi.fn(async ({ transaction }: { transaction: TransactionFlowRecord }): Promise<TransactionConfirmation> =>
      transaction.receipt?.updateId ? { status: 'confirmed', updateId: transaction.receipt.updateId } : { status: 'unknown' });
    const flow = await pendingSubmission({ confirm });
    await emitTx({ sessionId: 'session-1', status: 'committed', commandId: 'app-command', updateId: UPDATE, source: 'wallet' });
    await act(async () => { flow.fail(failure()); await flow.result(); });
    await waitFor(() => expect(flow.view.result.current.transaction?.status).toBe('confirmed'));
    expect(flow.view.result.current.transaction?.receipt?.updateId).toBe(UPDATE);
  });

  it('never confirms a lookup that returns something other than a Canton update id', async () => {
    const confirm = vi.fn(async (): Promise<TransactionConfirmation> => ({ status: 'confirmed', updateId: 'cmd-1' }));
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: TransactionFlowRecord;
    await act(async () => { result = await view.result.current.submitTransaction(input); });
    expect(result.status).toBe('unknown');
    expect(result.updateId).toBeUndefined();
  });

  /**
   * Attempt 1 with the app command id passes the submit deadline and is
   * acknowledged; the same command is then sent again and is still awaiting
   * the wallet. Returns attempt 2.
   */
  async function resentAfterDeadline() {
    state.session = { ...state.session!, sessionId: 'session-1' };
    state.client.submitTransaction.mockReturnValueOnce(new Promise<TxReceipt>(() => { /* never answers */ }));
    const view = renderHook(() => useTransactionFlow({ submitTimeoutMs: 1_000 }));
    let first!: Promise<TransactionFlowRecord>;
    act(() => { first = view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    const attempt1 = await first;
    expect(attempt1.status).toBe('unknown');
    act(() => { view.result.current.acknowledgeUnknown(attempt1.id); });
    let fail!: (reason: unknown) => void;
    let answer!: (value: TxReceipt) => void;
    state.client.submitTransaction.mockReturnValueOnce(new Promise<TxReceipt>((resolve, reject) => { answer = resolve; fail = reject; }));
    let second!: Promise<TransactionFlowRecord>;
    act(() => { second = view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(view.result.current.transaction?.status).toBe('awaitingApproval');
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
    return { view, attempt1, result: () => second, answer: (value: TxReceipt) => answer(value), fail: (reason: unknown) => fail(reason) };
  }

  it('does not let a failure pushed during a resend end the resend when it only gets an acknowledgement', async () => {
    vi.useFakeTimers();
    try {
      const flow = await resentAfterDeadline();
      // This may be attempt 1's late outcome: the command id alone cannot tell.
      await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command', source: 'wallet' });
      await act(async () => { flow.answer({ submittedAt: 5, commandId: 'app-command' }); await flow.result(); });
      expect(flow.view.result.current.transaction?.status).toBe('submitted');
      expect(flow.view.result.current.transaction?.id).not.toBe(flow.attempt1.id);
      expect(state.client.submitTransaction).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('keeps a resend unknown when a failure was pushed during it and the call ends without a verdict', async () => {
    vi.useFakeTimers();
    try {
      const flow = await resentAfterDeadline();
      await emitTx({ sessionId: 'session-1', status: 'rejected', commandId: 'app-command', source: 'wallet' });
      await act(async () => { flow.fail(new Error('lost')); await flow.result(); });
      expect(flow.view.result.current.transaction?.status).toBe('unknown');
    } finally { vi.useRealTimers(); }
  });

  it('does not end a resent submission with a failure pushed after it was acknowledged', async () => {
    vi.useFakeTimers();
    try {
      const flow = await resentAfterDeadline();
      await act(async () => { flow.answer({ submittedAt: 5, commandId: 'app-command' }); await flow.result(); });
      expect(flow.view.result.current.transaction?.status).toBe('submitted');
      await emitTx({ sessionId: 'session-1', status: 'failed', commandId: 'app-command', source: 'wallet' });
      expect(flow.view.result.current.transaction?.status).toBe('submitted');
    } finally { vi.useRealTimers(); }
  });

  it('looks again when the wallet reports the commit during a running lookup', async () => {
    state.session = { ...state.session!, sessionId: 'session-1' };
    const first = deferred<TransactionConfirmation>();
    const confirm = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementation(async ({ transaction }: { transaction: TransactionFlowRecord }) =>
        ({ status: 'confirmed', updateId: transaction.receipt!.updateId! }));
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input, { commandId: 'app-command' }); });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await emitTx({ sessionId: 'session-1', status: 'committed', commandId: 'app-command', updateId: UPDATE, source: 'wallet' });
    await act(async () => { first.resolve({ status: 'unknown', reason: 'not yet visible' }); await result; });
    await waitFor(() => expect(view.result.current.transaction?.status).toBe('confirmed'));
    expect(view.result.current.transaction?.updateId).toBe(UPDATE);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('counts a submission still awaiting the wallet as unresolved, for another flow on the same account too', async () => {
    const submission = deferred<TxReceipt>();
    state.client.submitTransaction.mockReturnValueOnce(submission.promise);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <TransactionHistoryProvider client={state.client} session={state.session as unknown as Session}>{children}</TransactionHistoryProvider>);
    const view = renderHook(() => ({ first: useTransactionFlow(), second: useTransactionFlow({ blockWhileUnknown: true }) }), { wrapper });
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.first.submitTransaction(input, { commandId: 'app-command' }); });
    await waitFor(() => expect(view.result.current.first.transaction?.status).toBe('awaitingApproval'));
    expect(view.result.current.first.hasUnresolved).toBe(true);
    expect(view.result.current.second.hasUnresolved).toBe(true);
    // Another flow (a remounted form, for example) cannot send a second transfer meanwhile.
    await expect(view.result.current.second.submitTransaction(input)).rejects.toBeInstanceOf(UnresolvedTransactionError);
    expect(state.client.submitTransaction).toHaveBeenCalledTimes(1);
    await act(async () => { submission.resolve(receipt); await result; });
    expect(view.result.current.second.hasUnresolved).toBe(false);
  });

  it('with a confirm reader, counts a submitted transfer whose ledger check is still running as unresolved', async () => {
    const confirmation = deferred<TransactionConfirmation>();
    const confirm = vi.fn(() => confirmation.promise);
    const view = renderHook(() => useTransactionFlow({ confirm }));
    let result!: Promise<TransactionFlowRecord>;
    act(() => { result = view.result.current.submitTransaction(input); });
    await waitFor(() => expect(view.result.current.transaction?.status).toBe('submitted'));
    expect(view.result.current.hasUnresolved).toBe(true);
    await act(async () => { confirmation.resolve({ status: 'confirmed', updateId: LEDGER_UPDATE }); await result; });
    expect(view.result.current.hasUnresolved).toBe(false);
  });
});
