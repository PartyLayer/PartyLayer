/**
 * One parsed shape for every wallet's `ledgerApi` answer.
 *
 * Wallets return the JSON Ledger API body in different envelopes: a plain object,
 * `{ response: "<json>" }` (the CIP-0103 shape PartyLayer's own `ledgerApi`
 * returns), `{ body }` or `{ result }`, a JSON string, nestings of these, and
 * transport envelopes that add `status` or `headers`. These helpers accept all of
 * them and fail closed on anything ambiguous, so an application never needs its
 * own unwrap shim.
 */

import { ledgerApiBodyToObject, normalizeLedgerMethodLower, type LedgerApiParams } from '@partylayer/core';

const WRAPPER_KEYS = ['response', 'body', 'result'] as const;
/** Transport metadata that may sit next to the wrapped body. */
const METADATA_KEYS = new Set(['status', 'statusCode', 'statusText', 'ok', 'headers', 'contentType', 'jsonrpc', 'id']);
const MAX_DEPTH = 3;
const MAX_TEXT_LENGTH = 8_000_000;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseText(value: string): unknown {
  if (value.length > MAX_TEXT_LENGTH) throw new Error('Ledger response is too large');
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('Ledger response is not JSON');
  }
}

function failedStatus(envelope: Json): number | undefined {
  const status = envelope.status ?? envelope.statusCode;
  if (typeof status === 'number' && (status < 200 || status >= 300)) return status;
  if (envelope.ok === false) return typeof status === 'number' ? status : 0;
  return undefined;
}

/**
 * Parse a wallet `ledgerApi` result into the Ledger API JSON body.
 *
 * Accepts a plain object or array, a JSON string, and `response` / `body` /
 * `result` envelopes (string or object) nested up to three levels, including
 * envelopes that also carry transport metadata such as `status` or `headers`.
 * A non-2xx envelope status throws. An envelope with more than one wrapper key,
 * or with unrelated keys beside a wrapper, is returned unchanged only when it
 * has no wrapper key at all; otherwise it throws as ambiguous.
 */
export function parseLedgerApiResponse<T = unknown>(value: unknown): T {
  let current = value;
  for (let depth = 0; depth <= MAX_DEPTH; depth += 1) {
    if (typeof current === 'string') current = parseText(current);
    if (!isObject(current)) return current as T;
    const keys = Object.keys(current);
    const wrappers = keys.filter((key) => (WRAPPER_KEYS as readonly string[]).includes(key));
    if (wrappers.length === 0) return current as T;
    if (wrappers.length > 1) throw new Error('Ambiguous ledger response envelope');
    if (keys.some((key) => key !== wrappers[0] && !METADATA_KEYS.has(key))) {
      throw new Error('Unexpected fields beside the ledger response body');
    }
    const status = failedStatus(current);
    if (status !== undefined) throw new Error(`Ledger API request failed${status ? ` with HTTP ${status}` : ''}`);
    current = current[wrappers[0]];
  }
  throw new Error('Ledger response is nested too deeply');
}

function offsetValue(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Read a ledger end offset from `/v2/state/ledger-end` (or any envelope
 * {@link parseLedgerApiResponse} accepts): `offset`, `Offset` or
 * `ledgerEnd.offset`, as a number or a digit string. Conflicting or unsafe
 * values throw.
 */
export function readLedgerOffset(value: unknown): number {
  const end = parseLedgerApiResponse(value);
  if (!isObject(end)) throw new Error('Unsafe or invalid ledger offset');
  const raw: unknown[] = [];
  if ('offset' in end) raw.push(end.offset);
  if ('Offset' in end) raw.push(end.Offset);
  if ('ledgerEnd' in end) {
    if (!isObject(end.ledgerEnd)) throw new Error('Unsafe or invalid ledger offset');
    raw.push(end.ledgerEnd.offset);
  }
  const offsets = raw.map(offsetValue);
  const [offset] = offsets;
  if (offset === undefined || offsets.some((value) => value !== offset)) throw new Error('Unsafe or invalid ledger offset');
  return offset;
}

/**
 * Move a query string in `resource` into `query`, so every wallet receives a
 * path and its parameters separately, as the CIP-0103 `ledgerApi` request
 * defines them. Repeated keys become arrays. Explicit `query` keys win over the
 * same key in the resource; a fragment is dropped. A resource without `?` is
 * unchanged.
 */
export function splitResourceQuery(
  resource: string,
  query: Record<string, unknown> | undefined,
): { resource: string; query?: Record<string, unknown> } {
  const mark = typeof resource === 'string' ? resource.indexOf('?') : -1;
  if (mark < 0) return { resource, ...(query === undefined ? {} : { query }) };
  const hash = resource.indexOf('#', mark);
  const search = new URLSearchParams(resource.slice(mark + 1, hash < 0 ? undefined : hash));
  const parsed: Record<string, unknown> = {};
  for (const key of new Set(search.keys())) {
    const values = search.getAll(key);
    parsed[key] = values.length === 1 ? values[0] : values;
  }
  return { resource: resource.slice(0, mark), query: { ...parsed, ...query } };
}

/**
 * The CIP-0103 `ledgerApi` params the generic bridges send: a lower-case
 * method, the resource path (its query moved into `query` when `splitQuery`),
 * a JSON body as an object, and `path` unchanged.
 */
export function canonicalLedgerApiParams(params: LedgerApiParams, splitQuery = true): Record<string, unknown> {
  const target = splitQuery ? splitResourceQuery(params.resource, params.query)
    : { resource: params.resource, ...(params.query !== undefined ? { query: params.query } : {}) };
  return {
    requestMethod: normalizeLedgerMethodLower(params.requestMethod),
    resource: target.resource,
    ...(params.body !== undefined ? { body: ledgerApiBodyToObject(params.body) } : {}),
    ...(target.query !== undefined ? { query: target.query } : {}),
    ...(params.path !== undefined ? { path: params.path } : {}),
  };
}
