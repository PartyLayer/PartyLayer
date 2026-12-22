// @vitest-environment jsdom
/**
 * Remote CIP-0103 wallets reached by URL (Splice Wallet Gateway, saved wallet
 * URLs) through `createRemoteWalletAdapter`, driven through the public client
 * against a mocked remote dApp API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WalletNotFoundError, toWalletId } from '@partylayer/core';
import type { WalletRegistryV1 } from '@partylayer/registry-client';
import { createPartyLayer } from './client';
import { createRemoteWalletAdapter, type RemoteWalletAdapterOptions } from './remote-wallet';

const RPC_URL = 'https://gateway.example/api/v0/dapp';
const WALLET_ORIGIN = 'https://wallet.example';
const LOGIN_URL = `${WALLET_ORIGIN}/login?session=s1`;
const APPROVE_URL = `${WALLET_ORIGIN}/approve/tx-1`;
const PARTY = 'party::alice';
const UPDATE_ID = `1220${'ab'.repeat(32)}`;
const UUID = '6f1c1d0e-4a6b-4d0e-9c1a-2b3c4d5e6f70';
const HINT = 'splice_discovery_client_session';
const OPTIONS: RemoteWalletAdapterOptions = { id: 'gateway', name: 'Gateway', url: RPC_URL, networks: ['devnet'] };
const SCOPED_KEY = `partylayer:remote-wallet:gateway:${RPC_URL}`;

function fakeWindow() {
  return {
    closed: false,
    location: { href: 'about:blank', replace: vi.fn() },
    close() { this.closed = true; },
  };
}
type FakeWindow = ReturnType<typeof fakeWindow>;

function post(source: FakeWindow, origin: string, data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { source: source as unknown as Window, origin, data }));
}

interface Call { method: string; params?: unknown; auth: string | null }

/** One server-sent event stream the adapter opened. */
interface EventStream {
  url: string;
  init: RequestInit;
  auth: string | null;
  closed: boolean;
  push(name: string, data: unknown): void;
  /** The server ends the stream. */
  end(): void;
}

type Handler = (params: unknown, auth: string | null) => unknown;

/**
 * A remote dApp API: sessions are bearer tokens the test authorizes. RPC goes to
 * the endpoint, events to `<endpoint>/events`; `events` may answer a stream
 * request with its own Response (a refusal, for instance).
 */
function gateway(handlers: Record<string, Handler> & { events?: (auth: string | null) => Response | undefined } = {}) {
  const calls: Call[] = [];
  const streams: EventStream[] = [];
  const live = new Set<string>();
  const encoder = new TextEncoder();
  const openEvents = (url: string, init: RequestInit): Response => {
    const auth = new Headers(init.headers).get('Authorization');
    const refused = handlers.events?.(auth);
    if (refused) return refused;
    if (!authorized(auth)) return new Response('', { status: 401 });
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
    const stream: EventStream = {
      url, init, auth, closed: false,
      push(name, data) {
        if (!stream.closed) controller.enqueue(encoder.encode(`event: ${name}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`));
      },
      end() {
        if (stream.closed) return;
        stream.closed = true;
        controller.close();
      },
    };
    init.signal?.addEventListener('abort', () => {
      if (stream.closed) return;
      stream.closed = true;
      controller.error(new DOMException('The operation was aborted', 'AbortError'));
    });
    streams.push(stream);
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const authorized = (auth: string | null) => !!auth && live.has(auth.replace(/^Bearer /, ''));
  const defaults: Record<string, (params: unknown, auth: string | null) => unknown> = {
    connect: () => ({ isConnected: false, isNetworkConnected: false, userUrl: LOGIN_URL }),
    status: (_params, auth) => authorized(auth)
      ? { provider: { id: 'gateway', providerType: 'remote' }, connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:devnet' } }
      : { provider: { id: 'gateway', providerType: 'remote' }, connection: { isConnected: false, isNetworkConnected: false } },
    getPrimaryAccount: (_params, auth) => authorized(auth)
      ? { partyId: PARTY, networkId: 'canton:devnet', primary: true }
      : { error: { code: 4100, message: 'Unauthorized' } },
    ledgerApi: () => ({ response: '{"offset":7}' }),
    prepareExecute: () => ({ userUrl: APPROVE_URL }),
    disconnect: () => null,
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith(`${RPC_URL}/events?`)) return openEvents(url, init);
    expect(url).toBe(RPC_URL);
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params?: unknown };
    const auth = new Headers(init.headers).get('Authorization');
    calls.push({ method, params, auth });
    const handler = handlers[method] ?? defaults[method];
    const result = handler ? await handler(params, auth) : { error: { code: -32601, message: 'Method not found' } };
    if (result instanceof Response) return result;
    if (result && typeof result === 'object' && 'error' in result) return Response.json({ jsonrpc: '2.0', id: 1, ...result });
    return Response.json({ jsonrpc: '2.0', id: 1, result: result ?? null });
  });
  vi.stubGlobal('fetch', fetch);
  const liveStream = () => streams.filter((stream) => !stream.closed).at(-1);
  return {
    calls,
    fetch,
    streams,
    liveStream,
    /** Push an event on the open stream. */
    fire: (name: string, data: unknown) => {
      const stream = liveStream();
      if (!stream) throw new Error('no open event stream');
      stream.push(name, data);
    },
    authorize: (token: string) => live.add(token),
    revoke: (token: string) => live.delete(token),
    methods: () => calls.map((call) => call.method),
    of: (method: string) => calls.filter((call) => call.method === method),
  };
}

