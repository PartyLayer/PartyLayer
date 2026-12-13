import { WalleyAdapter } from '@k2flabs/walley-dapp-sdk';
import { ledgerApiBodyToString, type LedgerApiParams, type OfficialAdapterFactory, type OfficialProvider } from '@partylayer/core';
import { explicitlyDisconnected } from './connection-result';
import { captureWindowOpen, guardHostedProvider, markOwnWindowRules } from './hosted-window';

const resourceBase = 'https://wallet-ledger.invalid';

function ledgerParameter(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return String(value);
  throw new TypeError('Expected a string, boolean or finite number in a ledger API parameter');
}

/** Walley 1.2 forwards a relative resource and a serialized Fetch body. */
function walleyLedgerParams({ resource, requestMethod, body, query, path }: LedgerApiParams) {
  if (typeof resource !== 'string' || !resource || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|[\\#\p{Cc}]/iu.test(resource)) {
    throw new TypeError('Expected a relative ledger API resource');
  }
  const resolved = resource.replace(/\{([^{}]+)\}/g, (_, name: string) => {
    const parameter = path && Object.hasOwn(path, name) ? ledgerParameter(path[name]) : '';
    if (!parameter || parameter === '.' || parameter === '..') throw new TypeError(`Invalid ledger API path parameter: ${name}`);
    return encodeURIComponent(parameter);
  });
  if (/[{}]/.test(resolved)) throw new TypeError('Unresolved ledger API path parameter');
  const url = new URL(resolved.startsWith('/') ? resolved : `/${resolved}`, resourceBase);
  if (url.origin !== resourceBase) throw new TypeError('Expected a relative ledger API resource');
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    url.searchParams.delete(key);
    for (const entry of Array.isArray(value) ? value : [value]) url.searchParams.append(key, ledgerParameter(entry));
  }
  return {
    requestMethod,
    resource: url.pathname + url.search,
    ...(body === undefined ? {} : { body: ledgerApiBodyToString(body) }),
  };
}

type WalleyProvider = ReturnType<WalleyAdapter['provider']>;

