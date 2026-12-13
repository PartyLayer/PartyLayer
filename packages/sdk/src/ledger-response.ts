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

function parseText(value: string, ndjson = false): unknown {
  if (value.length > MAX_TEXT_LENGTH) throw new Error('Ledger response is too large');
  try {
    return JSON.parse(value);
  } catch {
    // A streaming endpoint relayed as raw text: one JSON value per line.
    if (ndjson && value.includes('\n')) {
      try {
        return value.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line) as unknown);
      } catch { /* Not NDJSON either. */ }
    }
    throw new Error('Ledger response is not JSON');
  }
}

/**
 * A Ledger API error the wallet passed through as the response body: a Canton
 * JSON API error (`{ code, cause, grpcCodeValue }`) or a JSON-RPC error
 * envelope. Thrown, never returned as data, so an unavailable read is never
 * mistaken for an empty one. Keeps the ledger's own code.
 */
export class LedgerApiResponseError extends Error {
  /** The ledger's error code (`NOT_FOUND`) or the JSON-RPC error code. */
  readonly ledgerCode?: string | number;
  readonly grpcCodeValue?: number;
  readonly errorCategory?: number;
  constructor(message: string, details: { ledgerCode?: string | number; grpcCodeValue?: number; errorCategory?: number }) {
    super(message);
    this.name = 'LedgerApiResponseError';
    this.ledgerCode = details.ledgerCode;
    this.grpcCodeValue = details.grpcCodeValue;
    this.errorCategory = details.errorCategory;
  }
}

/** Throw when `body` is an error, not a Ledger API result. */
function assertNotErrorBody(body: Json): void {
  // Canton JSON API v2 error: a string code and cause, with its gRPC code or
  // error category.
  if (typeof body.code === 'string' && typeof body.cause === 'string' &&
    (typeof body.grpcCodeValue === 'number' || typeof body.errorCategory === 'number')) {
    throw new LedgerApiResponseError(`Ledger API error ${body.code}: ${body.cause}`, {
      ledgerCode: body.code,
      ...(typeof body.grpcCodeValue === 'number' ? { grpcCodeValue: body.grpcCodeValue } : {}),
      ...(typeof body.errorCategory === 'number' ? { errorCategory: body.errorCategory } : {}),
    });
  }
  // A JSON-RPC error envelope that reached the body.
  if (body.error !== undefined && body.error !== null && ('jsonrpc' in body || 'id' in body)) {
    const error = isObject(body.error) ? body.error : {};
    const code = typeof error.code === 'number' || typeof error.code === 'string' ? error.code : undefined;
    const message = typeof error.message === 'string' && error.message ? error.message : 'request failed';
    throw new LedgerApiResponseError(`Ledger API error${code !== undefined ? ` ${code}` : ''}: ${message}`, {
      ...(code !== undefined ? { ledgerCode: code } : {}),
    });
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
 * A non-2xx envelope status throws, and so does a body that is a Canton JSON
 * API error (`{ code, cause, grpcCodeValue }`) or a JSON-RPC error envelope,
 * keeping the ledger's code. An envelope with more than one wrapper key,
 * or with unrelated keys beside a wrapper, is returned unchanged only when it
 * has no wrapper key at all; otherwise it throws as ambiguous.
 */
export function parseLedgerApiResponse<T = unknown>(value: unknown): T {
  return parseLedgerBody<T>(value, false);
}

/**
 * {@link parseLedgerApiResponse}, also accepting a newline-delimited JSON body
 * (`ndjson`), which a proxy may relay for a streaming endpoint such as
 * `/v2/commands/completions`. Internal to the reader.
 */
export function parseLedgerBody<T = unknown>(value: unknown, ndjson: boolean): T {
  let current = value;
  for (let depth = 0; depth <= MAX_DEPTH; depth += 1) {
    if (typeof current === 'string') current = parseText(current, ndjson);
    if (!isObject(current)) return current as T;
    const keys = Object.keys(current);
    const wrappers = keys.filter((key) => (WRAPPER_KEYS as readonly string[]).includes(key));
    if (wrappers.length === 0) {
      assertNotErrorBody(current);
      return current as T;
    }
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
