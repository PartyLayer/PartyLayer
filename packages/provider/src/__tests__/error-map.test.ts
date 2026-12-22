import { describe, it, expect } from 'vitest';
import {
  PartyLayerError,
  UserRejectedError,
  TimeoutError,
  InsufficientTrafficError,
  SynchronizerError,
  SubmissionOutcomeUnknownError,
  TransportError,
  RateLimitedError,
  type ErrorCode,
} from '@partylayer/core';
import { toProviderRpcError, toPartyLayerError } from '../error-map';
import { ProviderRpcError, RPC_ERRORS, JSON_RPC_ERRORS } from '../errors';

describe('toProviderRpcError', () => {
  it('should pass through ProviderRpcError', () => {
    const original = new ProviderRpcError('test', 4001);
    const result = toProviderRpcError(original);
    expect(result).toBe(original);
  });

  it('should map UserRejectedError to 4001', () => {
    const err = new UserRejectedError('connect');
    const result = toProviderRpcError(err);
    expect(result.code).toBe(RPC_ERRORS.USER_REJECTED);
    expect(result).toBeInstanceOf(ProviderRpcError);
  });

  it('should map TimeoutError to -32002, as the reference dApp SDK reports a timeout', () => {
    const err = new TimeoutError('connect', 30000);
    const result = toProviderRpcError(err);
    expect(result.code).toBe(JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE);
    expect(result.data).toMatchObject({ originalCode: 'TIMEOUT' });
    // A round trip outside a submission is still a TIMEOUT.
    expect(toPartyLayerError(result, { method: 'connect' }).code).toBe('TIMEOUT');
  });

  it('keeps a wallet JSON-RPC code the client recorded, but never over an unknown outcome', () => {
    const scope = new TransportError('Out of scope', undefined, { phase: 'ledgerApi', walletRpcCode: 4100 });
    expect(toProviderRpcError(scope).code).toBe(4100);
    const unknown = new SubmissionOutcomeUnknownError('Outcome unknown', { walletRpcCode: 4100 });
    expect(toProviderRpcError(unknown).code).toBe(JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE);
  });

  it('should map standard Error to -32603', () => {
    const err = new Error('something broke');
    const result = toProviderRpcError(err);
    expect(result.code).toBe(JSON_RPC_ERRORS.INTERNAL_ERROR);
    expect(result.message).toBe('something broke');
  });

  it('should map RPC-shaped objects', () => {
    const err = { message: 'denied', code: 4001, data: { reason: 'user' } };
    const result = toProviderRpcError(err);
    expect(result.code).toBe(4001);
    expect(result.data).toEqual({ reason: 'user' });
  });

  it.each([-32003, 4100, -32602, 4001])('reads the JSON-RPC error a client keeps at err.error (%s)', code => {
    const err = Object.assign(new Error('gateway error'), { error: { code, message: `wallet said ${code}`, data: { reason: 'x' } } });
    const result = toProviderRpcError(err);
    expect(result.code).toBe(code);
    expect(result.message).toBe(`wallet said ${code}`);
    expect(result.data).toEqual({ reason: 'x' });
  });

  it('should map string errors', () => {
    const result = toProviderRpcError('unknown failure');
    expect(result.code).toBe(JSON_RPC_ERRORS.INTERNAL_ERROR);
    expect(result.message).toBe('unknown failure');
  });
});

describe('toPartyLayerError', () => {
  it('should map 4001 to USER_REJECTED', () => {
    const rpc = new ProviderRpcError('rejected', 4001);
    const result = toPartyLayerError(rpc);
    expect(result).toBeInstanceOf(PartyLayerError);
    expect(result.code).toBe('USER_REJECTED');
  });

  it('should map unknown codes to INTERNAL_ERROR', () => {
    const rpc = new ProviderRpcError('unknown', 9999);
    const result = toPartyLayerError(rpc);
    expect(result.code).toBe('INTERNAL_ERROR');
  });
});

describe('INSUFFICIENT_TRAFFIC mapping', () => {
  it('maps InsufficientTrafficError to -32005 (RATE_LIMIT_EXCEEDED)', () => {
    const err = new InsufficientTrafficError('traffic exhausted');
    const result = toProviderRpcError(err);
    expect(result.code).toBe(JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED);
    expect(result.code).toBe(-32005);
    expect(result).toBeInstanceOf(ProviderRpcError);
  });

  it('maps -32005 back to INSUFFICIENT_TRAFFIC', () => {
    const rpc = new ProviderRpcError('limit exceeded', JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED);
    const result = toPartyLayerError(rpc);
    expect(result.code).toBe('INSUFFICIENT_TRAFFIC');
  });
});

