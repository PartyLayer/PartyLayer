import { describe, it, expect } from 'vitest';
import {
  jsonRpcError,
  mapSubmitError,
  mapUnknownErrorToPartyLayerError,
  SubmissionOutcomeUnknownError,
  submissionErrorOutcome,
  TransactionRejectedError,
  InsufficientTrafficError,
  transactionRejected,
} from './index';

const wrapped = (code: number, data?: unknown) =>
  Object.assign(new Error('gateway answered with an error'), { error: { code, message: `wallet said ${code}`, ...(data ? { data } : {}) } });

describe('jsonRpcError', () => {
  it('reads a top-level JSON-RPC error', () => {
    expect(jsonRpcError(Object.assign(new Error('m'), { code: -32003, data: 1 }))).toEqual({ code: -32003, message: 'm', data: 1 });
  });
  it('reads the standard error object a client keeps at err.error', () => {
    expect(jsonRpcError(wrapped(4100, { a: 1 }))).toEqual({ code: 4100, message: 'wallet said 4100', data: { a: 1 } });
  });
  it.each([
    ['a plain Error', new Error('x')],
    ['a string code', Object.assign(new Error('x'), { code: 'TIMEOUT' })],
    ['a non-numeric nested code', Object.assign(new Error('x'), { error: { code: '4001' } })],
    ['null', null],
  ])('ignores %s', (_name, err) => {
    expect(jsonRpcError(err)).toBeUndefined();
  });
});

describe('mapSubmitError', () => {
  it('turns -32003 into a definite failure carrying the command id', () => {
    for (const err of [Object.assign(new Error('rejected'), { code: -32003 }), wrapped(-32003)]) {
      const mapped = mapSubmitError(err, { commandId: 'cmd-1' }, 'w');
      expect(mapped).toBeInstanceOf(TransactionRejectedError);
      expect(mapped).toMatchObject({ details: { transactionStatus: 'failed', rpcCode: -32003, walletId: 'w', commandId: 'cmd-1' } });
    }
  });
  it('turns an ambiguous error after dispatch into an unknown outcome', () => {
    for (const err of [Object.assign(new Error('internal'), { code: -32603 }), wrapped(-32603)]) {
      expect(mapSubmitError(err, { commandId: 'cmd-1' }, 'w')).toBeInstanceOf(SubmissionOutcomeUnknownError);
    }
  });
  it('returns a definite wallet error unchanged', () => {
    const err = wrapped(-32602);
    expect(mapSubmitError(err, { commandId: 'cmd-1' }, 'w')).toBe(err);
  });
});

describe('mapUnknownErrorToPartyLayerError reads err.error', () => {
  it('maps a nested 4001 to USER_REJECTED', () => {
    expect(mapUnknownErrorToPartyLayerError(wrapped(4001), { phase: 'submitTransaction' }).code).toBe('USER_REJECTED');
  });
});

describe('submissionErrorOutcome', () => {
  it('calls an error failed only when it proves nothing committed', () => {
    expect(submissionErrorOutcome({ code: 'USER_REJECTED' })).toBe('rejected');
    expect(submissionErrorOutcome({ code: 4001 })).toBe('rejected');
    expect(submissionErrorOutcome({ code: 'USER_REJECTED', details: { submitted: true } })).toBe('unknown');
    expect(submissionErrorOutcome({ code: 'TRANSPORT_ERROR', details: { transactionStatus: 'failed' } })).toBe('failed');
    expect(submissionErrorOutcome({ code: -32003 })).toBe('failed');
    expect(submissionErrorOutcome({ code: 'TRANSPORT_ERROR', details: { submitted: false } })).toBe('failed');
    expect(submissionErrorOutcome({ code: 'POPUP_BLOCKED' })).toBe('failed');
    expect(submissionErrorOutcome({ code: 'CAPABILITY_NOT_SUPPORTED' })).toBe('failed');
  });
  it.each(['SUBMISSION_OUTCOME_UNKNOWN', 'TIMEOUT', 'TRANSPORT_ERROR', 'SESSION_EXPIRED', 'INTERNAL_ERROR', -32002, -32603])(
    'keeps %s unknown', (code) => {
      expect(submissionErrorOutcome({ code })).toBe('unknown');
    });
  it('keeps a plain error or nothing unknown', () => {
    expect(submissionErrorOutcome(new Error('Failed to fetch'))).toBe('unknown');
    expect(submissionErrorOutcome(null)).toBe('unknown');
  });
});
