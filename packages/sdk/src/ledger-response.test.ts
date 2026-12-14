import { describe, expect, it } from 'vitest';
import { canonicalLedgerApiParams, parseLedgerApiResponse, readLedgerOffset, splitResourceQuery } from './ledger-response';
import * as sdk from './index';

describe('parseLedgerApiResponse', () => {
  const body = { update: { Transaction: { value: { updateId: '1220ab' } } } };

  it.each([
    ['a plain object', body],
    ['a JSON string', JSON.stringify(body)],
    ['{ response: "<json>" }', { response: JSON.stringify(body) }],
    ['{ response: object }', { response: body }],
    ['{ body: "<json>" }', { body: JSON.stringify(body) }],
    ['{ result: object }', { result: body }],
    ['an envelope with a status', { response: JSON.stringify(body), status: 200 }],
    ['an envelope with headers and ok', { body: body, ok: true, headers: { 'content-type': 'application/json' } }],
    ['a JSON-RPC envelope', { jsonrpc: '2.0', id: 1, result: { response: JSON.stringify(body) } }],
    ['three nested string levels', { response: JSON.stringify({ body: JSON.stringify({ result: JSON.stringify(body) }) }) }],
  ])('accepts %s', (_name, value) => {
    expect(parseLedgerApiResponse(value)).toEqual(body);
  });

  it('keeps arrays and primitives as they are', () => {
    expect(parseLedgerApiResponse({ response: '[]' })).toEqual([]);
    expect(parseLedgerApiResponse([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(parseLedgerApiResponse({ response: 'null' })).toBeNull();
  });

  it('fails closed on failed, ambiguous, unexpected, malformed or too-deep envelopes', () => {
    expect(() => parseLedgerApiResponse({ response: '{}', status: 404 })).toThrow(/HTTP 404/);
    expect(() => parseLedgerApiResponse({ response: '{}', ok: false })).toThrow(/failed/);
    expect(() => parseLedgerApiResponse({ response: '{}', body: '{}' })).toThrow(/Ambiguous/);
    expect(() => parseLedgerApiResponse({ response: '{}', offset: 3 })).toThrow(/Unexpected fields/);
    expect(() => parseLedgerApiResponse({ response: 'not json' })).toThrow(/not JSON/);
    let nested: unknown = body;
    for (let i = 0; i < 5; i += 1) nested = { response: JSON.stringify(nested) };
    expect(() => parseLedgerApiResponse(nested)).toThrow(/too deeply/);
  });

  it('is exported from the package entry', () => {
    expect(sdk.parseLedgerApiResponse).toBe(parseLedgerApiResponse);
    expect(sdk.readLedgerOffset).toBe(readLedgerOffset);
  });
});

describe('readLedgerOffset', () => {
  it.each([
    [{ offset: 42 }],
    [{ offset: '42' }],
    [{ Offset: 42 }],
    [{ ledgerEnd: { offset: '42' } }],
    [{ response: JSON.stringify({ offset: 42 }), status: 200 }],
    [{ offset: 42, Offset: '42' }],
  ])('reads %j', (value) => {
    expect(readLedgerOffset(value)).toBe(42);
  });

  it.each([
    [{}], [{ offset: -1 }], [{ offset: '4.2' }], [{ offset: 2 ** 60 }], [{ offset: 1, Offset: 2 }], [{ ledgerEnd: 5 }], [[]],
  ])('refuses %j', (value) => {
    expect(() => readLedgerOffset(value)).toThrow(/ledger offset/);
  });
});

describe('splitResourceQuery', () => {
  it('leaves a resource without a query unchanged', () => {
    expect(splitResourceQuery('/v2/state/ledger-end', undefined)).toEqual({ resource: '/v2/state/ledger-end' });
    expect(splitResourceQuery('/v2/state/ledger-end', { a: 1 })).toEqual({ resource: '/v2/state/ledger-end', query: { a: 1 } });
  });

  it('moves the query into query, repeated keys as arrays, explicit keys winning', () => {
    expect(splitResourceQuery('/v2/updates?limit=1&party=a&party=b&x=%20y#frag', { limit: 100 })).toEqual({
      resource: '/v2/updates', query: { limit: 100, party: ['a', 'b'], x: ' y' },
    });
  });

  it('builds canonical CIP-0103 params', () => {
    expect(canonicalLedgerApiParams({ requestMethod: 'GET', resource: '/v2/packages/{id}?limit=5', path: { id: 'p' } })).toEqual({
      requestMethod: 'get', resource: '/v2/packages/{id}', query: { limit: '5' }, path: { id: 'p' },
    });
  });
});

describe('a ledger error passed through as the body (C5)', () => {
  it('throws a Canton JSON API error body with its code, never returns it as data', () => {
    const body = { code: 'NOT_FOUND', cause: 'Update not found', grpcCodeValue: 5, errorCategory: 11, context: {}, resources: [] };
    for (const value of [body, { response: JSON.stringify(body) }, JSON.stringify(body)]) {
      expect(() => parseLedgerApiResponse(value)).toThrow(/NOT_FOUND: Update not found/);
    }
    try { parseLedgerApiResponse({ response: JSON.stringify(body) }); } catch (error) {
      expect(error).toMatchObject({ ledgerCode: 'NOT_FOUND', grpcCodeValue: 5 });
    }
  });

  it('throws a JSON-RPC error envelope with its code', () => {
    expect(() => parseLedgerApiResponse({ jsonrpc: '2.0', id: 1, error: { code: 4100, message: 'Unauthorized' } }))
      .toThrow(expect.objectContaining({ ledgerCode: 4100 }));
  });

  it('still returns ordinary bodies that happen to have code or error fields', () => {
    expect(parseLedgerApiResponse({ code: 'USD', amount: '1' })).toEqual({ code: 'USD', amount: '1' });
    expect(parseLedgerApiResponse({ error: null, activeContracts: [] })).toEqual({ error: null, activeContracts: [] });
  });
});
