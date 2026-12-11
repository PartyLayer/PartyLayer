// @vitest-environment jsdom
/**
 * Remote CIP-0103 wallets reached by URL (Splice Wallet Gateway, saved wallet
 * URLs) through `createRemoteWalletAdapter`, driven through the public client
 * against a mocked remote dApp API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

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

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly listeners = new Map<string, ((event: { data: string }) => void)[]>();
  closed = false;
  constructor(readonly url: string) { FakeEventSource.instances.push(this); }
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() { this.closed = true; }
  fire(name: string, data: unknown) {
    for (const listener of this.listeners.get(name) ?? []) listener({ data: JSON.stringify(data) });
  }
  static live() { return FakeEventSource.instances.filter((source) => !source.closed).at(-1); }
}

interface Call { method: string; params?: unknown; auth: string | null }

/** A remote dApp API: sessions are bearer tokens the test authorizes. */
function gateway(handlers: Record<string, (params: unknown, auth: string | null) => unknown> = {}) {
  const calls: Call[] = [];
  const live = new Set<string>();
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
    expect(url).toBe(RPC_URL);
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params?: unknown };
    const auth = new Headers(init.headers).get('Authorization');
    calls.push({ method, params, auth });
    const handler = handlers[method] ?? defaults[method];
    const result = handler ? await handler(params, auth) : { error: { code: -32601, message: 'Method not found' } };
    if (result && typeof result === 'object' && 'error' in result) return Response.json({ jsonrpc: '2.0', id: 1, ...result });
    return Response.json({ jsonrpc: '2.0', id: 1, result: result ?? null });
  });
  vi.stubGlobal('fetch', fetch);
  return {
    calls,
    fetch,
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
  FakeEventSource.instances = [];
  popup = fakeWindow();
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  vi.stubGlobal('EventSource', FakeEventSource);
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
    expect(FakeEventSource.live()?.url).toBe('https://gateway.example/api/v0/dapp/events?token=tok-login');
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

  it('accepts a Cauri-style auth message that carries no token when connect returned one', async () => {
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
    FakeEventSource.live()!.fire('txChanged', { status: 'executed', commandId: 'other-command', payload: { updateId: UPDATE_ID } });
    FakeEventSource.live()!.fire('txChanged', { status: 'executed', commandId: 'cmd-1', payload: { updateId: UUID } });
    const receipt = await first;
    expect(receipt.updateId).toBeUndefined();
    expect(receipt.transactionHash).toBeUndefined();
    expect(receipt.commandId).toBe('cmd-1');

    popup = fakeWindow();
    const second = client.submitTransaction({ signedTx: { ...signedTx, commandId: 'cmd-2' } });
    await vi.waitFor(() => expect(gw.of('prepareExecute')).toHaveLength(2));
    FakeEventSource.live()!.fire('txChanged', { status: 'executed', commandId: 'cmd-2', payload: { updateId: UPDATE_ID, completionOffset: 9 } });
    await expect(second).resolves.toMatchObject({ updateId: UPDATE_ID, completionOffset: 9, commandId: 'cmd-2' });
    expect(gw.of('prepareExecute')).toHaveLength(2);
  });

  it('reports a wallet-reported failure as terminal, not as unknown', async () => {
    const { client } = await connected();
    const pending = client.submitTransaction({ signedTx });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    FakeEventSource.live()!.fire('txChanged', { status: 'failed', commandId: 'cmd-1' });
    await expect(pending).rejects.toMatchObject({ code: 'TRANSPORT_ERROR', details: { transactionStatus: 'failed', commandId: 'cmd-1' } });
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

  it('reports a blocked approval window as POPUP_BLOCKED and dispatches nothing', async () => {
    const { gw, client } = await connected();
    open.mockReturnValue(null);
    await expect(client.submitTransaction({ signedTx })).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
    expect(gw.of('prepareExecute')).toHaveLength(0);
  });
});