describe('regression: every previously mapped code is unchanged', () => {
  // The exact forward map as it stood before INSUFFICIENT_TRAFFIC was added, asserted
  // so a future edit cannot silently repoint one of them.
  const FORWARD: Record<Exclude<ErrorCode, 'INSUFFICIENT_TRAFFIC' | 'SYNCHRONIZER_ERROR' | 'RATE_LIMITED'>, number> = {
    USER_REJECTED: RPC_ERRORS.USER_REJECTED,
    WALLET_NOT_FOUND: JSON_RPC_ERRORS.RESOURCE_NOT_FOUND,
    ADAPTER_NOT_REGISTERED: JSON_RPC_ERRORS.INVALID_PARAMS,
    WALLET_NOT_INSTALLED: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
    ORIGIN_NOT_ALLOWED: RPC_ERRORS.UNAUTHORIZED,
    SESSION_EXPIRED: RPC_ERRORS.DISCONNECTED,
    CAPABILITY_NOT_SUPPORTED: RPC_ERRORS.UNSUPPORTED_METHOD,
    TRANSPORT_ERROR: JSON_RPC_ERRORS.INTERNAL_ERROR,
    REGISTRY_FETCH_FAILED: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
    REGISTRY_VERIFICATION_FAILED: JSON_RPC_ERRORS.INTERNAL_ERROR,
    REGISTRY_SCHEMA_INVALID: JSON_RPC_ERRORS.INTERNAL_ERROR,
    INTERNAL_ERROR: JSON_RPC_ERRORS.INTERNAL_ERROR,
    NETWORK_MISMATCH: JSON_RPC_ERRORS.INVALID_INPUT,
    // -32000 was "invalid input"; a timeout is -32002, as the reference SDK reports it.
    TIMEOUT: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  };

  it('forward maps TRANSACTION_REJECTED to -32003 and INVALID_REQUEST to -32602', () => {
    expect(toProviderRpcError(new PartyLayerError('x', 'TRANSACTION_REJECTED')).code).toBe(JSON_RPC_ERRORS.TRANSACTION_REJECTED);
    expect(toProviderRpcError(new PartyLayerError('x', 'INVALID_REQUEST')).code).toBe(JSON_RPC_ERRORS.INVALID_PARAMS);
  });

  it('forward maps every legacy code exactly as before', () => {
    for (const [code, expected] of Object.entries(FORWARD)) {
      const result = toProviderRpcError(new PartyLayerError('x', code as ErrorCode));
      expect(result.code, `forward ${code}`).toBe(expected);
    }
  });

  // The reverse map as it stood before, asserted unchanged for a request that
  // dispatches no command. (-32002 from a submission is covered separately.)
  const REVERSE: Array<[number, ErrorCode]> = [
    [RPC_ERRORS.USER_REJECTED, 'USER_REJECTED'],
    [RPC_ERRORS.UNAUTHORIZED, 'ORIGIN_NOT_ALLOWED'],
    [RPC_ERRORS.UNSUPPORTED_METHOD, 'CAPABILITY_NOT_SUPPORTED'],
    [RPC_ERRORS.DISCONNECTED, 'SESSION_EXPIRED'],
    [RPC_ERRORS.CHAIN_DISCONNECTED, 'TRANSPORT_ERROR'],
    [JSON_RPC_ERRORS.INTERNAL_ERROR, 'INTERNAL_ERROR'],
    [JSON_RPC_ERRORS.METHOD_NOT_FOUND, 'CAPABILITY_NOT_SUPPORTED'],
    [JSON_RPC_ERRORS.RESOURCE_NOT_FOUND, 'WALLET_NOT_FOUND'],
    // -32002: the wallet, or a proxy in front of it, is unavailable.
    [JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE, 'TRANSPORT_ERROR'],
    // CIP-0103: -32003 is a rejection by the signing provider or the ledger, never the user.
    [JSON_RPC_ERRORS.TRANSACTION_REJECTED, 'TRANSACTION_REJECTED'],
    // CIP-0103: -32000 is "invalid input", not a timeout.
    [JSON_RPC_ERRORS.INVALID_INPUT, 'INVALID_REQUEST'],
    [JSON_RPC_ERRORS.INVALID_PARAMS, 'INVALID_REQUEST'],
    [JSON_RPC_ERRORS.INVALID_REQUEST, 'INVALID_REQUEST'],
    [JSON_RPC_ERRORS.PARSE_ERROR, 'INVALID_REQUEST'],
    [JSON_RPC_ERRORS.METHOD_NOT_SUPPORTED, 'CAPABILITY_NOT_SUPPORTED'],
    // EIP-1474 -32005 "Request limit exceeded": a method that dispatches no
    // command cannot have run out of traffic.
    [JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED, 'RATE_LIMITED'],
  ];

  it('reverse maps every CIP-0103 code to its meaning', () => {
    for (const [rpcCode, expected] of REVERSE) {
      const result = toPartyLayerError(new ProviderRpcError('x', rpcCode), { method: 'connect' });
      expect(result.code, `reverse ${rpcCode}`).toBe(expected);
    }
  });
});

