/**
 * Coalescing of concurrent identical wallet ledger reads.
 *
 * A wallet's `ledgerApi` goes through the wallet's own ledger proxy, which may
 * rate limit (5N Loop answers an HTTP 429 with -32005). Two parts of an app
 * that read the same thing at the same moment (two components mounting the
 * same holdings query, a refetch racing a mount) would otherwise send the same
 * request twice. While one identical read is in flight, a second one joins it
 * and gets the same answer.
 *
 * Only the in-flight promise is shared: once it settles the entry is dropped,
 * so the next read goes to the wallet again. Nothing is cached. A read joins
 * another only when both were made for the same session (session id, wallet,
 * party and network) with the same method, resource, query, path and body, and
 * only when the request is a read: any GET, or a POST to one of the read-only
 * JSON Ledger API endpoints listed below. Every other request, a write in
 * particular, always goes to the wallet on its own.
 */
import { toCAIP2Network, type Session } from '@partylayer/core';

/**
 * JSON Ledger API v2 endpoints that read with a POST body. These are the POST
 * reads PartyLayer's own wallet ledger reader sends; any other POST is
 * treated as a possible write and never shared.
 */
const READ_ONLY_POSTS: ReadonlySet<string> = new Set([
  '/v2/state/active-contracts',
  '/v2/commands/completions',
  '/v2/updates/update-by-id',
]);

/** A ledger request, in either the PartyLayer or the CIP-0103 parameter form. */
export interface LedgerReadRequest {
  requestMethod?: unknown;
  resource?: unknown;
  body?: unknown;
  query?: unknown;
  path?: unknown;
}

/** A path without its query string or trailing slashes. */
function resourcePath(resource: string): string {
  const path = resource.split(/[?#]/, 1)[0];
  // A loop, not /\/+$/: the resource is application input, and that pattern
  // backtracks polynomially on a long run of slashes.
  let end = path.length;
  while (end > 1 && path[end - 1] === '/') end--;
  return path.slice(0, end);
}

/** Whether a request only reads, so sharing one in-flight answer is correct. */
export function isLedgerRead(request: LedgerReadRequest): boolean {
  if (typeof request.requestMethod !== 'string' || typeof request.resource !== 'string') return false;
  const method = request.requestMethod.toLowerCase();
  if (method === 'get') return true;
  return method === 'post' && READ_ONLY_POSTS.has(resourcePath(request.resource));
}

/** JSON with object keys sorted, so the same value always gives the same text. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const item = (value as Record<string, unknown>)[key];
    if (item !== undefined) out[key] = canonical(item);
  }
  return out;
}

/**
 * The key two identical reads share, or undefined when the request must not be
 * shared (not a read, or not serializable).
 */
export function ledgerReadKey(session: Session, request: LedgerReadRequest): string | undefined {
  if (!isLedgerRead(request)) return undefined;
  try {
    return JSON.stringify([
      String(session.sessionId), String(session.walletId), String(session.partyId),
      toCAIP2Network(session.network).networkId,
      String(request.requestMethod).toLowerCase(), request.resource,
      canonical(request.query) ?? null, canonical(request.path) ?? null, canonical(request.body) ?? null,
    ]);
  } catch {
    return undefined;
  }
}

/** A shallow copy, so one caller changing its answer cannot change another's. */
function own<T>(value: T): T {
  if (Array.isArray(value)) return [...value] as T;
  return value && typeof value === 'object' ? { ...value } : value;
}

/** In-flight reads by key. One per client. */
export class InflightLedgerReads {
  private readonly inflight = new Map<string, Promise<unknown>>();

  /**
   * Run `send`, or join an identical read already in flight under `key`. An
   * undefined key always sends. Each caller gets its own copy of the answer;
   * a failure reaches every caller that joined.
   */
  async run<T>(key: string | undefined, send: () => Promise<T>): Promise<T> {
    if (key === undefined) return send();
    let pending = this.inflight.get(key) as Promise<T> | undefined;
    if (!pending) {
      // A send that throws before returning a promise fails this read alone.
      pending = (async () => send())();
      this.inflight.set(key, pending);
      const release = () => { if (this.inflight.get(key) === pending) this.inflight.delete(key); };
      pending.then(release, release);
    }
    return own(await pending);
  }

  /** Number of distinct reads in flight. For tests. */
  get size(): number {
    return this.inflight.size;
  }
}
