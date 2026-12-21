/**
 * Tests for the generic error mapper's classification branches, focused on the new
 * traffic branch: it must recognize the strings Canton actually produces, case
 * insensitively, and it must not swallow the existing rejected, timeout, or network
 * branches. The traffic branch is deliberately checked first because Canton's real
 * rejection string contains the word "rejected".
 */
import { describe, it, expect } from 'vitest';
import {
  mapUnknownErrorToPartyLayerError,
  InsufficientTrafficError,
  UserRejectedError,
  TimeoutError,
  TransportError,
  SessionExpiredError,
  RateLimitedError,
  rateLimitSignal,
  type ErrorMappingContext,
} from './errors';

const ctx: ErrorMappingContext = { phase: 'submitTransaction', walletId: 'loop' };

describe('mapUnknownErrorToPartyLayerError traffic branch', () => {
  it('classifies "insufficient traffic" case insensitively', () => {
    for (const message of [
      'insufficient traffic',
      'Insufficient Traffic',
      'INSUFFICIENT TRAFFIC to submit',
    ]) {
      const err = mapUnknownErrorToPartyLayerError(new Error(message), ctx);
      expect(err).toBeInstanceOf(InsufficientTrafficError);
      expect(err.code).toBe('INSUFFICIENT_TRAFFIC');
    }
  });

  it('classifies "AboveTrafficLimit" case insensitively', () => {
    for (const message of ['AboveTrafficLimit', 'abovetrafficlimit', 'ABOVETRAFFICLIMIT']) {
      const err = mapUnknownErrorToPartyLayerError(new Error(message), ctx);
      expect(err).toBeInstanceOf(InsufficientTrafficError);
      expect(err.code).toBe('INSUFFICIENT_TRAFFIC');
    }
  });

  it('classifies Canton\'s real rejection string as traffic, not user rejection', () => {
    // The word "rejected" appears in the string, so this proves the traffic branch
    // runs before the rejection branch.
    const message = 'Submission was rejected because not traffic is available: AboveTrafficLimit';
    const err = mapUnknownErrorToPartyLayerError(new Error(message), ctx);
    expect(err).toBeInstanceOf(InsufficientTrafficError);
    expect(err.code).toBe('INSUFFICIENT_TRAFFIC');
    expect(err.cause).toBeInstanceOf(Error);
    expect(err.details).toMatchObject({ phase: 'submitTransaction', walletId: 'loop' });
  });

  it('does not swallow the rejected, timeout, or network branches', () => {
    expect(mapUnknownErrorToPartyLayerError(new Error('User rejected the request'), ctx)).toBeInstanceOf(
      UserRejectedError,
    );
    expect(mapUnknownErrorToPartyLayerError(new Error('Operation timed out'), ctx)).toBeInstanceOf(
      TimeoutError,
    );
    expect(mapUnknownErrorToPartyLayerError(new Error('network connection failed'), ctx)).toBeInstanceOf(
      TransportError,
    );
  });
});

// Wallet-controlled text must not trigger quadratic backtracking.
it('classifies long refusal-like and numeric timeout messages without backtracking', () => {
  expect(mapUnknownErrorToPartyLayerError(new Error('den'.repeat(100_000)), ctx)).not.toBeInstanceOf(UserRejectedError);
  expect(mapUnknownErrorToPartyLayerError(new Error('0'.repeat(100_000) + 'x timeout'), ctx)).toBeInstanceOf(TimeoutError);
});

// CIP-0103 4100 (unauthorized): the wallet no longer holds the session. An app
// must be able to tell that apart from a network failure and reconnect.
describe('CIP-0103 4100 (unauthorized)', () => {
  it('maps to SESSION_EXPIRED, not TRANSPORT_ERROR, and keeps the wallet message', () => {
    const err = Object.assign(new Error('WalletConnect session not established'), { code: 4100 });
    const mapped = mapUnknownErrorToPartyLayerError(err, { phase: 'signMessage', walletId: 'walletconnect' });
    expect(mapped.code).toBe('SESSION_EXPIRED');
    expect(mapped).not.toBeInstanceOf(TransportError);
    expect(mapped.message).toBe('WalletConnect session not established');
    expect(mapped.details).toMatchObject({ walletId: 'walletconnect', phase: 'signMessage', rpcCode: 4100 });
    expect(mapped.cause).toBe(err);
  });

  it('wins over the timeout and network wording', () => {
    const err = Object.assign(new Error('network connection timed out: unauthorized'), { code: 4100 });
    expect(mapUnknownErrorToPartyLayerError(err, ctx).code).toBe('SESSION_EXPIRED');
  });

  it('is a SessionExpiredError, so instanceof holds', () => {
    const err = Object.assign(new Error('session removed in the wallet'), { code: 4100 });
    const mapped = mapUnknownErrorToPartyLayerError(err, ctx);
    expect(mapped).toBeInstanceOf(SessionExpiredError);
    expect(mapped.name).toBe('SessionExpiredError');
  });

  it('reads a code kept at err.error.code, like the 4001 check', () => {
    const err = Object.assign(new Error('Wallet request failed'), { error: { code: 4100, message: 'unauthorized' } });
    const mapped = mapUnknownErrorToPartyLayerError(err, { phase: 'submitTransaction', walletId: 'w' });
    expect(mapped).toBeInstanceOf(SessionExpiredError);
    expect(mapped.details).toMatchObject({ rpcCode: 4100, phase: 'submitTransaction' });
  });

  it('keeps its previous mapping at connect, where no session exists yet', () => {
    const notReady = Object.assign(new Error('Hosted wallet did not become ready'), { code: 4100 });
    const mapped = mapUnknownErrorToPartyLayerError(notReady, { phase: 'connect', walletId: 'w' });
    expect(mapped.code).not.toBe('SESSION_EXPIRED');
    expect(mapped).not.toBeInstanceOf(SessionExpiredError);
    expect(mapped).toBeInstanceOf(TransportError);
    const nested = Object.assign(new Error('requires a browser'), { error: { code: 4100, message: 'requires a browser' } });
    expect(mapUnknownErrorToPartyLayerError(nested, { phase: 'connect' }).code).toBe('TRANSPORT_ERROR');
  });
});

