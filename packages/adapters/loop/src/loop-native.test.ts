import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterContext, PersistedSession, Session } from '@partylayer/core';

/** A Canton update id: a SHA-256 multihash, `1220` plus 64 hex digits. */
const UPDATE_ID = '1220eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

const vendor = vi.hoisted(() => ({
  init: vi.fn(), connect: vi.fn(), autoConnect: vi.fn(), logout: vi.fn(),
  getCip103Provider: vi.fn(),
}));
vi.mock('@fivenorth/loop-sdk', () => ({ loop: vendor }));

const context = (network = 'devnet'): AdapterContext => ({
  network, appName: 'Test application', origin: 'https://dapp.example',
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  registry: { getWallet: vi.fn() }, storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() },
  timeout: vi.fn(),
});
const saved = (): PersistedSession => ({
  sessionId: 'session' as Session['sessionId'], walletId: 'loop' as Session['walletId'],
  partyId: 'alice::namespace' as Session['partyId'], network: 'devnet', origin: 'https://dapp.example',
  createdAt: Date.now(), capabilitiesSnapshot: ['connect', 'ledgerApi'],
});

describe('Loop native provider boundary', () => {
  let Adapter: typeof import('./loop-adapter').LoopAdapter;
  let request: ReturnType<typeof vi.fn>;
  let account: { partyId: string; networkId: string; publicKey: string };
  let connection: { isConnected: boolean; isNetworkConnected: boolean };
  let legacy: { party_id: string; getAccount: ReturnType<typeof vi.fn> };
  let listeners: Map<string, Array<(payload: unknown) => void>>;
  const emit = (event: string, payload: unknown) => { for (const listener of listeners.get(event) ?? []) listener(payload); };

  beforeEach(async () => {
    vi.resetModules(); vi.resetAllMocks();
    // The page-level runtime lives on a global symbol; each test is a new page.
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('@partylayer/adapter-loop/runtimes@1')];
    localStorage.clear();
    account = { partyId: 'alice::namespace', networkId: 'canton:devnet', publicKey: 'public-key' };
    connection = { isConnected: true, isNetworkConnected: true };
    legacy = { party_id: account.partyId, getAccount: vi.fn().mockResolvedValue({ has_preapproval: true }) };
    request = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'connect') {
        vendor.init.mock.calls[0][0].onAccept(legacy);
        return connection;
      }
      if (method === 'status') { vendor.init.mock.calls[0][0].onAccept(legacy); return { connection, network: { networkId: account.networkId } }; }
      if (method === 'getPrimaryAccount') return account;
      if (method === 'disconnect') return null;
      if (method === 'ledgerApi') return { offset: 77 };
      throw new Error(`Unexpected request ${method}`);
    });
    listeners = new Map();
    vendor.getCip103Provider.mockReturnValue({
      request,
      on: vi.fn((event: string, listener: (payload: unknown) => void) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      }),
      removeListener: vi.fn(),
    });
    // The legacy flow is deliberately functional: a test must detect using it.
    vendor.connect.mockImplementation(async () => vendor.init.mock.calls[0][0].onAccept(legacy));
    vendor.autoConnect.mockImplementation(async () => vendor.init.mock.calls[0][0].onAccept(legacy));
    Adapter = (await import('./loop-adapter')).LoopAdapter;
  });
  afterEach(() => { vi.useRealTimers(); });

  it('connects natively and preserves payout metadata', async () => {
    const result = await new Adapter().connect(context());
    expect(request).toHaveBeenCalledWith({ method: 'connect' });
    expect(request).toHaveBeenCalledWith({ method: 'getPrimaryAccount' });
    expect(result).toMatchObject({ partyId: account.partyId, session: { network: 'devnet', hasPreapproval: true } });
    expect(vendor.connect).not.toHaveBeenCalled();
  });
  it.each(['dev', 'da-devnet', 'canton:devnet', 'canton:da-devnet'])('accepts alias %s without a network switch', async network => {
    const adapter = new Adapter();
    // The public predicate narrows canonical names only; connect accepts aliases.
    expect(adapter.supportsNetwork(network)).toBe(false);
    const result = await adapter.connect(context(network));
    expect(vendor.init).toHaveBeenCalledWith(expect.objectContaining({ network: 'devnet' }));
    // The session carries the application's configured id, not Loop's alias.
    expect(result.session.network).toBe(network);
  });
  it('initializes once across disconnect, adapter recreation and restore', async () => {
    const first = new Adapter(); await first.connect(context()); await first.disconnect(context(), saved());
    const second = new Adapter(); expect(await second.restore(context(), saved())).toMatchObject({ partyId: account.partyId });
    await second.disconnect(context(), saved()); await new Adapter().connect(context());
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });
  it('refuses a second network before reinitialization or wallet connect', async () => {
    const first = new Adapter(); await first.connect(context()); await first.disconnect(context(), saved());
    request.mockClear();
    await expect(new Adapter().connect(context('testnet'))).rejects.toThrow(/reload/i);
    expect(vendor.init).toHaveBeenCalledTimes(1); expect(request).not.toHaveBeenCalledWith({ method: 'connect' });
  });
  it('rejects a mismatched live wallet network', async () => {
    account.networkId = 'canton:mainnet';
    await expect(new Adapter().connect(context())).rejects.toThrow(/network/i);
  });
  it('does not accept isConnected:false', async () => {
    connection.isConnected = false;
    await expect(new Adapter().connect(context())).rejects.toThrow();
  });
  // Changed: isNetworkConnected:false is Loop's ledger health check failing or
  // being slow, not a sign that the session is invalid.
  it('accepts isNetworkConnected:false and logs it', async () => {
    connection.isNetworkConnected = false;
    const ctx = context();
    await expect(new Adapter().connect(ctx)).resolves.toMatchObject({ partyId: account.partyId });
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/ledger network/), expect.any(Object));
  });
  it.each(['party', 'network', 'disconnected'])('restore refuses stale %s without opening connect', async mismatch => {
    if (mismatch === 'party') account.partyId = 'bob::namespace';
    if (mismatch === 'network') account.networkId = 'canton:mainnet';
    if (mismatch === 'disconnected') connection.isConnected = false;
    expect(await new Adapter().restore(context(), saved())).toBeNull();
    expect(request).not.toHaveBeenCalledWith({ method: 'connect' });
  });
  it('refuses an expired or differently configured saved session without vendor calls', async () => {
    expect(await new Adapter().restore(context(), { ...saved(), expiresAt: Date.now() - 1 })).toBeNull();
    expect(await new Adapter().restore(context('mainnet'), saved())).toBeNull();
    expect(vendor.init).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it('lets a new adapter take over an established connection without revoking it', async () => {
    // Changed: this used to throw "Another Loop adapter owns the connection",
    // which left Loop unusable until reload once a client was recreated with
    // fresh adapter instances (getBuiltinAdapters() per client).
    const first = new Adapter(); const second = new Adapter(); await first.connect(context()); request.mockClear();
    await expect(second.connect(context())).resolves.toMatchObject({ partyId: account.partyId });
    await expect(first.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).rejects.toThrow(/Not connected/);
    await first.disconnect(context(), saved());
    expect(request).not.toHaveBeenCalledWith({ method: 'disconnect' });
    expect(vendor.logout).not.toHaveBeenCalled();
    await expect(second.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).resolves.toEqual({ response: '{"offset":77}' });
  });
  it('does not take over from an adapter that is waiting for the user to approve', async () => {
    request.mockImplementationOnce(() => new Promise(() => {}));
    const first = new Adapter(); void first.connect(context()).catch(() => {});
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'connect' }));
    await expect(new Adapter().connect(context())).rejects.toThrow(/another Loop adapter is connecting/i);
    first.dispose();
  });
  it('cancels a pending connect and prevents its late completion from reviving the session', async () => {
    let finish!: (result: unknown) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const adapter = new Adapter(); const connecting = adapter.connect(context());
    const rejected = expect(connecting).rejects.toThrow(/cancel/i);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'connect' }));
    await adapter.disconnect(context(), saved()); await rejected;
    vendor.init.mock.calls[0][0].onAccept(legacy);
    finish(connection); await Promise.resolve();
    await expect(adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).rejects.toThrow(/Not connected/);
    expect(request).not.toHaveBeenCalledWith({ method: 'getPrimaryAccount' });
  });
  it('bounds timeout even when ticket revocation is slow, and a new connect waits for that cleanup', async () => {
    vi.useFakeTimers();
    let revoked!: () => void;
    const working = request.getMockImplementation()!;
    request.mockImplementation(({ method }) => method === 'disconnect' ? new Promise<void>(resolve => { revoked = resolve; }) : new Promise(() => {}));
    const adapter = new Adapter(); const connecting = adapter.connect(context(), { timeoutMs: 25 });
    const rejected = expect(connecting).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(25); await rejected;
    // Changed: this used to reject with "Loop disconnect is still in progress".
    request.mockImplementation(working);
    const retry = new Adapter().connect(context());
    await vi.advanceTimersByTimeAsync(0);
    const connectsBefore = request.mock.calls.filter(([payload]) => payload.method === 'connect').length;
    revoked();
    await expect(retry).resolves.toMatchObject({ partyId: account.partyId });
    expect(request.mock.calls.filter(([payload]) => payload.method === 'connect').length).toBe(connectsBefore + 1);
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });
  it('does not bind the legacy signing provider to a different verified account', async () => {
    legacy.party_id = 'other::namespace';
    await expect(new Adapter().connect(context())).rejects.toThrow(/identity/i);
  });
  it('routes transaction hooks only to the current adapter after client recreation', async () => {
    const first = new Adapter(); const oldEvents = vi.fn(); first.on('txStatus', oldEvents);
    await first.connect(context()); await first.disconnect(context(), saved());
    const second = new Adapter(); const events = vi.fn(); second.on('txStatus', events); await second.connect(context());
    vendor.init.mock.calls[0][0].onTransactionUpdate({ update_id: UPDATE_ID, command_id: 'command' });
    expect(oldEvents).not.toHaveBeenCalled(); expect(events).toHaveBeenCalledWith(expect.objectContaining({ txId: UPDATE_ID, status: 'committed' }));
  });
  it('preserves an explicit rejection without automatically reopening connect', async () => {
    request.mockRejectedValueOnce(Object.assign(new Error('User rejected connection'), { code: 4001 }));
    await expect(new Adapter().connect(context())).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(request.mock.calls.filter(([payload]) => payload.method === 'connect')).toHaveLength(1);
  });
  it('clears vendor local authorization on failed revocation without clearing application storage', async () => {
    const adapter = new Adapter(); const ctx = context(); await adapter.connect(ctx);
    request.mockRejectedValueOnce(new Error('Ticket revocation unavailable'));
    // Changed: disconnect used to rethrow here, so the client kept a dead session.
    await expect(adapter.disconnect(ctx, saved())).resolves.toBeUndefined();
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/revoke/), expect.objectContaining({ error: 'Ticket revocation unavailable' }));
    expect(vendor.logout).toHaveBeenCalledTimes(1); expect(ctx.storage.clear).not.toHaveBeenCalled();
    await expect(adapter.ledgerApi(ctx, saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).rejects.toThrow(/Not connected/);
  });
  it('disposes an active owner without revoking its ticket and silently restores a new adapter', async () => {
    const first = new Adapter(); const oldEvents = vi.fn(); first.on('txStatus', oldEvents);
    await first.connect(context()); request.mockClear();
    first.dispose(); first.dispose();
    expect(request).not.toHaveBeenCalled(); expect(vendor.logout).not.toHaveBeenCalled();
    // A still-authorized vendor provider need not emit another onAccept callback.
    request.mockImplementation(async ({ method }) => {
      if (method === 'status') return { connection, network: { networkId: account.networkId } };
      if (method === 'getPrimaryAccount') return account;
      throw new Error(`Unexpected request ${method}`);
    });
    const second = new Adapter(); expect(await second.restore(context(), saved())).toMatchObject({ partyId: account.partyId });
    const events = vi.fn(); second.on('txStatus', events);
    vendor.init.mock.calls[0][0].onTransactionUpdate({ update_id: UPDATE_ID });
    expect(events).toHaveBeenCalledTimes(1); expect(oldEvents).not.toHaveBeenCalled();
    expect(vendor.init).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalledWith({ method: 'connect' });
    expect(request).not.toHaveBeenCalledWith({ method: 'disconnect' });
  });
  it('ignores a disposed restore completion after a newer owner has restored', async () => {
    const first = new Adapter(); await first.connect(context());
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const restoring = first.restore(context(), saved());
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    first.dispose(); expect(await restoring).toBeNull();
    const second = new Adapter(); expect(await second.restore(context(), saved())).not.toBeNull();
    finish({ connection, network: { networkId: account.networkId } }); await Promise.resolve();
    await expect(second.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).resolves.toEqual({ response: '{"offset":77}' });
    expect(request).not.toHaveBeenCalledWith({ method: 'disconnect' });
  });
  it('removes the connect abort listener once the session has been accepted', async () => {
    const abort = new AbortController(); const adapter = new Adapter();
    await adapter.connect(context(), { signal: abort.signal }); request.mockClear(); abort.abort();
    expect(request).not.toHaveBeenCalled();
    await expect(adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).resolves.toEqual({ response: '{"offset":77}' });
  });
  it('pre-aborted connect performs no initialization or wallet work', async () => {
    const abort = new AbortController(); abort.abort();
    await expect(new Adapter().connect(context(), { signal: abort.signal })).rejects.toThrow(/cancel/i);
    expect(vendor.init).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it.each(['abort', 'dispose'])('%s cancels a pending user connect and revokes its pending ticket', async action => {
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const abort = new AbortController(); const adapter = new Adapter();
    const connecting = adapter.connect(context(), { signal: abort.signal });
    const rejected = expect(connecting).rejects.toThrow(/cancel/i);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    if (action === 'abort') abort.abort(); else adapter.dispose();
    await rejected;
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'disconnect' }));
    finish(connection); await Promise.resolve();
    await expect(adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).rejects.toThrow(/Not connected/);
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });
  it('passes modern ledger bodies and separate query unchanged to native ledgerApi', async () => {
    const adapter = new Adapter(); const ctx = context(); await adapter.connect(ctx);
    const body = { eventFormat: { filtersByParty: { [account.partyId]: { cumulative: [] } }, verbose: true }, activeAtOffset: 75 };
    await adapter.ledgerApi(ctx, saved(), { requestMethod: 'POST', resource: '/v2/state/active-contracts', body });
    expect(request).toHaveBeenCalledWith({ method: 'ledgerApi', params: { requestMethod: 'post', resource: '/v2/state/active-contracts', body } });
    const params = { requestMethod: 'POST' as const, resource: '/v2/commands/completions', body: '{}', query: { limit: 100, stream_idle_timeout_ms: 500 } };
    await adapter.ledgerApi(ctx, saved(), params);
    expect(request).toHaveBeenCalledWith({ method: 'ledgerApi', params: { ...params, requestMethod: 'post', body: {} } });
    expect(await adapter.ledgerApi(ctx, saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).toEqual({ response: '{"offset":77}' });
  });
  it('uses actual vendor logout to close canceled UI once without revoking a later ticket', async () => {
    const actual = await vi.importActual<typeof import('@fivenorth/loop-sdk')>('@fivenorth/loop-sdk');
    let authorized = false;
    let completeRevocation!: () => void;
    const close = vi.fn();
    const revoke = vi.fn(() => new Promise<void>(resolve => { completeRevocation = resolve; }));
    const session = { ticketId: 'first-ticket' as string | undefined, authToken: 'first-token' as string | undefined,
      ticketAuthToken: 'first-token', isAuthorized: () => authorized,
      reset: () => { session.ticketId = undefined; session.authToken = undefined; authorized = false; },
    };
    const metadata = { primary: true, partyId: account.partyId, publicKey: account.publicKey,
      hint: 'alice', namespace: 'namespace', status: 'allocated', networkId: account.networkId, signingProviderId: 'loop' };
    const provider = { ...legacy, public_key: account.publicKey, rejectPendingRequests: vi.fn(),
      getAccount: vi.fn().mockResolvedValue({ party_id: account.partyId, public_key: account.publicKey, cip103: metadata }),
    };
    const state = actual.loop as unknown as { connection: unknown; session: unknown; provider: unknown };
    vendor.init.mockImplementation(options => {
      actual.loop.init(options);
      state.connection = { walletUrl: 'https://wallet.example', disconnect: revoke, closeWebSocket: close,
        getProviderStatus: async () => ({ is_network_connected: true, network_id: account.networkId, signing_provider_id: 'loop' }) };
      state.session = session;
    });
    vendor.getCip103Provider.mockImplementation(() => actual.loop.getCip103Provider());
    vendor.logout.mockImplementation(() => actual.loop.logout());
    const connect = vi.spyOn(actual.loop, 'connect').mockImplementationOnce(() => new Promise(() => {}))
      .mockImplementationOnce(async () => {
        authorized = true; session.ticketId = 'second-ticket'; session.authToken = 'second-token'; state.provider = provider;
        vendor.init.mock.calls[0][0].onAccept(provider);
      });
    try {
      const first = new Adapter(); const abort = new AbortController();
      const pending = first.connect(context(), { signal: abort.signal }); const rejected = expect(pending).rejects.toThrow(/cancel/i);
      await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
      abort.abort(); await rejected;
      expect(close).toHaveBeenCalled(); expect(revoke).toHaveBeenCalledTimes(1);
      const second = new Adapter();
      await vi.waitFor(async () => { expect(await second.connect(context())).toMatchObject({ partyId: account.partyId }); });
      const closesBeforeOldRevocation = close.mock.calls.length;
      completeRevocation(); await Promise.resolve(); await Promise.resolve();
      expect(revoke).toHaveBeenCalledTimes(1); expect(state.provider).toBe(provider);
      expect(close).toHaveBeenCalledTimes(closesBeforeOldRevocation); expect(session.ticketId).toBe('second-ticket');
    } finally {
      completeRevocation?.(); connect.mockRestore();
    }
  });
  it('satisfies the actual vendor validator for bodyless GET and optional query fields', async () => {
    const { Cip103Provider } = await vi.importActual<typeof import('@fivenorth/loop-sdk')>('@fivenorth/loop-sdk');
    const ledger = vi.fn().mockResolvedValue({ offset: 91 });
    vendor.getCip103Provider.mockReturnValue(new Cip103Provider({
      connect: async () => { vendor.init.mock.calls[0][0].onAccept(legacy); return connection; },
      status: async () => ({ provider: { id: 'loop', providerType: 'remote' }, connection, network: { networkId: account.networkId } }),
      getPrimaryAccount: async () => ({ ...account, primary: true, status: 'allocated', hint: 'alice', namespace: 'namespace', signingProviderId: 'loop' }),
      ledgerApi: ledger,
    }));
    const adapter = new Adapter(); await adapter.connect(context());
    expect(await adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).toEqual({ response: '{"offset":91}' });
    const params = { requestMethod: 'POST' as const, resource: '/v2/commands/completions', body: '{}', query: { limit: 100, stream_idle_timeout_ms: 500 } };
    await adapter.ledgerApi(context(), saved(), params);
    expect(ledger).toHaveBeenLastCalledWith({ ...params, requestMethod: 'post', body: {} });
  });
  it('never retries or translates a native ledger rejection', async () => {
    const adapter = new Adapter(); await adapter.connect(context()); request.mockClear();
    const cause = new Error('Unexpected active-contracts fields'); request.mockRejectedValueOnce(cause);
    await expect(adapter.ledgerApi(context(), saved(), { requestMethod: 'POST', resource: '/v2/state/active-contracts', body: { verbose: true } })).rejects.toThrow(/Unexpected active-contracts fields/);
    expect(request).toHaveBeenCalledTimes(1);
  });
  // ── Restore and connect must not revoke an authorization on a transient failure ──

  const revoked = () => request.mock.calls.some(([payload]) => payload.method === 'disconnect') || vendor.logout.mock.calls.length > 0;

  it('restore that outlasts its bound releases ownership without revoking Loop', async () => {
    vi.useFakeTimers();
    const working = request.getMockImplementation()!;
    request.mockImplementation(async (payload: { method: string }) => payload.method === 'status' ? new Promise(() => {}) : working(payload));
    const restoring = new Adapter().restore(context(), saved());
    // Loop's own status check may take 5s; the bound is ~15s.
    await vi.advanceTimersByTimeAsync(6000);
    let settled = false; void restoring.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0); expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await restoring).toBeNull();
    expect(revoked()).toBe(false);
    request.mockImplementation(working);
    expect(await new Adapter().restore(context(), saved())).toMatchObject({ partyId: account.partyId });
  });
  it('restore with a transient status error keeps the Loop authorization', async () => {
    request.mockRejectedValueOnce(Object.assign(new Error('Ledger request failed or timed out'), { code: -32002 }));
    expect(await new Adapter().restore(context(), saved())).toBeNull();
    expect(revoked()).toBe(false);
  });
  // Changed: this restore returned null, and the client then deleted the saved
  // session and reported it expired over a health-check blip.
  it('restore keeps the session while Loop reports its ledger network unreachable', async () => {
    connection.isNetworkConnected = false;
    expect(await new Adapter().restore(context(), saved())).toMatchObject({ partyId: account.partyId });
    expect(revoked()).toBe(false);
  });
  it('restore revokes only on a definite party mismatch', async () => {
    account.partyId = 'bob::namespace'; legacy.party_id = 'bob::namespace';
    expect(await new Adapter().restore(context(), saved())).toBeNull();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'disconnect' }));
  });
  it('a connect approved while the ledger check is failing completes without revoking', async () => {
    connection.isNetworkConnected = false;
    await expect(new Adapter().connect(context())).resolves.toMatchObject({ partyId: account.partyId });
    expect(revoked()).toBe(false);
  });
  it('a connect approved on the wrong network is revoked', async () => {
    account.networkId = 'canton:mainnet';
    await expect(new Adapter().connect(context())).rejects.toThrow(/network/);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'disconnect' }));
  });

  // ── One Loop per page, any number of clients ──

  it('restores in a recreated client built with fresh adapter instances (no dispose)', async () => {
    const first = new Adapter(); await first.connect(context());
    const second = new Adapter();
    expect(await second.restore(context(), saved())).toMatchObject({ partyId: account.partyId });
    expect(revoked()).toBe(false);
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });
  it('initializes Loop once even when the adapter module is loaded twice', async () => {
    await new Adapter().connect(context());
    vi.resetModules();
    const Twin = (await import('./loop-adapter')).LoopAdapter;
    expect(Twin).not.toBe(Adapter);
    expect(await new Twin().restore(context(), saved())).toMatchObject({ partyId: account.partyId });
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });
  it('a click during the startup restore retires the restore instead of failing', async () => {
    let finishStatus!: (value: unknown) => void;
    const working = request.getMockImplementation()!;
    request.mockImplementationOnce(() => new Promise(resolve => { finishStatus = resolve; }));
    const adapter = new Adapter();
    const restoring = adapter.restore(context(), saved());
    await vi.waitFor(() => expect(finishStatus).toBeTypeOf('function'));
    request.mockImplementation(working);
    await expect(adapter.connect(context())).resolves.toMatchObject({ partyId: account.partyId });
    expect(await restoring).toBeNull();
    finishStatus({ connection, network: { networkId: account.networkId } });
    await expect(adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).resolves.toEqual({ response: '{"offset":77}' });
    expect(revoked()).toBe(false);
  });

  // ── Stale saved authorization: one retry, only before the user saw anything ──

  const storeAuthorization = (ticketId = 'stale-ticket') => localStorage.setItem('loop_connect', JSON.stringify({
    sessionId: 'session', ticketId, ticketAuthToken: 'token', authToken: 'token', partyId: account.partyId, publicKey: 'public-key',
  }));
  const connectCalls = () => request.mock.calls.filter(([payload]) => payload.method === 'connect').length;
  const staleRejection = () => Object.assign(new Error('Session is not authorized'), { code: 4100 });

  it('retries once with a fresh connect when Loop rejects the saved authorization', async () => {
    storeAuthorization();
    vendor.logout.mockImplementation(() => localStorage.removeItem('loop_connect'));
    request.mockRejectedValueOnce(staleRejection());
    await expect(new Adapter().connect(context())).resolves.toMatchObject({ partyId: account.partyId });
    expect(connectCalls()).toBe(2); expect(vendor.logout).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['without a saved authorization', () => {}, staleRejection],
    ['after a new connect ticket was issued', () => { storeAuthorization(); }, () => { storeAuthorization('fresh-ticket'); return staleRejection(); }],
    ['after a user rejection', () => { storeAuthorization(); }, () => Object.assign(new Error('Connection rejected by user'), { code: 4001 })],
    ['after an approval timeout', () => { storeAuthorization(); }, () => Object.assign(new Error('Connection approval timed out'), { code: -32002 })],
  ])('does not retry %s', async (_name, arrange, failure) => {
    arrange();
    request.mockImplementationOnce(async () => { throw failure(); });
    await expect(new Adapter().connect(context())).rejects.toThrow();
    expect(connectCalls()).toBe(1);
  });

  // ── Session ended in Loop after connect ──

  it('reports sessionExpired when Loop drops the account after connect', async () => {
    const adapter = new Adapter(); const expired = vi.fn(); adapter.on('sessionExpired', expired);
    await adapter.connect(context());
    emit('accountsChanged', [account]);
    emit('statusChanged', { connection: { isConnected: true, isNetworkConnected: false } });
    expect(expired).not.toHaveBeenCalled();
    emit('accountsChanged', []);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(expired).toHaveBeenCalledWith(expect.objectContaining({ partyId: account.partyId }));
    emit('statusChanged', { connection: { isConnected: false, isNetworkConnected: false } });
    expect(expired).toHaveBeenCalledTimes(1);
    await expect(adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).rejects.toThrow(/Not connected/);
  });
  it.each([
    ['account change', 'accountsChanged', () => [{ ...account, partyId: 'bob::namespace' }]],
    ['session end status', 'statusChanged', () => ({ connection: { isConnected: false, isNetworkConnected: true } })],
  ])('reports sessionExpired on %s', async (_name, event, payload) => {
    const adapter = new Adapter(); const expired = vi.fn(); adapter.on('sessionExpired', expired);
    await adapter.connect(context());
    emit(event, payload());
    expect(expired).toHaveBeenCalledTimes(1);
  });
  it('does not report sessionExpired for an explicit disconnect', async () => {
    request.mockImplementation(async ({ method }: { method: string }) => {
      if (method === 'connect') { vendor.init.mock.calls[0][0].onAccept(legacy); return connection; }
      if (method === 'status') return { connection, network: { networkId: account.networkId } };
      if (method === 'getPrimaryAccount') return account;
      if (method === 'disconnect') { emit('accountsChanged', []); emit('statusChanged', { connection: { isConnected: false } }); return null; }
      throw new Error(`Unexpected request ${method}`);
    });
    const adapter = new Adapter(); const expired = vi.fn(); adapter.on('sessionExpired', expired);
    await adapter.connect(context()); await adapter.disconnect(context(), saved());
    expect(expired).not.toHaveBeenCalled();
  });

  // ── Ledger API ──

  it('moves a query string in the resource into query, explicit keys winning', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    await adapter.ledgerApi(context(), saved(), {
      requestMethod: 'POST', resource: '/v2/commands/completions?limit=1&parties=a&parties=b', body: {}, query: { limit: 100 },
    });
    expect(request).toHaveBeenLastCalledWith({ method: 'ledgerApi', params: {
      requestMethod: 'post', resource: '/v2/commands/completions', body: {}, query: { limit: 100, parties: ['a', 'b'] },
    } });
  });
  it('returns the ledger body once, unwrapping a string response envelope like other adapters', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    request.mockResolvedValueOnce({ response: '{"offset":12}' });
    expect(await adapter.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' })).toEqual({ response: '{"offset":12}' });
  });
  it.each([['canton:testnet', 'testnet'], ['canton:local', 'local']])('connects on %s and keeps the configured id', async (network, loopName) => {
    account.networkId = `canton:${loopName}`;
    const result = await new Adapter().connect(context(network));
    expect(vendor.init).toHaveBeenCalledWith(expect.objectContaining({ network: loopName }));
    expect(result.session.network).toBe(network);
    expect(await new Adapter().restore(context(network), { ...saved(), network })).toMatchObject({ network });
  });
  // ── Submission through native prepareExecuteAndWait ──

  const command = { CreateCommand: { templateId: '#pkg:Module:Template', createArguments: {} } };
  const executed = (commandId: string) => ({ tx: { status: 'executed', commandId, payload: { updateId: UPDATE_ID, completionOffset: 42 } } });
  const submitCalls = () => request.mock.calls.filter(([payload]) => payload.method === 'prepareExecuteAndWait');

  it('submits once through prepareExecuteAndWait with only Loop-accepted fields and returns the ledger update id', async () => {
    const { Cip103Provider } = await vi.importActual<typeof import('@fivenorth/loop-sdk')>('@fivenorth/loop-sdk');
    const wait = vi.fn(async (input: { commandId: string }) => executed(input.commandId));
    vendor.getCip103Provider.mockReturnValue(new Cip103Provider({
      connect: async () => { vendor.init.mock.calls[0][0].onAccept(legacy); return connection; },
      status: async () => ({ provider: { id: 'loop', providerType: 'remote' }, connection, network: { networkId: account.networkId } }),
      getPrimaryAccount: async () => ({ ...account, primary: true, status: 'allocated', hint: 'alice', namespace: 'namespace', signingProviderId: 'loop' }),
      prepareExecuteAndWait: wait,
    }));
    const adapter = new Adapter(); const ctx = context(); await adapter.connect(ctx);
    const events = vi.fn(); adapter.on('txStatus', events);
    const receipt = await adapter.submitTransaction(ctx, saved(), { signedTx: {
      commands: [command], commandId: 'cmd-1', actAs: [account.partyId], workflowId: 'ignored', userId: 'ignored',
    } });
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith({ commands: [command], commandId: 'cmd-1', actAs: [account.partyId] });
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.any(String), { dropped: ['workflowId', 'userId'] });
    expect(receipt).toMatchObject({ commandId: 'cmd-1', updateId: UPDATE_ID, completionOffset: 42, transactionHash: UPDATE_ID });
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'committed', commandId: 'cmd-1', updateId: UPDATE_ID, txId: UPDATE_ID, completionOffset: 42 }));
  });
  it('emits each transaction status once across the native stream, the legacy hook and the receipt', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockImplementationOnce(async ({ params }: { params: { commandId: string } }) => {
      emit('txChanged', { status: 'pending', commandId: params.commandId });
      emit('txChanged', { status: 'signed', commandId: params.commandId, payload: {} });
      vendor.init.mock.calls[0][0].onTransactionUpdate({ command_id: params.commandId, update_id: UPDATE_ID });
      emit('txChanged', { status: 'executed', commandId: params.commandId, payload: { updateId: UPDATE_ID, completionOffset: 42 } });
      return executed(params.commandId);
    });
    await adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'cmd-2' } });
    expect(events.mock.calls.map(([event]) => event.status)).toEqual(['pending', 'submitted', 'committed']);
  });
  it('generates a command id when the caller did not supply one', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    request.mockImplementationOnce(async ({ params }: { params: { commandId: string } }) => executed(params.commandId));
    const receipt = await adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command] } });
    expect(receipt.commandId).toMatch(/\S/);
    expect(submitCalls()[0][0].params.commandId).toBe(receipt.commandId);
  });
  it.each([
    ['a rejection before signing', 4001, 'Request was rejected by the wallet.', { code: 'USER_REJECTED', details: { transactionStatus: 'rejected', commandId: 'cmd-3' } }],
    ['a ledger rejection', -32003, 'Transaction rejected by the ledger', { code: 'TRANSPORT_ERROR', details: { transactionStatus: 'failed', commandId: 'cmd-3' } }],
    ['a busy provider before sending', -32002, 'Another transaction is awaiting completion', { code: 'TRANSPORT_ERROR', details: { stage: 'prepare', submitted: false, transactionStatus: 'failed' } }],
    ['invalid parameters', -32602, 'Invalid parameters for prepareExecuteAndWait', { code: 'TRANSPORT_ERROR', details: { stage: 'prepare', submitted: false } }],
    ['a lost session before sending', 4100, 'No authorized account', { code: 'SESSION_EXPIRED', details: { stage: 'prepare', submitted: false } }],
    ['an unknown outcome after signing', -32002, 'Transaction outcome is unknown after signing', { code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-3' } }],
    ['a session change after sending', 4100, 'Session changed during transaction', { code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-3' } }],
    ['an uncoded internal failure', -32603, 'Internal provider error', { code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-3' } }],
    // Loop raises this only before the WebSocket send (dist/index.js:2308, :2351).
    ['a dead connection before sending', -32603, 'Not connected.', { code: 'TRANSPORT_ERROR', details: { stage: 'prepare', submitted: false } }],
  ])('maps %s without resubmitting', async (_name, code, message, expected) => {
    const adapter = new Adapter(); await adapter.connect(context());
    request.mockRejectedValueOnce(Object.assign(new Error(message), { code }));
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'cmd-3' } })).rejects.toMatchObject(expected);
    expect(submitCalls()).toHaveLength(1);
  });
  it('reports failure events only for definite failures', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockRejectedValueOnce(Object.assign(new Error('Transaction outcome is unknown'), { code: -32002 }));
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'unknown' } })).rejects.toThrow();
    expect(events).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(Object.assign(new Error('Transaction rejected by the ledger'), { code: -32003 }));
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'rejected' } })).rejects.toThrow();
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', commandId: 'rejected' }));
  });
  it.each([
    ['no update id', { tx: { status: 'executed', commandId: 'cmd-4', payload: {} } }],
    ['a null acknowledgement', null],
    ['a different command', { tx: { status: 'executed', commandId: 'other', payload: { updateId: UPDATE_ID, completionOffset: 1 } } }],
  ])('treats an executed result with %s as an unknown outcome', async (_name, result) => {
    const adapter = new Adapter(); await adapter.connect(context());
    request.mockResolvedValueOnce(result);
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'cmd-4' } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-4' } });
  });
  it('reports a malformed payload as a preparation failure without calling Loop', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commandId: 'cmd-5' } }))
      .rejects.toMatchObject({ details: { stage: 'prepare', submitted: false, transactionStatus: 'failed' } });
    expect(submitCalls()).toHaveLength(0);
  });
  // ── Round 2: command ids that were (or were not) sent ──

  it('reports a command id Loop already received as an unknown outcome, never as failed', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockRejectedValueOnce(Object.assign(new Error('Command ID was already used in this provider session'), { code: -32602 }));
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'used' } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'used' } });
    expect(events).not.toHaveBeenCalled();
  });
  it.each([
    ['a busy provider', -32002, 'Another transaction is awaiting completion'],
    ['invalid parameters', -32602, 'Invalid parameters for prepareExecuteAndWait'],
  ])('reports %s without naming or poisoning the unsent command id', async (_name, code, message) => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockRejectedValueOnce(Object.assign(new Error(message), { code }));
    const error = await adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'app-id' } }).catch(e => e);
    expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false } });
    expect(error.details).not.toHaveProperty('commandId');
    expect(events).not.toHaveBeenCalled();
    // The id stays usable: a later real failure of that command is still reported.
    emit('txChanged', { status: 'failed', commandId: 'app-id' });
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', commandId: 'app-id' }));
  });
  it('refuses a second submission of a command that is still in flight, without calling Loop', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    let finish!: () => void;
    request.mockImplementationOnce(({ params }: { params: { commandId: string } }) =>
      new Promise(resolve => { finish = () => resolve(executed(params.commandId)); }));
    const first = adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'twice' } });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'twice' } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'twice' } });
    expect(submitCalls()).toHaveLength(1);
    finish();
    await expect(first).resolves.toMatchObject({ commandId: 'twice', updateId: UPDATE_ID });
    expect(events.mock.calls.map(([event]) => event.status)).toEqual(['committed']);
  });

  // ── Round 2: a silent reconnect from a saved authorization is never revoked ──

  it.each(['abort', 'dispose', 'timeout', 'transient error'])('keeps a saved authorization when a silent reconnect ends by %s', async ending => {
    storeAuthorization();
    if (ending === 'transient error') request.mockRejectedValueOnce(Object.assign(new Error('Internal provider error'), { code: -32603 }));
    else request.mockImplementationOnce(() => new Promise(() => {}));
    const abort = new AbortController(); const adapter = new Adapter();
    const connecting = adapter.connect(context(), { signal: abort.signal, timeoutMs: ending === 'timeout' ? 20 : undefined });
    const rejected = expect(connecting).rejects.toThrow();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'connect' }));
    if (ending === 'abort') abort.abort();
    if (ending === 'dispose') adapter.dispose();
    await rejected;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(revoked()).toBe(false);
    expect(localStorage.getItem('loop_connect')).not.toBeNull();
  });
  it('still cancels the approval UI when the saved ticket was replaced by a new QR', async () => {
    storeAuthorization();
    request.mockImplementationOnce(async () => { storeAuthorization('fresh-ticket'); return new Promise(() => {}); });
    const abort = new AbortController();
    const connecting = new Adapter().connect(context(), { signal: abort.signal });
    const rejected = expect(connecting).rejects.toThrow(/cancel/i);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'connect' }));
    abort.abort(); await rejected;
    expect(vendor.logout).toHaveBeenCalled();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ method: 'disconnect' }));
  });

  // ── Round 2: a hung ticket revocation cannot block later connects ──

  it('bounds a hung ticket revocation and clears Loop locally', async () => {
    vi.useFakeTimers();
    const adapter = new Adapter(); const ctx = context(); await adapter.connect(ctx);
    const working = request.getMockImplementation()!;
    request.mockImplementation(async (payload: { method: string }) => payload.method === 'disconnect' ? new Promise(() => {}) : working(payload));
    const disconnecting = adapter.disconnect(ctx, saved());
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(disconnecting).resolves.toBeUndefined();
    expect(vendor.logout).toHaveBeenCalled();
    expect(ctx.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/revoke/), expect.objectContaining({ error: expect.stringMatching(/timed out/) }));
    await expect(new Adapter().connect(context())).resolves.toMatchObject({ partyId: account.partyId });
  });
  it('lets the caller abort a connect that is waiting for a revocation', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const working = request.getMockImplementation()!;
    request.mockImplementation(async (payload: { method: string }) => payload.method === 'disconnect' ? new Promise(() => {}) : working(payload));
    void adapter.disconnect(context(), saved());
    const abort = new AbortController();
    const connecting = new Adapter().connect(context(), { signal: abort.signal });
    await new Promise(resolve => setTimeout(resolve, 0));
    abort.abort();
    await expect(connecting).rejects.toThrow(/cancel/i);
    expect(request.mock.calls.filter(([payload]) => payload.method === 'connect')).toHaveLength(1);
  });
  // ── Round 3: only a Canton update id proves a commit ──

  it.each([
    ['a UUID', '5c8b6fab-44aa-4ad2-b473-32d0b3fced42'],
    ['a submission id', 'sub-42'],
    ['a short hex value', '1220ab'],
  ])('treats an executed result whose update id is %s as an unknown outcome', async (_name, updateId) => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockImplementationOnce(async ({ params }: { params: { commandId: string } }) => {
      emit('txChanged', { status: 'executed', commandId: params.commandId, payload: { updateId, completionOffset: 7 } });
      vendor.init.mock.calls[0][0].onTransactionUpdate({ command_id: params.commandId, update_id: updateId });
      return { tx: { status: 'executed', commandId: params.commandId, payload: { updateId, completionOffset: 7 } } };
    });
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'cmd-uuid' } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-uuid' } });
    expect(submitCalls()).toHaveLength(1);
    expect(events.mock.calls.map(([event]) => event.status)).not.toContain('committed');
    expect(events.mock.calls.some(([event]) => event.txId === updateId || event.updateId === updateId)).toBe(false);
  });
  it('legacy submit refuses a non-Canton update id as an unknown outcome', async () => {
    const adapter = new Adapter();
    const submitTransaction = vi.fn().mockResolvedValue({ command_id: 'cmd-legacy', submission_id: 'sub', update_id: '5c8b6fab-44aa-4ad2-b473-32d0b3fced42' });
    (adapter as unknown as { currentProvider: unknown }).currentProvider = { submitTransaction };
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command] } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-legacy' } });
    expect(submitTransaction).toHaveBeenCalledTimes(1);
    submitTransaction.mockResolvedValueOnce({ command_id: 'cmd-ok', update_id: UPDATE_ID });
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command] } }))
      .resolves.toMatchObject({ commandId: 'cmd-ok', updateId: UPDATE_ID });
  });
  it('legacy transfer without a Canton update id is an unknown outcome, not a failure', async () => {
    const adapter = new Adapter();
    const submitCip103Transaction = vi.fn().mockResolvedValue({ command_id: 'cmd-transfer', update_id: 'not-an-update', status: 'succeeded' });
    (adapter as unknown as { currentProvider: unknown }).currentProvider = {
      connection: { prepareTransfer: vi.fn().mockResolvedValue({ commands: [{}], disclosedContracts: [] }) },
      getAuthToken: () => 'token', submitCip103Transaction,
    };
    await expect(adapter.requestTransfer(context(), saved(), {
      receiver: 'bob::namespace', amount: '1', instrumentId: { id: 'Amulet', admin: 'dso::namespace' },
    } as never)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-transfer' } });
  });
  // ── Round 4: a refusal before signing is reported as rejected, once ──

  it('reports a refusal before signing as rejected, never failed, even though Loop emits failed', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockImplementationOnce(async ({ params }: { params: { commandId: string } }) => {
      // Loop 0.18 notifies `failed` for an unsigned 4001 before rejecting the call.
      emit('txChanged', { status: 'pending', commandId: params.commandId });
      emit('txChanged', { status: 'failed', commandId: params.commandId });
      throw Object.assign(new Error('Request was rejected by the wallet.'), { code: 4001 });
    });
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'refused' } }))
      .rejects.toMatchObject({ code: 'USER_REJECTED', details: { submitted: false, transactionStatus: 'rejected' } });
    expect(events.mock.calls.map(([event]) => event.status)).toEqual(['pending', 'rejected']);
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'rejected', commandId: 'refused' }));
  });
  it('still reports a ledger rejection of an in-flight command as failed, once', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    request.mockImplementationOnce(async ({ params }: { params: { commandId: string } }) => {
      emit('txChanged', { status: 'failed', commandId: params.commandId });
      throw Object.assign(new Error('Transaction rejected by the ledger'), { code: -32003 });
    });
    await expect(adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId: 'ledger-no' } }))
      .rejects.toMatchObject({ details: { transactionStatus: 'failed' } });
    expect(events.mock.calls.map(([event]) => event.status)).toEqual(['failed']);
  });
  it('passes through failed events for commands this page did not submit', async () => {
    const adapter = new Adapter(); await adapter.connect(context());
    const events = vi.fn(); adapter.on('txStatus', events);
    emit('txChanged', { status: 'failed', commandId: 'elsewhere' });
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', commandId: 'elsewhere' }));
  });
});
