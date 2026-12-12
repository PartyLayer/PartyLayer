import { describe, expect, it } from 'vitest';
import { parseLedgerApiResponse, readLedgerOffset } from './ledger-response';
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