function useCanonicalLedgerRequests(provider: WalleyProvider): WalleyProvider {
  const request = provider.request.bind(provider);
  provider.request = ((args: Parameters<WalleyProvider['request']>[0]) => {
    if (args.method !== 'ledgerApi') return request(args);
    return request({ ...args, params: walleyLedgerParams(args.params as unknown as LedgerApiParams) } as typeof args);
  }) as WalleyProvider['request'];
  return provider;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

/** Methods the vendor refuses with `requireConnected` once the session has expired. */
const SESSION_METHODS: ReadonlySet<string> = new Set(['signMessage', 'prepareExecute', 'prepareExecuteAndWait', 'ledgerApi']);
/** The vendor's storage key for its session (walley-dapp-sdk.js:843). */
const SESSION_KEY = 'walley:dapp:session';
/** setTimeout's largest delay; a longer session is re-checked when it fires. */
const MAX_TIMER_MS = 2_147_483_647;

/** The session expired; the vendor never sent the request. */
function walleySessionExpired(method: string): Error & { code: number; data: Record<string, unknown>; details: Record<string, unknown> } {
  const details = { walletId: 'walley', method, reason: 'session_expired', submitted: false };
  return Object.assign(new Error('The Walley session has expired. Connect again; nothing was sent.'), {
    code: 4100, data: details, details,
  });
}

function announceDisconnected(provider: WalleyProvider): void {
  provider.emit('statusChanged', {
    connection: { isConnected: false, isNetworkConnected: false }, reason: 'session_expired',
  });
}

/**
 * Walley 1.2 drops an expired session silently: its `active` getter clears it
 * without any event (walley-dapp-sdk.js:900-908), and the next request fails.
 *
 * - `requireConnected` throws `rpcErrors.internal('Not connected')` (-32603)
 *   before `transport.send` (walley-dapp-sdk.js:985-1019). `send` calls
 *   `window.open` first, synchronously (walley-dapp-sdk.js:700-706), so a
 *   rejection with no window opened in the call's synchronous span proves the
 *   request was never sent. It becomes 4100 with `submitted: false`, never an
 *   unknown outcome, and the session owner is told the session ended.
 * - The ledger proxy answers an expired token with 4100 (walley-dapp-sdk.js:832-835).
 *   The vendor's own expiry then decides whether the session is over.
 */
function reportExpiredSessions(provider: WalleyProvider): WalleyProvider {
  const request = provider.request.bind(provider);
  provider.request = ((args: Parameters<WalleyProvider['request']>[0]) => {
    if (!SESSION_METHODS.has(args.method)) return request(args);
    const { value, opened } = captureWindowOpen(() => request(args));
    return value.catch(async (error: unknown) => {
      const e = error as { code?: unknown; message?: unknown } | null;
      if (opened.windows.length === 0 && e?.code === -32603 && e.message === 'Not connected') {
        announceDisconnected(provider);
        throw walleySessionExpired(args.method);
      }
      if (args.method === 'ledgerApi' && e?.code === 4100) {
        let status: unknown;
        try { status = await request({ method: 'status' }); } catch { /* Unknown: keep the session. */ }
        if (explicitlyDisconnected(status)) announceDisconnected(provider);
      }
      throw error;
    });
  }) as WalleyProvider['request'];
  return provider;
}

/** The vendor's stored session expiry in ms, if it has one. */
function storedExpiry(): number | undefined {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SESSION_KEY);
    const expiresAt = raw ? (JSON.parse(raw) as { expiresAt?: unknown }).expiresAt : undefined;
    return typeof expiresAt === 'number' && Number.isFinite(expiresAt) ? expiresAt * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Walley 1.2 opens one window per request. It posts `{ ready: true }` once it can
 * take the request, after which the request is delivered; it answers with a
 * JSON-RPC response. It reports a window closed before that answer as 4001 and a
 * deadline as -32603, both without knowing whether the user approved.
 */
function guardWalley(provider: WalleyProvider, origin: string): OfficialProvider {
  return guardHostedProvider(provider as unknown as OfficialProvider, {
    walletId: 'walley',
    origin,
    approved: (data) => isRecord(data) && data.jsonrpc === '2.0' && 'result' in data,
    maySubmit: (_error, messages) =>
      messages.some((data) => isRecord(data) && data.ready === true) &&
      !messages.some((data) => isRecord(data) && data.jsonrpc === '2.0' && data.error != null),
  });
}

class PartyLayerWalleyAdapter extends WalleyAdapter {
  private readonly origin: string;
  private readonly expiryTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(options: { host: string }) {
    super(options);
    this.origin = new URL(options.host).origin;
  }

  /**
   * Tell the session owner when the session expires, instead of waiting for
   * the next request to find out. Re-armed only for a later expiry.
   */
  private watchExpiry(provider: WalleyProvider, after = 0): void {
    const expiresAt = storedExpiry();
    if (expiresAt === undefined || expiresAt <= after) return;
    const timer = setTimeout(() => {
      this.expiryTimers.delete(timer);
      // The vendor's status reads its own expiry (walley-dapp-sdk.js:953-966).
      void Promise.resolve(provider.request({ method: 'status' })).then((status) => {
        if (explicitlyDisconnected(status)) announceDisconnected(provider);
        else this.watchExpiry(provider, expiresAt);
      }, () => {});
    }, Math.min(Math.max(0, expiresAt - Date.now()), MAX_TIMER_MS));
    this.expiryTimers.add(timer);
  }

  private wrap(provider: WalleyProvider): WalleyProvider {
    const tracked = reportExpiredSessions(useCanonicalLedgerRequests(provider));
    const request = tracked.request.bind(tracked);
    tracked.request = ((args: Parameters<WalleyProvider['request']>[0]) => {
      const response = request(args);
      if (args.method === 'connect') void response.then(() => this.watchExpiry(tracked), () => {});
      return response;
    }) as WalleyProvider['request'];
    // The guarded provider has the vendor's request/event surface.
    return guardWalley(tracked, this.origin) as unknown as WalleyProvider;
  }

  override provider(): WalleyProvider {
    return this.wrap(super.provider());
  }

  override async restore(): Promise<WalleyProvider | null> {
    const provider = await super.restore();
    if (!provider) return null;
    const wrapped = this.wrap(provider);
    this.watchExpiry(provider);
    return wrapped;
  }

  override teardown(): void {
    for (const timer of this.expiryTimers) clearTimeout(timer);
    this.expiryTimers.clear();
    super.teardown();
  }
}

export const walleyHostedAdapterFactory: OfficialAdapterFactory = markOwnWindowRules({
  providerId: 'walley',
  create: host => new PartyLayerWalleyAdapter({ host }),
});
