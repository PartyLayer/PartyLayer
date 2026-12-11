// @vitest-environment jsdom
/**
 * Apps that import only @partylayer/sdk must be able to recognize the two
 * outcomes the SDK now reports (blocked window, unknown submission) and read
 * receipts with the same contract the adapters use.
 */
import { describe, expect, it } from 'vitest';
import * as sdk from './index';

describe('@partylayer/sdk receipt and outcome exports', () => {
  it('exports the error classes for blocked windows and unknown outcomes', () => {
    expect(new sdk.PopupBlockedError('connect', { walletId: 'vala' }).code).toBe('POPUP_BLOCKED');
    expect(new sdk.SubmissionOutcomeUnknownError('unknown', { walletId: 'vala' }).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it('exports the shared receipt contract', () => {
    const updateId = '1220' + 'ab'.repeat(32);
    expect(sdk.isCantonUpdateId(updateId)).toBe(true);
    expect(sdk.normalizeWalletReceipt({ updateId }, { commandId: 'cmd-1' })).toMatchObject({ updateId, commandId: 'cmd-1' });
    expect(() => sdk.assertReceiptCorrelation({ commandId: 'other' }, { commandId: 'cmd-1' }))
      .toThrow(expect.objectContaining({ code: 'SUBMISSION_OUTCOME_UNKNOWN' }));
  });
});