describe('SessionExpiredError', () => {
  it('keeps its session-id form', () => {
    const error = new SessionExpiredError('s-1');
    expect(error.message).toBe('Session "s-1" has expired');
    expect(error.details).toEqual({ sessionId: 's-1' });
    expect(error.code).toBe('SESSION_EXPIRED');
  });
});

describe('RATE_LIMITED: a wallet ledger proxy refusing reads for too many requests', () => {
  const read: ErrorMappingContext = { phase: 'ledgerApi', walletId: 'w' };
  const rpc = (code: number, message: string, data?: unknown) => Object.assign(new Error(message), { code, ...(data === undefined ? {} : { data }) });

  it('maps a -32005 on a ledgerApi read to RateLimitedError, retryable and operational', () => {
    const result = mapUnknownErrorToPartyLayerError(rpc(-32005, 'Ledger access unavailable'), read);
    expect(result).toBeInstanceOf(RateLimitedError);
    expect(result).toMatchObject({ code: 'RATE_LIMITED', retryable: true, isOperational: true,
      details: { rpcCode: -32005, phase: 'ledgerApi', walletId: 'w', originalMessage: 'Ledger access unavailable' } });
  });

  it('reads a plain JSON-RPC error object (an extension\'s rejection) the same way', () => {
    expect(mapUnknownErrorToPartyLayerError({ code: -32005, message: 'Limit exceeded.' }, read).code).toBe('RATE_LIMITED');
  });

  it.each([
    ['Walley', rpc(-32603, 'ledger proxy 429 Too Many Requests — slow down'), { rpcCode: -32603, httpStatus: 429 }],
    ['Walley over HTTP/2 (empty statusText)', rpc(-32603, 'ledger proxy 429  — slow down'), { rpcCode: -32603, httpStatus: 429 }],
    ['Cauri', new Error('Cauri gateway ledgerApi failed with HTTP 429'), { httpStatus: 429 }],
    ['Cauri non-JSON body', new Error('Cauri gateway ledgerApi returned non-JSON body (HTTP 429): busy'), { httpStatus: 429 }],
    ['Supanova', rpc(-32603, 'Unexpected gateway response (429)'), { rpcCode: -32603, httpStatus: 429 }],
    ['reference transport', rpc(-32005, 'Too Many Requests', { status: 429, body: '' }), { rpcCode: -32005, httpStatus: 429 }],
  ])('maps %s\'s HTTP 429 on a read to RATE_LIMITED', (_wallet, error, expected) => {
    const result = mapUnknownErrorToPartyLayerError(error, read);
    expect(result.code).toBe('RATE_LIMITED');
    expect(result.details).toMatchObject(expected);
  });

  it('reads a rate limit an integration wrapped in its cause', () => {
    const wrapped = new TransportError('Ledger read failed', rpc(-32005, 'limit'));
    expect(rateLimitSignal(wrapped)).toEqual({ rpcCode: -32005 });
  });

  it('never reads an HTTP 413 (-32005 with data.status 413) as a rate limit', () => {
    expect(rateLimitSignal(rpc(-32005, 'Payload Too Large', { status: 413, body: '' }))).toBeUndefined();
    expect(mapUnknownErrorToPartyLayerError(rpc(-32005, 'Payload Too Large', { status: 413 }), read).code).toBe('TRANSPORT_ERROR');
  });

  it('never reads a -32005 PartyLayer gave another meaning (data.originalCode) as a rate limit', () => {
    expect(rateLimitSignal(rpc(-32005, 'no traffic', { originalCode: 'INSUFFICIENT_TRAFFIC' }))).toBeUndefined();
    expect(rateLimitSignal(rpc(-32005, 'slow down', { originalCode: 'RATE_LIMITED' }))).toEqual({ rpcCode: -32005 });
  });

  it.each([
    ['a timeout', rpc(-32002, 'Ledger request failed or timed out')],
    ['a generic failure', new Error('Failed to get active contracts.')],
    ['an internal error', rpc(-32603, 'Internal provider error')],
    ['a number that is not a status', new Error('offset 4291 not found')],
  ])('never infers a rate limit from %s', (_label, error) => {
    expect(rateLimitSignal(error)).toBeUndefined();
    expect(mapUnknownErrorToPartyLayerError(error, read).code).not.toBe('RATE_LIMITED');
  });

  it.each(['submitTransaction', 'signTransaction', 'requestTransfer'] as const)(
    'leaves a -32005 on %s to the submit paths, as before (no outcome class changes)',
    (phase) => {
      expect(mapUnknownErrorToPartyLayerError(rpc(-32005, 'limit exceeded'), { phase }).code).toBe('TRANSPORT_ERROR');
    },
  );
});