describe('SYNCHRONIZER_ERROR mapping (kit-level, no wire code)', () => {
  it('is a PartyLayerError carrying the SYNCHRONIZER_ERROR code', () => {
    const err = new SynchronizerError('disclosed contracts span synchronizers');
    expect(err).toBeInstanceOf(PartyLayerError);
    expect(err.code).toBe('SYNCHRONIZER_ERROR');
  });

  it('forward maps to the generic INTERNAL_ERROR since CIP-0103 has no synchronizer code', () => {
    const err = new SynchronizerError('synchronizer unavailable');
    const result = toProviderRpcError(err);
    expect(result).toBeInstanceOf(ProviderRpcError);
    expect(result.code).toBe(JSON_RPC_ERRORS.INTERNAL_ERROR);
  });

  it('has no dedicated reverse wire code, the generic internal code still resolves to INTERNAL_ERROR', () => {
    const rpc = new ProviderRpcError('internal', JSON_RPC_ERRORS.INTERNAL_ERROR);
    expect(toPartyLayerError(rpc).code).toBe('INTERNAL_ERROR');
  });
});

describe('transaction outcomes on the CIP-0103 surface', () => {
  it('reports an unknown submission outcome as -32002 and keeps its original code', () => {
    const err = new SubmissionOutcomeUnknownError('lost', { walletId: 'loop', commandId: 'c1' });
    const result = toProviderRpcError(err);
    expect(result.code).toBe(JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE);
    expect(result.data).toMatchObject({ originalCode: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'c1' } });
  });

  it('keeps an unknown outcome unknown when the -32002 error is mapped back', () => {
    const back = toPartyLayerError(toProviderRpcError(new SubmissionOutcomeUnknownError('lost', { commandId: 'c1' })));
    expect(back.code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it('never reports an unknown outcome as a rejection, whatever its details say', () => {
    const err = new SubmissionOutcomeUnknownError('lost', { transactionStatus: 'failed' });
    expect(toProviderRpcError(err).code).toBe(JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE);
  });

  it.each([
    ['a wallet-reported failure', new TransportError('Wallet reported transaction failed', undefined, { transactionStatus: 'failed', commandId: 'c1' })],
    ['a wallet-reported rejection', new TransportError('Wallet reported transaction rejected', undefined, { transactionStatus: 'rejected' })],
    ['a user-coded error after submission that failed', new PartyLayerError('x', 'USER_REJECTED', { details: { transactionStatus: 'failed', submitted: true } })],
  ])('reports %s as -32003 TRANSACTION_REJECTED with its original code', (_name, err) => {
    const result = toProviderRpcError(err);
    expect(result.code).toBe(JSON_RPC_ERRORS.TRANSACTION_REJECTED);
    expect((result.data as { originalCode: string }).originalCode).toBe(err.code);
  });

  it('keeps a user rejection before submission at 4001', () => {
    const err = new PartyLayerError('no', 'USER_REJECTED', { details: { transactionStatus: 'rejected', submitted: false } });
    expect(toProviderRpcError(err).code).toBe(RPC_ERRORS.USER_REJECTED);
  });
});

describe('reverse mapping of -32002 never makes a possible submission definite', () => {
  const bare = () => new ProviderRpcError('Wallet popup was closed before the request completed.', JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE);

  it.each(['prepareExecute', 'prepareExecuteAndWait', undefined])('maps a bare -32002 from %s to SUBMISSION_OUTCOME_UNKNOWN', method => {
    const result = toPartyLayerError(bare(), method ? { method } : undefined);
    expect(result.code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(result).toBeInstanceOf(SubmissionOutcomeUnknownError);
    expect(result.details).toMatchObject({ rpcCode: -32002, ...(method ? { method } : {}) });
  });

  it.each(['connect', 'ledgerApi', 'signMessage'])('maps a bare -32002 from %s to TRANSPORT_ERROR, never WALLET_NOT_INSTALLED', method => {
    const result = toPartyLayerError(bare(), { method });
    expect(result.code).toBe('TRANSPORT_ERROR');
    expect(result.details).toMatchObject({ rpcCode: -32002, method });
  });

  it('brings WALLET_NOT_INSTALLED back only through data.originalCode', () => {
    const missing = toProviderRpcError(new PartyLayerError('not installed', 'WALLET_NOT_INSTALLED'));
    expect(missing.code).toBe(JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE);
    expect(missing.data).toMatchObject({ originalCode: 'WALLET_NOT_INSTALLED' });
    expect(toPartyLayerError(missing, { method: 'connect' }).code).toBe('WALLET_NOT_INSTALLED');
  });

  it('keeps a PartyLayer code that proves nothing was sent', () => {
    const blocked = new ProviderRpcError('blocked', JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE, { originalCode: 'POPUP_BLOCKED' });
    expect(toPartyLayerError(blocked, { method: 'prepareExecute' }).code).toBe('POPUP_BLOCKED');
  });

  it('brings a wallet or ledger failure back as a failure, not a user rejection', () => {
    const failed = toProviderRpcError(new TransportError('ledger rejected', undefined, { transactionStatus: 'failed', commandId: 'c1' }));
    expect(failed.code).toBe(JSON_RPC_ERRORS.TRANSACTION_REJECTED);
    const back = toPartyLayerError(failed, { method: 'prepareExecute' });
    expect(back.code).toBe('TRANSACTION_REJECTED');
    expect(back.details?.transactionStatus).toBe('failed');
  });

  it('brings a submission timeout back as an unknown outcome, never a retryable TIMEOUT', () => {
    const timeout = toProviderRpcError(new PartyLayerError('timed out', 'TIMEOUT'));
    expect(toPartyLayerError(timeout, { method: 'prepareExecuteAndWait' }).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(toPartyLayerError(timeout).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(toPartyLayerError(timeout, { method: 'ledgerApi' }).code).toBe('TIMEOUT');
  });

  it('brings a bare internal error or disconnect answering a submission back unknown', () => {
    for (const code of [JSON_RPC_ERRORS.INTERNAL_ERROR, 4900]) {
      const wire = new ProviderRpcError('wallet answered', code);
      expect(toPartyLayerError(wire, { method: 'prepareExecute' }).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
      expect(toPartyLayerError(wire, { method: 'prepareExecuteAndWait' }).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
    }
    // Not for a method that dispatches no command.
    expect(toPartyLayerError(new ProviderRpcError('x', JSON_RPC_ERRORS.INTERNAL_ERROR), { method: 'ledgerApi' }).code).toBe('INTERNAL_ERROR');
    expect(toPartyLayerError(new ProviderRpcError('x', 4900), { method: 'ledgerApi' }).code).toBe('SESSION_EXPIRED');
  });

  it('keeps an unknown outcome unknown for any method', () => {
    const unknown = toProviderRpcError(new SubmissionOutcomeUnknownError('lost', { commandId: 'c1' }));
    expect(toPartyLayerError(unknown, { method: 'connect' }).code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });
});

describe('reverse mapping of -32000 and -32003 from a possible submission', () => {
  it.each(['prepareExecute', 'prepareExecuteAndWait', undefined])('maps a bare -32000 from %s to an unknown outcome, not a retryable TIMEOUT', method => {
    const result = toPartyLayerError(new ProviderRpcError('timed out', JSON_RPC_ERRORS.INVALID_INPUT), method ? { method } : undefined);
    expect(result).toBeInstanceOf(SubmissionOutcomeUnknownError);
    expect(result.code).toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it.each(['prepareExecute', 'prepareExecuteAndWait', undefined])('maps a bare -32003 from %s to a definite ledger or wallet failure, not a user rejection', method => {
    const result = toPartyLayerError(new ProviderRpcError('rejected', JSON_RPC_ERRORS.TRANSACTION_REJECTED), method ? { method } : undefined);
    expect(result.code).toBe('TRANSACTION_REJECTED');
    expect(result.details).toMatchObject({ transactionStatus: 'failed', rpcCode: -32003 });
    // The forward map sends it back out as the same -32003.
    expect(toProviderRpcError(result).code).toBe(JSON_RPC_ERRORS.TRANSACTION_REJECTED);
  });

  it('maps -32000 to INVALID_REQUEST and -32003 to TRANSACTION_REJECTED for a method that dispatches no command', () => {
    expect(toPartyLayerError(new ProviderRpcError('x', JSON_RPC_ERRORS.INVALID_INPUT), { method: 'ledgerApi' }).code).toBe('INVALID_REQUEST');
    for (const method of ['signMessage', 'ledgerApi', 'getPrimaryAccount']) {
      const result = toPartyLayerError(new ProviderRpcError('x', JSON_RPC_ERRORS.TRANSACTION_REJECTED), { method });
      expect(result.code, method).toBe('TRANSACTION_REJECTED');
    }
    // A user's refusal stays 4001 → USER_REJECTED.
    expect(toPartyLayerError(new ProviderRpcError('x', RPC_ERRORS.USER_REJECTED), { method: 'signMessage' }).code).toBe('USER_REJECTED');
  });
});

describe('RATE_LIMITED: a wallet ledger proxy refusing reads for too many requests', () => {
  it('forward maps RATE_LIMITED to -32005, kept apart from INSUFFICIENT_TRAFFIC by data.originalCode', () => {
    const limited = toProviderRpcError(new RateLimitedError('slow down'));
    expect(limited.code).toBe(JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED);
    expect(limited.data).toMatchObject({ originalCode: 'RATE_LIMITED' });
    const traffic = toProviderRpcError(new InsufficientTrafficError('no traffic'));
    expect(traffic.code).toBe(JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED);
    expect(traffic.data).toMatchObject({ originalCode: 'INSUFFICIENT_TRAFFIC' });
  });

  it('keeps the wallet\'s own code on the CIP-0103 surface (parity with the reference SDK)', () => {
    const walley = new RateLimitedError('ledger proxy 429', undefined, { walletRpcCode: -32603 });
    expect(toProviderRpcError(walley).code).toBe(-32603);
  });

  it.each(['ledgerApi', 'status', 'listAccounts', 'getPrimaryAccount', 'getActiveNetwork', 'signMessage', 'connect'])(
    'maps a bare -32005 answering %s to RATE_LIMITED, never INSUFFICIENT_TRAFFIC',
    (method) => {
      const result = toPartyLayerError(new ProviderRpcError('Ledger access unavailable', -32005), { method });
      expect(result).toBeInstanceOf(RateLimitedError);
      expect(result.code).toBe('RATE_LIMITED');
      expect(result.details).toMatchObject({ rpcCode: -32005, method });
    },
  );

  it('maps the reference transport\'s HTTP 429 (-32005, data.status 429) on a read to RATE_LIMITED', () => {
    const rpc = new ProviderRpcError('Too Many Requests', -32005, { status: 429, body: '' });
    expect(toPartyLayerError(rpc, { method: 'ledgerApi' }).code).toBe('RATE_LIMITED');
  });

  it('maps the reference transport\'s HTTP 413 (-32005, data.status 413) on a read to INVALID_REQUEST, not a rate limit', () => {
    const rpc = new ProviderRpcError('Payload Too Large', -32005, { status: 413, body: '' });
    expect(toPartyLayerError(rpc, { method: 'ledgerApi' }).code).toBe('INVALID_REQUEST');
  });

  it.each(['prepareExecute', 'prepareExecuteAndWait', undefined])(
    'keeps a bare -32005 answering a submission (%s) INSUFFICIENT_TRAFFIC, as before',
    (method) => {
      expect(toPartyLayerError(new ProviderRpcError('limit exceeded', -32005), { method }).code).toBe('INSUFFICIENT_TRAFFIC');
    },
  );

  it('round trips RATE_LIMITED as a RateLimitedError, on any method', () => {
    for (const method of ['ledgerApi', 'prepareExecute', undefined]) {
      const result = toPartyLayerError(toProviderRpcError(new RateLimitedError('slow down')), { method });
      expect(result, String(method)).toBeInstanceOf(RateLimitedError);
    }
  });

  it('round trips INSUFFICIENT_TRAFFIC unchanged, on a read too', () => {
    const wire = toProviderRpcError(new InsufficientTrafficError('no traffic'));
    expect(toPartyLayerError(wire, { method: 'ledgerApi' }).code).toBe('INSUFFICIENT_TRAFFIC');
  });
});
