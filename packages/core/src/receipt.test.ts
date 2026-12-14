import { describe, expect, it } from 'vitest';
import { assertReceiptCorrelation, isCantonUpdateId, normalizeWalletReceipt } from './receipt';

const UPDATE = '1220' + 'ab'.repeat(32);
const OTHER_UPDATE = '1220' + 'cd'.repeat(32);
const COMMAND = '9beaf047-87ad-422e-a4f7-487010432af7';

describe('normalizeWalletReceipt', () => {
  it('reads the update id from every wallet shape', () => {
    for (const result of [
      { tx: { status: 'executed', commandId: COMMAND, payload: { updateId: UPDATE, completionOffset: 3 } } },
      { updateId: UPDATE },
      { transactionHash: UPDATE },
      { txId: UPDATE },
    ]) {
      expect(normalizeWalletReceipt(result, { commandId: COMMAND })).toMatchObject({
        commandId: COMMAND, updateId: UPDATE, transactionHash: UPDATE,
      });
    }
  });

  it('never takes a UUID or the command id as an update id', () => {
    for (const result of [{ updateId: COMMAND }, { updateId: 'a744f0dc-bb37-4b14-b8b1-f3a2ac653dae' }, { txId: COMMAND }]) {
      const receipt = normalizeWalletReceipt(result, { commandId: COMMAND });
      expect(receipt.updateId).toBeUndefined();
      expect(receipt.transactionHash).toBeUndefined();
      expect(receipt.reportedUpdateId).toBeUndefined();
    }
  });

  it('keeps a non-Canton explicit id opaque as reportedUpdateId', () => {
    const receipt = normalizeWalletReceipt({ updateId: 'wallet-ref-7', completionOffset: 2 }, { commandId: COMMAND });
    expect(receipt).toMatchObject({ commandId: COMMAND, reportedUpdateId: 'wallet-ref-7' });
    expect(receipt.updateId).toBeUndefined();
    expect(receipt.completionOffset).toBeUndefined();
  });

  it.each(['FAILED', 'Rejected', 'failed'])('treats an explicit %s status as terminal', (status) => {
    expect(() => normalizeWalletReceipt({ status, updateId: UPDATE }, { commandId: COMMAND, walletId: 'w' }))
      .toThrow(expect.objectContaining({
        code: 'TRANSACTION_REJECTED',
        details: { transactionStatus: status.toLowerCase(), commandId: COMMAND, walletId: 'w', updateId: UPDATE },
      }));
  });

  it('treats a top-level error as a failure, not a receipt', () => {
    expect(() => normalizeWalletReceipt({ error: { message: 'insufficient funds' } }, { walletId: 'send' }))
      .toThrow(expect.objectContaining({ code: 'TRANSACTION_REJECTED', details: expect.objectContaining({ transactionStatus: 'failed' }) }));
  });

  it('invents nothing for an empty acknowledgement', () => {
    expect(normalizeWalletReceipt(null)).toEqual({ submittedAt: expect.any(Number) });
  });
});

describe('assertReceiptCorrelation', () => {
  it('names every identifier when the wallet reports another command', () => {
    expect(() => assertReceiptCorrelation(
      { tx: { commandId: 'wallet-cmd', payload: { updateId: UPDATE } } },
      { commandId: COMMAND, walletId: 'w' },
    )).toThrow(expect.objectContaining({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
      details: { walletId: 'w', commandId: COMMAND, reportedCommandId: 'wallet-cmd', updateId: UPDATE },
    }));
  });

  it('reports two different update ids as unknown, with both', () => {
    expect(() => assertReceiptCorrelation({ updateId: OTHER_UPDATE, tx: { payload: { updateId: UPDATE } } }, { commandId: COMMAND }))
      .toThrow(expect.objectContaining({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: COMMAND, updateIds: [UPDATE, OTHER_UPDATE] } }));
  });

  it('recognizes Canton update ids only', () => {
    expect(isCantonUpdateId(UPDATE)).toBe(true);
    expect(isCantonUpdateId(COMMAND)).toBe(false);
    expect(isCantonUpdateId('0x' + 'ab'.repeat(32))).toBe(false);
  });
});
