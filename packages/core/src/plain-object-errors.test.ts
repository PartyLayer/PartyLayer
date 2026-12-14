import { describe, it, expect } from 'vitest';
import {
  mapUnknownErrorToPartyLayerError,
  mapSubmitError,
  submissionErrorOutcome,
  toTransferIntent,
  transactionRejected,
  InsufficientTrafficError,
  InvalidRequestError,
  TransactionRejectedError,
  UserRejectedError,
  type ErrorMappingContext,
} from './index';

const phases: ErrorMappingContext['phase'][] = [
  'connect', 'restore', 'signMessage', 'signTransaction', 'submitTransaction', 'ledgerApi', 'requestTransfer',
];

// A wallet rejecting with a plain JSON-RPC object, the CIP-0103 / EIP-1193
// shape, is read exactly as an Error carrying the same code.
describe('plain-object wallet errors', () => {
  const cases: Array<[number, string]> = [
    [4001, 'USER_REJECTED'],
    [4200, 'CAPABILITY_NOT_SUPPORTED'],
    [-32601, 'CAPABILITY_NOT_SUPPORTED'],
    [4900, 'TRANSPORT_ERROR'],
    [-32002, 'TRANSPORT_ERROR'],
    [-32003, 'TRANSACTION_REJECTED'],
    [-32602, 'TRANSPORT_ERROR'],
    [-32603, 'TRANSPORT_ERROR'],
  ];
  for (const phase of phases) {
    it.each(cases)(`${phase}: plain { code: %i } maps like an Error with that code (%s)`, (code, expected) => {
      const plain = { code, message: 'wallet said no', data: { reason: 'dismissed' } };
      const asError = Object.assign(new Error('wallet said no'), { code, data: { reason: 'dismissed' } });
      const fromPlain = mapUnknownErrorToPartyLayerError(plain, { phase, walletId: 'send' });
      const fromError = mapUnknownErrorToPartyLayerError(asError, { phase, walletId: 'send' });
      expect(fromPlain.code).toBe(expected);
      expect(fromPlain.code).toBe(fromError.code);
      expect(fromPlain.code).not.toBe('INTERNAL_ERROR');
    });
    it(`${phase}: a nested err.error.code is read too`, () => {
      expect(mapUnknownErrorToPartyLayerError({ error: { code: 4001, message: 'User rejected site connection' } }, { phase }).code)
        .toBe('USER_REJECTED');
    });
  }

  it('the live Send connect cancel becomes USER_REJECTED, not "Unknown error in connect"', () => {
    const err = mapUnknownErrorToPartyLayerError(
      { code: 4001, message: 'User rejected site connection', data: { reason: 'dismissed' } }, { phase: 'connect', walletId: 'send' });
    expect(err).toBeInstanceOf(UserRejectedError);
  });

  it('a plain 4100 after connect is SESSION_EXPIRED', () => {
    expect(mapUnknownErrorToPartyLayerError({ code: 4100, message: 'unauthorized' }, { phase: 'signMessage' }).code).toBe('SESSION_EXPIRED');
  });

  it('a plain object with no numeric code is still an internal error', () => {
    expect(mapUnknownErrorToPartyLayerError({ message: 'x' }, { phase: 'connect' }).code).toBe('INTERNAL_ERROR');
  });

  it('after dispatch, a plain ambiguous code stays unknown and -32003 stays definite', () => {
    expect(submissionErrorOutcome(mapSubmitError({ code: -32603, message: 'boom' }, { commandId: 'c' }, 'w'))).toBe('unknown');
    expect(submissionErrorOutcome(mapSubmitError({ code: -32002, message: 'pending' }, { commandId: 'c' }, 'w'))).toBe('unknown');
    expect(submissionErrorOutcome(mapSubmitError({ code: -32003, message: 'ledger rejected' }, { commandId: 'c' }, 'w'))).toBe('failed');
  });
});

describe('definite ledger rejection (M2)', () => {
  it('-32003 is TRANSACTION_REJECTED, not TRANSPORT_ERROR', () => {
    const err = mapSubmitError({ code: -32003, message: 'ledger rejected' }, { commandId: 'c' }, 'w');
    expect(err).toBeInstanceOf(TransactionRejectedError);
    expect(err).toMatchObject({ code: 'TRANSACTION_REJECTED', details: { transactionStatus: 'failed', rpcCode: -32003, commandId: 'c' } });
    expect(submissionErrorOutcome(err)).toBe('failed');
  });
  it('-32003 naming exhausted traffic is InsufficientTrafficError, still definite', () => {
    const err = transactionRejected({ code: -32003, message: 'Insufficient traffic credits' });
    expect(err).toBeInstanceOf(InsufficientTrafficError);
    expect(err.details).toMatchObject({ transactionStatus: 'failed', rpcCode: -32003 });
    expect(submissionErrorOutcome(err)).toBe('failed');
  });
  it('a numeric transfer amount is INVALID_REQUEST with nothing sent', () => {
    let caught: unknown;
    try { toTransferIntent({ receiver: 'r::1', amount: 10.5, instrumentId: { admin: 'a::1', id: 'Amulet' } }); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(InvalidRequestError);
    expect(caught).toMatchObject({ code: 'INVALID_REQUEST', details: { submitted: false } });
    expect(submissionErrorOutcome(caught)).toBe('failed');
  });
});
