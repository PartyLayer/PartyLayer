import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterContext, PersistedSession, Session } from '@partylayer/core';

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

  beforeEach(async () => {
    vi.resetModules(); vi.resetAllMocks();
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
    vendor.getCip103Provider.mockReturnValue({ request, on: vi.fn(), removeListener: vi.fn() });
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
    expect(result.session.network).toBe('devnet');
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
  it.each(['isConnected', 'isNetworkConnected'] as const)('does not accept %s:false', async key => {
    connection[key] = false;
    await expect(new Adapter().connect(context())).rejects.toThrow();
  });
  it.each(['party', 'network', 'disconnected', 'unavailable'])('restore refuses stale %s without opening connect', async mismatch => {
    if (mismatch === 'party') account.partyId = 'bob::namespace';
    if (mismatch === 'network') account.networkId = 'canton:mainnet';
    if (mismatch === 'disconnected') connection.isConnected = false;
    if (mismatch === 'unavailable') connection.isNetworkConnected = false;
    expect(await new Adapter().restore(context(), saved())).toBeNull();
    expect(request).not.toHaveBeenCalledWith({ method: 'connect' });
  });
  it('refuses an expired or differently configured saved session without vendor calls', async () => {
    expect(await new Adapter().restore(context(), { ...saved(), expiresAt: Date.now() - 1 })).toBeNull();
    expect(await new Adapter().restore(context('mainnet'), saved())).toBeNull();
    expect(vendor.init).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it('does not let another adapter take an active connection or disconnect it', async () => {
    const first = new Adapter(); const second = new Adapter(); await first.connect(context()); request.mockClear();
    await expect(second.connect(context())).rejects.toThrow(/another Loop adapter/i);
    await second.disconnect(context(), saved());
    expect(request).not.toHaveBeenCalled();
    await first.ledgerApi(context(), saved(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    expect(request).toHaveBeenCalledTimes(1);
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
  it('bounds timeout even when ticket revocation is slow and blocks another connect until cleanup', async () => {
    vi.useFakeTimers();
    let revoked!: () => void;
    request.mockImplementation(({ method }) => method === 'disconnect' ? new Promise<void>(resolve => { revoked = resolve; }) : new Promise(() => {}));
    const adapter = new Adapter(); const connecting = adapter.connect(context(), { timeoutMs: 25 });
    const rejected = expect(connecting).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(25); await rejected;
    await expect(new Adapter().connect(context())).rejects.toThrow(/disconnect.*progress/i);
    revoked(); await Promise.resolve();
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
    vendor.init.mock.calls[0][0].onTransactionUpdate({ update_id: 'update', command_id: 'command' });
    expect(oldEvents).not.toHaveBeenCalled(); expect(events).toHaveBeenCalledWith(expect.objectContaining({ txId: 'update', status: 'committed' }));
  });
  it('preserves an explicit rejection without automatically reopening connect', async () => {
    request.mockRejectedValueOnce(Object.assign(new Error('User rejected connection'), { code: 4001 }));
    await expect(new Adapter().connect(context())).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(request.mock.calls.filter(([payload]) => payload.method === 'connect')).toHaveLength(1);
  });
  it('clears vendor local authorization on failed revocation without clearing application storage', async () => {
    const adapter = new Adapter(); const ctx = context(); await adapter.connect(ctx);
    request.mockRejectedValueOnce(new Error('Ticket revocation unavailable'));
    await expect(adapter.disconnect(ctx, saved())).rejects.toThrow(/revocation/);
    expect(vendor.logout).toHaveBeenCalledTimes(1); expect(ctx.storage.clear).not.toHaveBeenCalled();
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
    vendor.init.mock.calls[0][0].onTransactionUpdate({ update_id: 'restored-update' });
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
});