const registry = (): WalletRegistryV1 => ({
  metadata: { registryVersion: '1.0.0', schemaVersion: '1.0.0', publishedAt: '2026-01-01T00:00:00.000Z', channel: 'stable', sequence: 1 },
  wallets: [],
} as unknown as WalletRegistryV1);

const clients: { destroy(): void }[] = [];
function makeClient(adapters: unknown[], network: 'devnet' | 'testnet' = 'devnet') {
  const client = createPartyLayer({
    network,
    app: { name: 'remote', origin: 'https://dapp.example' },
    additionalAdapters: adapters as never,
    discovery: { announce: false },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry());
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  return client;
}

let popup: FakeWindow;
let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  localStorage.clear();
  popup = fakeWindow();
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
});
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const walletId = toWalletId('gateway');

/** Connect with a login window that posts the standard auth-success message. */
async function connectWithLogin(client: ReturnType<typeof makeClient>, gw: ReturnType<typeof gateway>, token = 'tok-login') {
  await client.prewarm();
  const connection = client.connect({ walletId });
  await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LOGIN_URL));
  gw.authorize(token);
  post(popup, WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token, sessionId: 's1' });
  return connection;
}

describe('createRemoteWalletAdapter: connect', () => {
  it('opens the login window synchronously in the click, then connects with the token from the auth message', async () => {
    const gw = gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();

    const connection = client.connect({ walletId });
    // Opened inside the click, before any RPC was answered.
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe('about:blank');

    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LOGIN_URL));
    gw.authorize('tok-login');
    // A message from any other window or origin is ignored.
    post(fakeWindow(), WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'forged', sessionId: 's1' });
    post(popup, 'https://evil.example', { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'forged', sessionId: 's1' });
    post(popup, WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'tok-login', sessionId: 's1' });

    const session = await connection;
    expect(session).toMatchObject({ walletId: 'gateway', partyId: PARTY });
    expect(gw.of('getPrimaryAccount').every((call) => call.auth === 'Bearer tok-login')).toBe(true);
    expect(gw.calls.some((call) => call.auth === 'Bearer forged')).toBe(false);
    expect(popup.closed).toBe(true);
    expect(JSON.parse(localStorage.getItem(SCOPED_KEY)!)).toEqual({ token: 'tok-login' });
    // Events: the protocol's query token, plus the header; no referrer, no cookies.
    const stream = gw.liveStream()!;
    expect(stream.url).toBe('https://gateway.example/api/v0/dapp/events?token=tok-login');
    expect(stream.auth).toBe('Bearer tok-login');
    expect(stream.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  });

  it('ends the attempt promptly as a cancellation when the user closes the login window', async () => {
    const gw = gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    const started = Date.now();
    const connection = client.connect({ walletId });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    popup.close();
    await expect(connection).rejects.toMatchObject({ code: 'USER_REJECTED', details: { reason: 'window_closed' } });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(gw.of('status')).toHaveLength(0);

    // The next click opens a window synchronously again (the plan is re-warmed in the background).
    await new Promise((resolve) => setTimeout(resolve, 50));
    popup = fakeWindow();
    open.mockClear();
    const retry = client.connect({ walletId });
    expect(open).toHaveBeenCalledTimes(1);
    popup.close();
    await expect(retry).rejects.toMatchObject({ code: 'USER_REJECTED' });
  });

  it('keeps waiting after the login window closes itself once the wallet approved', async () => {
    const gw = gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    const connection = client.connect({ walletId });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    post(popup, WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'tok-late', sessionId: 's1' });
    popup.close();
    await new Promise((resolve) => setTimeout(resolve, 700));
    gw.authorize('tok-late');
    await expect(connection).resolves.toMatchObject({ partyId: PARTY });
  });

  it('reports a blocked login window as POPUP_BLOCKED, never as a cancellation', async () => {
    const gw = gateway();
    open.mockReturnValue(null);
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    await expect(client.connect({ walletId })).rejects.toMatchObject({
      code: 'POPUP_BLOCKED', details: { walletId: 'gateway', operation: 'connect' },
    });
    expect(gw.of('connect')).toHaveLength(0);
  });

  it('uses a session token returned in the connect result, with no auth message and no event', async () => {
    const gw = gateway({
      connect: () => ({ isConnected: false, isNetworkConnected: false, userUrl: LOGIN_URL, sessionToken: 'tok-result' }),
    });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    const started = Date.now();
    const connection = client.connect({ walletId });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LOGIN_URL));
    gw.authorize('tok-result');
    await expect(connection).resolves.toMatchObject({ partyId: PARTY });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(gw.of('status').at(-1)?.auth).toBe('Bearer tok-result');
    expect(JSON.parse(localStorage.getItem(SCOPED_KEY)!)).toEqual({ token: 'tok-result' });
  });

  it('accepts an auth message that carries no token when connect returned one', async () => {
    const gw = gateway({
      connect: () => ({ isConnected: false, isNetworkConnected: false, userUrl: LOGIN_URL, sessionToken: 'tok-result' }),
    });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    const connection = client.connect({ walletId });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    gw.authorize('tok-result');
    post(popup, WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', sessionId: 's1' });
    popup.close();
    await expect(connection).resolves.toMatchObject({ partyId: PARTY });
  });

  it('bounds the wait for the wallet to confirm an approved login', async () => {
    gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const connection = client.connect({ walletId });
      const check = expect(connection).rejects.toMatchObject({ code: 'TIMEOUT' });
      await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
      // Approved, but the wallet never reports the session as live.
      post(popup, WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'tok-never', sessionId: 's1' });
      await vi.advanceTimersByTimeAsync(16_000);
      await check;
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a network the URL does not serve before opening any window; Canton aliases match', async () => {
    gateway();
    const testnet = makeClient([createRemoteWalletAdapter(OPTIONS)], 'testnet');
    await expect(testnet.connect({ walletId })).rejects.toMatchObject({ code: 'WALLET_NOT_FOUND' });
    expect(open).not.toHaveBeenCalled();

    const aliased = createRemoteWalletAdapter({ ...OPTIONS, networks: ['canton:devnet'] });
    expect(aliased.supportsNetwork?.('devnet')).toBe(true);
    expect(aliased.supportsNetwork?.('canton:da-devnet')).toBe(true);
    expect(aliased.supportsNetwork?.('mainnet')).toBe(false);
    const local = createRemoteWalletAdapter({ ...OPTIONS, networks: ['local'] });
    expect(local.supportsNetwork?.('canton:da-local')).toBe(true);
    expect(createRemoteWalletAdapter({ ...OPTIONS, networks: undefined }).supportsNetwork?.('testnet')).toBe(true);
  });

  it('is listed only on the networks it serves', async () => {
    gateway();
    const devnet = makeClient([createRemoteWalletAdapter(OPTIONS)], 'devnet');
    expect((await devnet.listWallets()).map((wallet) => String(wallet.walletId))).toContain('gateway');
    const testnet = makeClient([createRemoteWalletAdapter(OPTIONS)], 'testnet');
    expect((await testnet.listWallets()).map((wallet) => String(wallet.walletId))).not.toContain('gateway');
  });

  it('rejects a URL that is not https, except a loopback host for development', () => {
    expect(() => createRemoteWalletAdapter({ ...OPTIONS, url: 'http://gateway.example/api/v0/dapp' })).toThrow(TypeError);
    expect(() => createRemoteWalletAdapter({ ...OPTIONS, url: 'javascript:alert(1)' })).toThrow(TypeError);
    expect(() => createRemoteWalletAdapter({ ...OPTIONS, url: 'not a url' })).toThrow(TypeError);
    expect(() => createRemoteWalletAdapter({ ...OPTIONS, id: '' })).toThrow(TypeError);
    expect(createRemoteWalletAdapter({ ...OPTIONS, url: 'http://localhost:3030/api/v0/dapp' }).walletId).toBe('gateway');
    expect(createRemoteWalletAdapter({ ...OPTIONS, url: 'http://127.0.0.1:3030/api/v0/dapp' }).walletId).toBe('gateway');
  });

  it('never navigates the window to a login page that is not https', async () => {
    gateway({ connect: () => ({ isConnected: false, userUrl: 'javascript:alert(1)' }) });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    await expect(client.connect({ walletId })).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
    expect(popup.location.replace).not.toHaveBeenCalled();
    expect(popup.closed).toBe(true);
  });

  it('connects when the wallet closes its own login window before its status turns live', async () => {
    const gw = gateway({
      connect: () => ({ isConnected: false, isNetworkConnected: false, userUrl: LOGIN_URL, sessionToken: 'tok-result' }),
    });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await client.prewarm();
    const connection = client.connect({ walletId });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LOGIN_URL));
    // The wallet finished and closed its window; its status lags by about a second.
    popup.close();
    setTimeout(() => gw.authorize('tok-result'), 1_000);
    await expect(connection).resolves.toMatchObject({ partyId: PARTY });
    expect(JSON.parse(localStorage.getItem(SCOPED_KEY)!)).toEqual({ token: 'tok-result' });
  });

  it('gives each client its own connection when one adapter instance is passed to two clients', async () => {
    const gw = gateway();
    const adapter = createRemoteWalletAdapter(OPTIONS);
    const first = makeClient([adapter]);
    await connectWithLogin(first, gw, 'tok-first');
    popup = fakeWindow();
    const second = makeClient([adapter]);
    await connectWithLogin(second, gw, 'tok-second');
    gw.calls.length = 0;

    await first.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    await second.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    expect(gw.of('ledgerApi').map((call) => call.auth)).toEqual(['Bearer tok-first', 'Bearer tok-second']);
    expect(await first.getActiveSession()).toMatchObject({ partyId: PARTY });
  });

  it('revokes and drops a token whose connect then fails the identity check', async () => {
    const gw = gateway({ getPrimaryAccount: () => ({ networkId: 'canton:devnet', primary: true }) });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await expect(connectWithLogin(client, gw)).rejects.toBeDefined();
    await vi.waitFor(() => expect(gw.of('disconnect').map((call) => call.auth)).toContain('Bearer tok-login'));
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
  });

  it('revokes its own earlier session when the user logs in again', async () => {
    const gw = gateway();
    const adapter = createRemoteWalletAdapter(OPTIONS);
    const client = makeClient([adapter]);
    await connectWithLogin(client, gw, 'tok-1');
    const provider = (adapter as unknown as { official: { provider(): { request(args: { method: string }): Promise<unknown> } } })
      .official.provider();
    popup = fakeWindow();
    gw.calls.length = 0;
    const again = provider.request({ method: 'connect' });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LOGIN_URL));
    expect(gw.of('disconnect').map((call) => call.auth)).toEqual(['Bearer tok-1']);
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
    gw.authorize('tok-2');
    post(popup, WALLET_ORIGIN, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'tok-2', sessionId: 's2' });
    await again;
    expect(JSON.parse(localStorage.getItem(SCOPED_KEY)!)).toEqual({ token: 'tok-2' });
  });

  it('release() revokes the session and drops its stored token', async () => {
    const gw = gateway();
    const adapter = createRemoteWalletAdapter(OPTIONS);
    const client = makeClient([adapter]);
    await connectWithLogin(client, gw);
    gw.calls.length = 0;
    (adapter as unknown as { official: { release(): void } }).official.release();
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
    await vi.waitFor(() => expect(gw.of('disconnect').map((call) => call.auth)).toEqual(['Bearer tok-login']));
  });
});

describe('createRemoteWalletAdapter: a URL the user saves during the session', () => {
  it('is added with client.registerAdapter, announced with wallets:changed, listed and connected without a new client', async () => {
    const gw = gateway();
    const client = makeClient([]);
    expect((await client.listWallets()).map((wallet) => String(wallet.walletId))).not.toContain('gateway');
    const changed = vi.fn();
    client.on('wallets:changed', changed);

    client.registerAdapter(createRemoteWalletAdapter(OPTIONS));
    expect(changed).toHaveBeenCalledWith({ type: 'wallets:changed', reason: 'registered' });
    expect((await client.listWallets()).map((wallet) => String(wallet.walletId))).toContain('gateway');

    const session = await connectWithLogin(client, gw);
    expect(session).toMatchObject({ walletId: 'gateway', partyId: PARTY });
    // The listing warmed it: the login window opened inside the click.
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('createRemoteWalletAdapter: configKey', () => {
  it('names the URL and networks the adapter reaches, so an edited saved URL is a different adapter', () => {
    const a = createRemoteWalletAdapter({ ...OPTIONS, url: 'https://a.example/api' });
    const same = createRemoteWalletAdapter({ ...OPTIONS, url: 'https://a.example/api' });
    const b = createRemoteWalletAdapter({ ...OPTIONS, url: 'https://b.example/api' });
    const otherNetworks = createRemoteWalletAdapter({ ...OPTIONS, url: 'https://a.example/api', networks: ['mainnet'] });
    expect(a.configKey).toContain('https://a.example/api');
    expect(same.configKey).toBe(a.configKey);
    expect(b.configKey).not.toBe(a.configKey);
    expect(otherNetworks.configKey).not.toBe(a.configKey);
    expect(String(b.walletId)).toBe(String(a.walletId));
  });
});

describe('createRemoteWalletAdapter: session storage and restore', () => {
  it('restores after a reload from its own scoped session, and never clears the page-global discovery key', async () => {
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const gw = gateway();
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const session = await connectWithLogin(first, gw);
    first.destroy();
    // Another discovery client on the page owns the global key.
    const foreign = JSON.stringify({ providerId: 'remote:https://other.example/api' });
    localStorage.setItem(HINT, foreign);
    gw.calls.length = 0;

    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const restored = await second.getActiveSession();
    expect(restored).toMatchObject({ sessionId: session.sessionId, partyId: PARTY });
    expect(gw.of('connect')).toHaveLength(0);
    expect(gw.of('status')[0]?.auth).toBe('Bearer tok-login');
    expect(open).toHaveBeenCalledTimes(1); // only the first login; restore is silent

    await expect(second.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))
      .resolves.toEqual({ response: '{"offset":7}' });
    await second.disconnect();
    expect(gw.of('disconnect')[0]?.auth).toBe('Bearer tok-login');
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
    expect(localStorage.getItem(HINT)).toBe(foreign);
    expect(removeItem.mock.calls.some(([key]) => key === HINT)).toBe(false);
  });

  it('does not restore a session the wallet no longer accepts, and drops only its own key', async () => {
    const gw = gateway();
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const session = await connectWithLogin(first, gw);
    first.destroy();
    const foreign = JSON.stringify({ providerId: 'gateway' });
    localStorage.setItem(HINT, foreign);
    gw.revoke('tok-login');

    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    expect(await second.getActiveSession()).toBeNull();
    expect(session.sessionId).toBeTruthy();
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
    expect(localStorage.getItem(HINT)).toBe(foreign);
  });

  it('restores a saved session when the app registers the adapter after an await at boot', async () => {
    const gw = gateway();
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const session = await connectWithLogin(first, gw);
    first.destroy();

    // Reload: the saved URLs are read from async storage, so the adapter is
    // registered only after the client's own restore found no wallet.
    const second = makeClient([]);
    const expired = vi.fn();
    const connected = vi.fn();
    second.on('session:expired', expired);
    second.on('session:connected', connected);
    expect(await second.getActiveSession()).toBeNull();
    expect(expired).not.toHaveBeenCalled();
    expect(localStorage.getItem(SCOPED_KEY)).not.toBeNull();

    second.registerAdapter(createRemoteWalletAdapter(OPTIONS));
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
    expect(await second.getActiveSession()).toMatchObject({ sessionId: session.sessionId, partyId: PARTY });
    expect(expired).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1); // silent: no new login window
  });

  it('keeps a saved session while the wallet cannot be reached at reload, and restores it once back online', async () => {
    let offline = false;
    const gw = gateway({
      status: (_params, auth) => {
        if (offline) throw new TypeError('Failed to fetch');
        return auth === 'Bearer tok-login'
          ? { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:devnet' } }
          : { connection: { isConnected: false, isNetworkConnected: false } };
      },
    });
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const session = await connectWithLogin(first, gw);
    first.destroy();

    offline = true;
    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const expired = vi.fn();
    const connected = vi.fn();
    second.on('session:expired', expired);
    second.on('session:connected', connected);
    expect(await second.getActiveSession()).toBeNull();
    expect(expired).not.toHaveBeenCalled();
    expect(localStorage.getItem(SCOPED_KEY)).not.toBeNull();

    offline = false;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
    expect(await second.getActiveSession()).toMatchObject({ sessionId: session.sessionId, partyId: PARTY });
    expect(expired).not.toHaveBeenCalled();
  });

  it('keeps a saved session when the wallet rate limits the restore (HTTP 429), and restores it later', async () => {
    let limited = false;
    const gw = gateway({
      status: (_params, auth) => {
        if (limited) return new Response('Too Many Requests', { status: 429 });
        return auth === 'Bearer tok-login'
          ? { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:devnet' } }
          : { connection: { isConnected: false, isNetworkConnected: false } };
      },
    });
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const session = await connectWithLogin(first, gw);
    first.destroy();

    limited = true;
    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const expired = vi.fn();
    const connected = vi.fn();
    second.on('session:expired', expired);
    second.on('session:connected', connected);
    expect(await second.getActiveSession()).toBeNull();
    // A rate limit says nothing about the token: the saved session stays.
    expect(expired).not.toHaveBeenCalled();
    expect(localStorage.getItem(SCOPED_KEY)).not.toBeNull();

    limited = false;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
    expect(await second.getActiveSession()).toMatchObject({ sessionId: session.sessionId, partyId: PARTY });
  });

  it('keeps a saved session when the wallet accepts the token but its network is down at reload, and restores it later', async () => {
    let networkDown = false;
    const gw = gateway({
      status: (_params, auth) => {
        if (auth !== 'Bearer tok-login') return { connection: { isConnected: false, isNetworkConnected: false } };
        return networkDown
          ? { connection: { isConnected: true, isNetworkConnected: false } }
          : { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:devnet' } };
      },
    });
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const session = await connectWithLogin(first, gw);
    first.destroy();

    networkDown = true;
    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const expired = vi.fn();
    const connected = vi.fn();
    second.on('session:expired', expired);
    second.on('session:connected', connected);
    expect(await second.getActiveSession()).toBeNull();
    // The wallet still accepts the token: the saved session stays.
    expect(expired).not.toHaveBeenCalled();
    expect(localStorage.getItem(SCOPED_KEY)).not.toBeNull();

    networkDown = false;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
    expect(await second.getActiveSession()).toMatchObject({ sessionId: session.sessionId, partyId: PARTY });
    expect(expired).not.toHaveBeenCalled();
  });

  it('reports a rate limited ledger read (HTTP 429) as RATE_LIMITED and keeps the session', async () => {
    const gw = gateway({ ledgerApi: () => new Response('Too Many Requests', { status: 429 }) });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(client, gw);
    await expect(client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))
      .rejects.toMatchObject({ code: 'RATE_LIMITED', details: { rpcCode: -32005, httpStatus: 429 } });
    expect(await client.getActiveSession()).toMatchObject({ partyId: PARTY });
    expect(localStorage.getItem(SCOPED_KEY)).not.toBeNull();
  });

  it('a click on the wallet being restored connects it, even while the silent probe still waits on the gateway', async () => {
    let slow = false;
    let probes = 0;
    const gw = gateway({
      status: (_params, auth) => {
        if (slow && probes++ === 0) return new Promise(() => { /* the slow gateway never answers the probe */ });
        return auth && /tok-/.test(auth)
          ? { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:devnet' } }
          : { connection: { isConnected: false, isNetworkConnected: false } };
      },
    });
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(first, gw);
    first.destroy();

    slow = true;
    popup = fakeWindow();
    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    void second.getActiveSession();
    await vi.waitFor(() => expect(probes).toBe(1));
    // The user clicks the same wallet while its restore probe is running.
    const session = await connectWithLogin(second, gw, 'tok-again');
    expect(session).toMatchObject({ walletId: 'gateway', partyId: PARTY });
    // The connection the click made is live: the probe did not tear it down.
    await expect(second.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))
      .resolves.toEqual({ response: '{"offset":7}' });
  });

  it('a picker opened right after a deferred restore retries it, even if the list was read just before', async () => {
    let mode: 'ok' | 'held' | 'offline' = 'ok';
    let release!: () => void;
    const gw = gateway({
      status: (_params, auth) => {
        if (mode === 'held') {
          mode = 'offline';
          return new Promise((_resolve, reject) => { release = () => reject(new TypeError('Failed to fetch')); });
        }
        if (mode === 'offline') throw new TypeError('Failed to fetch');
        return auth === 'Bearer tok-login'
          ? { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:devnet' } }
          : { connection: { isConnected: false, isNetworkConnected: false } };
      },
    });
    const first = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(first, gw);
    first.destroy();

    mode = 'held';
    const second = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    const connected = vi.fn();
    second.on('session:connected', connected);
    // The app lists wallets on mount while the restore still waits.
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await second.listWallets();
    release();
    expect(await second.getActiveSession()).toBeNull();
    // The gateway recovers (no online event); the user opens the picker.
    mode = 'ok';
    await second.listWallets();
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
  });

  it('keeps sessions of different URLs apart', async () => {
    const gw = gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(client, gw);
    localStorage.setItem('partylayer:remote-wallet:gateway:https://other.example/api/', JSON.stringify({ token: 'other' }));
    await client.disconnect();
    expect(localStorage.getItem('partylayer:remote-wallet:gateway:https://other.example/api/')).toContain('other');
  });
});

describe('createRemoteWalletAdapter: ledger API', () => {
  it('forwards query and path intact', async () => {
    const gw = gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(client, gw);
    await client.ledgerApi({
      requestMethod: 'POST',
      resource: '/v2/commands/completions',
      body: JSON.stringify({ userId: 'u1', parties: [PARTY], beginExclusive: 5 }),
      query: { limit: 100, stream_idle_timeout_ms: 500 },
      path: { party: PARTY },
    });
    expect(gw.of('ledgerApi').at(-1)).toMatchObject({
      auth: 'Bearer tok-login',
      params: {
        requestMethod: 'post',
        resource: '/v2/commands/completions',
        body: { userId: 'u1', parties: [PARTY], beginExclusive: 5 },
        query: { limit: 100, stream_idle_timeout_ms: 500 },
        path: { party: PARTY },
      },
    });
  });
});

describe('createRemoteWalletAdapter: transactions', () => {
  const signedTx = { commandId: 'cmd-1', commands: [{ CreateCommand: { templateId: 't', createArguments: {} } }] };

  async function connected() {
    const gw = gateway();
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(client, gw);
    popup = fakeWindow();
    open.mockClear();
    return { gw, client };
  }

  it('waits for the wallet outcome and accepts only a Canton update id: a UUID is never an updateId', async () => {
    const { gw, client } = await connected();
    const first = client.submitTransaction({ signedTx });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(APPROVE_URL));
    expect(gw.of('prepareExecute')[0]).toMatchObject({ auth: 'Bearer tok-login', params: { commandId: 'cmd-1' } });
    gw.fire('txChanged', { status: 'executed', commandId: 'other-command', payload: { updateId: UPDATE_ID } });
    gw.fire('txChanged', { status: 'executed', commandId: 'cmd-1', payload: { updateId: UUID } });
    const receipt = await first;
    expect(receipt.updateId).toBeUndefined();
    expect(receipt.transactionHash).toBeUndefined();
    expect(receipt.commandId).toBe('cmd-1');

    popup = fakeWindow();
    const second = client.submitTransaction({ signedTx: { ...signedTx, commandId: 'cmd-2' } });
    await vi.waitFor(() => expect(gw.of('prepareExecute')).toHaveLength(2));
    gw.fire('txChanged', { status: 'executed', commandId: 'cmd-2', payload: { updateId: UPDATE_ID, completionOffset: 9 } });
    await expect(second).resolves.toMatchObject({ updateId: UPDATE_ID, completionOffset: 9, commandId: 'cmd-2' });
    expect(gw.of('prepareExecute')).toHaveLength(2);
  });

  it('reports a wallet-reported failure as terminal, not as unknown', async () => {
    const { gw, client } = await connected();
    const pending = client.submitTransaction({ signedTx });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    gw.fire('txChanged', { status: 'failed', commandId: 'cmd-1' });
    await expect(pending).rejects.toMatchObject({ code: 'TRANSACTION_REJECTED', details: { transactionStatus: 'failed', commandId: 'cmd-1' } });
  });

  it('is SUBMISSION_OUTCOME_UNKNOWN when the approval window closes after the wallet accepted the command', async () => {
    const { gw, client } = await connected();
    const pending = client.submitTransaction({ signedTx });
    const check = expect(pending).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'gateway', commandId: 'cmd-1' },
    });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    popup.close();
    await check;
    expect(gw.of('prepareExecute')).toHaveLength(1);
  }, 10_000);

  it('is SUBMISSION_OUTCOME_UNKNOWN when the dispatch itself got no answer, and a definite refusal is not', async () => {
    const { gw, client } = await connected();
    gw.fetch.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    await expect(client.submitTransaction({ signedTx })).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-1' },
    });
    expect(popup.closed).toBe(true);

    popup = fakeWindow();
    gw.fetch.mockImplementationOnce(async () =>
      Response.json({ jsonrpc: '2.0', id: 1, error: { code: 4001, message: 'User rejected the request' } }));
    await expect(client.submitTransaction({ signedTx: { ...signedTx, commandId: 'cmd-3' } }))
      .rejects.toMatchObject({ code: 'USER_REJECTED' });
  });

  it('reports a definite refusal before dispatch as not submitted, never as unknown', async () => {
    const { gw, client } = await connected();
    gw.fetch.mockImplementationOnce(async () =>
      Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } }));
    const error = await client.submitTransaction({ signedTx }).catch((caught: unknown) => caught) as { code: string; details: Record<string, unknown> };
    expect(error).toMatchObject({
      code: 'WALLET_REFUSED',
      details: { walletId: 'gateway', stage: 'prepare', submitted: false, transactionStatus: 'failed' },
    });
    expect(error.details.commandId).toBeUndefined();
    expect(popup.closed).toBe(true);

    // A refusal saying the command id is already in use may follow a delivery.
    popup = fakeWindow();
    gw.fetch.mockImplementationOnce(async () =>
      Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'Command id already used' } }));
    await expect(client.submitTransaction({ signedTx: { ...signedTx, commandId: 'cmd-4' } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-4' } });
  });

  it('ends the session when the wallet refuses the dispatch as unauthorized, and reports it as not submitted', async () => {
    const { gw, client } = await connected();
    gw.fetch.mockImplementationOnce(async () => new Response('', { status: 401 }));
    const error = await client.submitTransaction({ signedTx }).catch((caught: unknown) => caught) as { code: string; details: Record<string, unknown> };
    expect(error).toMatchObject({
      code: 'SESSION_EXPIRED',
      details: { stage: 'prepare', submitted: false, transactionStatus: 'failed' },
    });
    expect(error.details.commandId).toBeUndefined();
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
    await vi.waitFor(async () => expect(await client.getActiveSession()).toBeNull());
  });

  it('waits for the outcome after the window closes once the wallet reported the command signed', async () => {
    const { gw, client } = await connected();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const pending = client.submitTransaction({ signedTx });
      const check = expect(pending).resolves.toMatchObject({ updateId: UPDATE_ID, commandId: 'cmd-1' });
      await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(APPROVE_URL));
      gw.fire('txChanged', { status: 'signed', commandId: 'cmd-1' });
      popup.close();
      await vi.advanceTimersByTimeAsync(20_000);
      gw.fire('txChanged', { status: 'executed', commandId: 'cmd-1', payload: { updateId: UPDATE_ID } });
      await check;
    } finally {
      vi.useRealTimers();
    }
  });

  it('reopens a dropped event stream and still receives the outcome', async () => {
    const { gw, client } = await connected();
    gw.liveStream()!.end();
    await vi.waitFor(() => expect(gw.liveStream()).toBeDefined(), { timeout: 3_000 });
    expect(gw.streams).toHaveLength(2);
    const pending = client.submitTransaction({ signedTx });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(APPROVE_URL));
    gw.fire('txChanged', { status: 'executed', commandId: 'cmd-1', payload: { updateId: UPDATE_ID } });
    await expect(pending).resolves.toMatchObject({ updateId: UPDATE_ID });
  });

  it('ends the session and the wait as unknown when the event stream is refused as unauthorized', async () => {
    const { gw, client } = await connected();
    const pending = client.submitTransaction({ signedTx });
    const check = expect(pending).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-1' } });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(APPROVE_URL));
    gw.revoke('tok-login');
    gw.liveStream()!.end();
    await check;
    expect(localStorage.getItem(SCOPED_KEY)).toBeNull();
    await vi.waitFor(async () => expect(await client.getActiveSession()).toBeNull());
  });

  it('ends an in-flight wait as unknown, promptly, once the stream cannot be reopened', async () => {
    let down = false;
    const gw = gateway({ events: () => (down ? new Response('', { status: 503 }) : undefined) });
    const client = makeClient([createRemoteWalletAdapter(OPTIONS)]);
    await connectWithLogin(client, gw);
    popup = fakeWindow();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const pending = client.submitTransaction({ signedTx });
      const check = expect(pending).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-1' } });
      await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(APPROVE_URL));
      down = true;
      gw.liveStream()!.end();
      await vi.advanceTimersByTimeAsync(10_000);
      await check;
      // Approving the still-open window now would execute behind the app's back.
      expect(popup.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a blocked approval window as POPUP_BLOCKED and dispatches nothing', async () => {
    const { gw, client } = await connected();
    open.mockReturnValue(null);
    await expect(client.submitTransaction({ signedTx })).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
    expect(gw.of('prepareExecute')).toHaveLength(0);
  });
});
