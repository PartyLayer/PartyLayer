/**
 * GenericDiscoveryAdapter — hermetic bridge tests.
 *
 * A fake OfficialProviderAdapter backed by an EVENTLESS CIP0103Provider (the
 * on/emit/removeListener surface exists but never fires — the popup/remote
 * wallet shape, e.g. Walley). Verifies the bridge delegates correctly, claims
 * `events` only when declared, derives the walletId from the provider id, and obtains the
 * official provider LAZILY (not at construction → SSR-safe).
 */
import { describe, it, expect, vi } from 'vitest';
import type {
  AdapterContext,
  CIP0103Provider,
  OfficialProviderAdapter,
  Session,
} from '@partylayer/core';
import { toWalletId } from '@partylayer/core';
import { GenericDiscoveryAdapter } from './discovery-adapter';
// Canton update ids are SHA-256 multihashes (1220 + 64 hex); receipts accept only those.
const UPDATE_1 = '1220' + '1a'.repeat(32);
const ONESWAP_UPDATE = '1220' + '2b'.repeat(32);

/** Eventless CIP-0103 provider: methods present, emit never used. */
function makeEventlessProvider(handlers: Record<string, unknown>): CIP0103Provider {
  const provider: CIP0103Provider = {
    request: vi.fn(async (args: { method: string }) => handlers[args.method]) as CIP0103Provider['request'],
    on: () => provider,
    emit: () => false,
    removeListener: () => provider,
  };
  return provider;
}

function makeOfficial(
  over: Partial<OfficialProviderAdapter> = {},
  providerHandlers: Record<string, unknown> = {},
): { official: OfficialProviderAdapter; providerFactory: ReturnType<typeof vi.fn> } {
  const provider = makeEventlessProvider({
    connect: { isConnected: true, isNetworkConnected: true },
    getPrimaryAccount: { partyId: 'party::demo-1', networkId: 'canton:da-devnet' },
    status: { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } },
    disconnect: null,
    signMessage: { signature: 'sig' },
    // Was: `prepareExecute: { transactionHash: '0xabc' }` — a mock more generous
    // than the standard, which types prepareExecute as returning Null. The
    // adapter now prefers the awaited verb, so the fixture models what a real
    // wallet returns from it: the executed txChanged event.
    prepareExecuteAndWait: {
      tx: { commandId: 'cmd-1', payload: { updateId: UPDATE_1, completionOffset: 7 } },
    },
    ...providerHandlers,
  });
  const providerFactory = vi.fn(() => provider);
  const official: OfficialProviderAdapter = {
    providerId: 'walley',
    name: 'Walley',
    type: 'browser',
    detect: vi.fn(async () => true),
    provider: providerFactory as unknown as OfficialProviderAdapter['provider'],
    ...over,
  };
  return { official, providerFactory };
}

const ctx = { network: 'canton:da-devnet' } as unknown as AdapterContext;
const session = {} as Session;

describe('GenericDiscoveryAdapter', () => {
  it.each([false, { isConnected: false }])('rejects an explicit failed handshake even when a cached account exists: %j', async result => {
    const { official, providerFactory } = makeOfficial({}, { connect: result });
    const adapter = new GenericDiscoveryAdapter({ official });
    await expect(adapter.connect(ctx)).rejects.toThrow(/did not establish a connection/);
    const provider = providerFactory.mock.results[0].value;
    expect(vi.mocked(provider.request).mock.calls.map(call => call[0].method)).toEqual(['connect']);
  });
  it.each([undefined, { partyId: '' }, { partyId: ' ' }])('does not publish a missing/empty primary party: %j', async account => {
    const { official } = makeOfficial({}, { getPrimaryAccount: account });
    await expect(new GenericDiscoveryAdapter({ official }).connect(ctx)).rejects.toThrow(/primary party/);
  });
  it('derives walletId from the provider id by default', () => {
    const { official } = makeOfficial();
    const a = new GenericDiscoveryAdapter({ official });
    expect(a.walletId).toBe(toWalletId('walley'));
    expect(a.name).toBe('Walley');
  });

  it('honors explicit walletId / name / icon overrides', () => {
    const { official } = makeOfficial();
    const a = new GenericDiscoveryAdapter({
      official,
      walletId: toWalletId('walley-custom'),
      name: 'Custom',
      icon: 'data:image/png;base64,xx',
    });
    expect(a.walletId).toBe(toWalletId('walley-custom'));
    expect(a.name).toBe('Custom');
    expect(a.icon).toBe('data:image/png;base64,xx');
  });

  it('does not report the events capability unless the registry declares it', () => {
    const { official } = makeOfficial();
    const caps = new GenericDiscoveryAdapter({ official }).getCapabilities();
    expect(caps).not.toContain('events');
    expect(caps).toEqual(['connect', 'disconnect', 'signMessage', 'submitTransaction']);
    expect(new GenericDiscoveryAdapter({ official, capabilities: { events: true } }).getCapabilities()).toContain('events');
  });

  it('reports restore only when it is implemented for this wallet', () => {
    const { official } = makeOfficial({ restore: async () => null });
    expect(new GenericDiscoveryAdapter({ official }).getCapabilities()).toEqual(
      ['connect', 'disconnect', 'restore', 'signMessage', 'submitTransaction'],
    );
    expect(new GenericDiscoveryAdapter({ official, capabilities: { restore: false } }).getCapabilities()).not.toContain('restore');
    const factory = { providerId: 'walley', create: () => makeOfficial().official };
    expect(new GenericDiscoveryAdapter({ factory }).getCapabilities()).toContain('restore');
  });

  it('offers requestTransfer and the transfer capability only when the official adapter has the hook', () => {
    const without = new GenericDiscoveryAdapter({ official: makeOfficial().official });
    expect(without.requestTransfer).toBeUndefined();
    expect(without.getCapabilities()).not.toContain('transfer');
    const hook = vi.fn(async () => ({ updateId: UPDATE_1 }));
    const withHook = new GenericDiscoveryAdapter({ official: makeOfficial({ requestTransfer: hook }).official });
    expect(withHook.requestTransfer).toBeTypeOf('function');
    expect(withHook.getCapabilities()).toContain('transfer');
    const declinedByRegistry = new GenericDiscoveryAdapter({
      official: makeOfficial({ requestTransfer: hook }).official, capabilities: { transfer: false },
    });
    expect(declinedByRegistry.requestTransfer).toBeUndefined();
    expect(declinedByRegistry.getCapabilities()).not.toContain('transfer');
  });

  it('keeps the command id a wallet names on a typed transfer it rejects or loses', async () => {
    const rejected = vi.fn(async () => { throw Object.assign(new Error('Transaction rejected'), { code: -32003, data: { commandId: 'built-cmd' } }); });
    const adapter = new GenericDiscoveryAdapter({ official: makeOfficial({ requestTransfer: rejected }).official });
    const intent = { receiver: 'party::bob', amount: '1', instrumentId: { admin: 'party::admin', id: 'Amulet' } } as never;
    await expect(adapter.requestTransfer!(ctx, { partyId: 'party::alice', network: 'devnet' } as never, intent))
      .rejects.toMatchObject({ details: { transactionStatus: 'failed', commandId: 'built-cmd' } });
    const lost = vi.fn(async () => { throw Object.assign(new Error('timeout'), { code: -32000, data: { commandId: 'built-cmd' } }); });
    const lostAdapter = new GenericDiscoveryAdapter({ official: makeOfficial({ requestTransfer: lost }).official });
    await expect(lostAdapter.requestTransfer!(ctx, { partyId: 'party::alice', network: 'devnet' } as never, intent))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'built-cmd' } });
  });

  it('copies the wallet-reported payout preapproval at connect, only when present', async () => {
    const reported = makeOfficial({}, { getPrimaryAccount: {
      partyId: 'party::demo-1', networkId: 'canton:da-devnet', hasPreapproval: true, utilityPreapprovalAdmins: ['party::admin'],
    } });
    const result = await new GenericDiscoveryAdapter({ official: reported.official }).connect(ctx);
    expect(result.session).toMatchObject({ hasPreapproval: true, utilityPreapprovalAdmins: ['party::admin'] });
    const silent = await new GenericDiscoveryAdapter({ official: makeOfficial().official }).connect(ctx);
    expect(silent.session).not.toHaveProperty('hasPreapproval');
    expect(silent.session).not.toHaveProperty('utilityPreapprovalAdmins');
  });

  it('reports only implemented declared capabilities and normalizes ledgerApi requests', async () => {
    const { official, providerFactory } = makeOfficial({}, { ledgerApi: { response: '{"ok":true}' } });
    const adapter = new GenericDiscoveryAdapter({ official, capabilities: {
      signMessage: false, submitTransaction: false, ledgerApi: true, events: true,
    } });
    expect(adapter.getCapabilities()).toEqual(['connect', 'disconnect', 'ledgerApi', 'events']);
    expect(await adapter.ledgerApi!(ctx, session, {
      requestMethod: 'GET', resource: '/v2/version', body: '{"test":1}',
      query: { limit: 100, stream_idle_timeout_ms: 500 }, path: { party: 'alice' },
    })).toEqual({ response: '{"ok":true}' });
    expect(providerFactory.mock.results[0].value.request).toHaveBeenCalledWith({
      method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/version', body: { test: 1 },
        query: { limit: 100, stream_idle_timeout_ms: 500 }, path: { party: 'alice' } },
    });
  });

  it('omits absent optional ledger fields for strict provider validators', async () => {
    const { official, providerFactory } = makeOfficial({}, { ledgerApi: { response: '{}' } });
    const adapter = new GenericDiscoveryAdapter({ official, capabilities: { ledgerApi: true } });
    await adapter.ledgerApi!(ctx, session, { requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    expect(providerFactory.mock.results[0].value.request).toHaveBeenCalledWith({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } });
  });

  it('keeps a query string in the resource for a wallet instance, which may ignore query', async () => {
    const { official, providerFactory } = makeOfficial({}, { ledgerApi: { response: '{}' } });
    const adapter = new GenericDiscoveryAdapter({ official, capabilities: { ledgerApi: true } });
    await adapter.ledgerApi!(ctx, session, { requestMethod: 'GET', resource: '/v2/updates?limit=1' });
    expect(providerFactory.mock.results[0].value.request).toHaveBeenCalledWith({ method: 'ledgerApi', params: {
      requestMethod: 'get', resource: '/v2/updates?limit=1',
    } });
  });

  it('moves a query string in the resource into query for the factory form, explicit keys winning', async () => {
    const { official, providerFactory } = makeOfficial({}, { ledgerApi: { response: '{}' } });
    const factory = { providerId: 'walley', name: 'Walley', create: () => official };
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: 'https://dev.walley.cc' }, capabilities: { ledgerApi: true } } as never);
    await adapter.connect({ network: 'devnet', logger: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() } } as unknown as AdapterContext);
    await adapter.ledgerApi!(ctx, session, {
      requestMethod: 'POST', resource: '/v2/commands/completions?limit=1&parties=a&parties=b#ignored', body: {}, query: { limit: 100 },
    });
    expect(providerFactory.mock.results.at(-1)!.value.request).toHaveBeenCalledWith({ method: 'ledgerApi', params: {
      requestMethod: 'post', resource: '/v2/commands/completions', body: {}, query: { limit: 100, parties: ['a', 'b'] },
    } });
  });

  it('does NOT call official.provider() at construction (SSR-safe / lazy)', () => {
    const { official, providerFactory } = makeOfficial();
    new GenericDiscoveryAdapter({ official });
    expect(providerFactory).not.toHaveBeenCalled();
  });

  // REPLACED. These two asserted that detectInstalled delegates to
  // `official.detect()` — and that delegation is now deliberately gone. All
  // three vendor implementations are constants (walley: window.open exists;
  // cauri: Promise.resolve(true); oneswap: typeof window !== 'undefined'), so
  // awaiting them bought no information while adding an async hop to the
  // picker's render path. A `discovery-adapter` transport IS the answer: there
  // is no local install. See GenericDiscoveryAdapter.detectInstalled.
  it('detectInstalled reports no-local-install without consulting the vendor', async () => {
    const detect = vi.fn(async () => true);
    const { official } = makeOfficial({ detect });
    const a = new GenericDiscoveryAdapter({ official });

    const result = await a.detectInstalled();
    expect(result.availability).toEqual({ kind: 'no-local-install' });
    expect(result.installed).toBe(false);
    // The point of the change: the vendor is never asked.
    expect(detect).not.toHaveBeenCalled();
  });

  it('a vendor detect() that throws cannot affect detection, because it is not called', async () => {
    const detect = vi.fn(async () => {
      throw new Error('boom');
    });
    const { official } = makeOfficial({ detect });
    const a = new GenericDiscoveryAdapter({ official });

    const result = await a.detectInstalled();
    expect(result.availability).toEqual({ kind: 'no-local-install' });
    expect(detect).not.toHaveBeenCalled();
  });

  it('connect delegates connect → getPrimaryAccount → status and builds the session', async () => {
    const { official, providerFactory } = makeOfficial();
    const a = new GenericDiscoveryAdapter({ official });
    const result = await a.connect(ctx);

    // provider() resolved lazily on first connect
    expect(providerFactory).toHaveBeenCalledTimes(1);
    const provider = providerFactory.mock.results[0].value as CIP0103Provider;
    const calls = (provider.request as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].method);
    expect(calls).toEqual(['connect', 'getPrimaryAccount', 'status']);

    expect(result.partyId).toBe('party::demo-1');
    expect(result.session.walletId).toBe(toWalletId('walley'));
    expect(result.session.network).toBe('canton:da-devnet');
    expect(result.capabilities).not.toContain('events');
  });

  it('connect falls back to ctx.network when status omits the network', async () => {
    const { official } = makeOfficial({}, {
      status: { connection: { isConnected: true } }, // no network
      getPrimaryAccount: { partyId: 'party::x' }, // no networkId
    });
    const a = new GenericDiscoveryAdapter({ official });
    const result = await a.connect({ network: 'canton:fallback' } as unknown as AdapterContext);
    expect(result.session.network).toBe('canton:fallback');
  });

  it('connect IGNORES an UNRECOGNIZED reported network and uses the recognized ctx.network (the Walley canton:unknown case)', async () => {
    // Walley reports networkId "canton:unknown" on every host (devnet, testnet, mainnet) via BOTH getPrimaryAccount
    // and status (observed live). An unrecognized report must NOT override the
    // dApp's recognized ctx.network — else session.network is uninterpretable and
    // the mismatch gate can't protect it.
    const { official } = makeOfficial({}, {
      getPrimaryAccount: { partyId: 'party::walley', networkId: 'canton:unknown' },
      status: { connection: { isConnected: true }, network: { networkId: 'canton:unknown' } },
    });
    const a = new GenericDiscoveryAdapter({ official });
    const result = await a.connect({ network: 'devnet' } as unknown as AdapterContext);
    expect(result.session.network).toBe('devnet'); // recognized ctx wins, NOT canton:unknown
  });

  it('treats the registry host as the network for a wallet that reports none (Walley reports canton:unknown on every host)', async () => {
    // Walley's own app answers connect with networkId "canton:unknown" on
    // dev.walley.cc, staging.walley.cc and walley.cc alike. The factory form opens
    // the host registered for ctx.network, so the host fixes the network: no
    // "unverified" warning. A pre-built adapter with a baked host proves nothing.
    const unknown = {
      getPrimaryAccount: { partyId: 'party::walley', networkId: 'canton:unknown' },
      status: { connection: { isConnected: true }, network: { networkId: 'canton:unknown' } },
      getActiveNetwork: { networkId: 'canton:unknown' },
    };
    const warn = vi.fn();
    const logger = { warn, debug: vi.fn(), info: vi.fn(), error: vi.fn() };
    const hosts: string[] = [];
    const factory = {
      providerId: 'walley', name: 'Walley',
      create: (host: string) => { hosts.push(host); return makeOfficial({}, unknown).official; },
    };
    const hosted = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: 'https://dev.walley.cc' } } as never);
    const result = await hosted.connect({ network: 'devnet', logger } as unknown as AdapterContext);
    expect(hosts).toEqual(['https://dev.walley.cc']);
    expect(result.session.network).toBe('devnet');
    expect(warn).not.toHaveBeenCalled();

    const baked = new GenericDiscoveryAdapter({ official: makeOfficial({}, unknown).official });
    await baked.connect({ network: 'devnet', logger } as unknown as AdapterContext);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unverified/), expect.objectContaining({ network: 'devnet' }));
  });

  it('connect keeps an unrecognized wallet network instead of substituting ctx.network', async () => {
    // A remote wallet on a network the SDK cannot map is not on the dApp's network
    // as far as anyone can tell: the client must report the mismatch.
    const { official } = makeOfficial({}, {
      getPrimaryAccount: { partyId: 'party::remote', networkId: 'canton:splice-mainnet' },
      status: { connection: { isConnected: true }, network: { networkId: 'canton:splice-mainnet' } },
    });
    const a = new GenericDiscoveryAdapter({ official });
    const result = await a.connect({ network: 'devnet' } as unknown as AdapterContext);
    expect(result.session.network).toBe('canton:splice-mainnet');
  });

  it('connect asks getActiveNetwork when status and the account name no recognized network', async () => {
    const { official, providerFactory } = makeOfficial({}, {
      getPrimaryAccount: { partyId: 'party::remote' },
      status: { connection: { isConnected: true } },
      getActiveNetwork: { networkId: 'canton:mainnet' },
    });
    const a = new GenericDiscoveryAdapter({ official });
    const result = await a.connect({ network: 'devnet' } as unknown as AdapterContext);
    const provider = providerFactory.mock.results[0].value as CIP0103Provider;
    expect(vi.mocked(provider.request).mock.calls.map(c => c[0].method)).toContain('getActiveNetwork');
    expect(result.session.network).toBe('canton:mainnet');
  });

  it('restore refuses a session whose wallet now reports an unrecognized other network', async () => {
    const { official } = makeOfficial({}, {
      getPrimaryAccount: { partyId: 'party::demo-1', networkId: 'canton:splice-mainnet' },
      status: { connection: { isConnected: true }, network: { networkId: 'canton:splice-mainnet' } },
    });
    const a = new GenericDiscoveryAdapter({ official });
    const persisted = { partyId: 'party::demo-1', network: 'devnet' } as never;
    expect(await a.restore({ network: 'devnet' } as unknown as AdapterContext, persisted)).toBeNull();
  });

  it('signMessage and submitTransaction delegate to the provider', async () => {
    const { official, providerFactory } = makeOfficial();
    const a = new GenericDiscoveryAdapter({ official });
    await a.connect(ctx);
    const provider = providerFactory.mock.results[0].value as CIP0103Provider;
    const reqMock = provider.request as ReturnType<typeof vi.fn>;

    await a.signMessage(ctx, session, { message: 'hello' });
    expect(reqMock).toHaveBeenCalledWith({ method: 'signMessage', params: { message: 'hello' } });

    // Was: asserted the submit reached the provider as `prepareExecute`. It now
    // asserts the awaited verb AND that the receipt carries the real update id,
    // which is the thing the old assertion could not have caught.
    const receipt = await a.submitTransaction(ctx, session, { signedTx: { foo: 1 } });
    expect(reqMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'prepareExecuteAndWait' }),
    );
    expect(receipt.updateId).toBe(UPDATE_1);
    expect(String(receipt.transactionHash)).toBe(UPDATE_1);
    expect(receipt.commandId).toBe('cmd-1');
  });

  // The OneSwap case: a wallet that implements prepareExecute and rejects the
  // awaited verb with 4200. It must keep working exactly as it does today.
  it('falls back to prepareExecute for a wallet without the awaited verb', async () => {
    const unsupported = Object.assign(new Error('Unsupported CIP-0103 method'), { code: 4200 });
    const { official } = makeOfficial();
    const a = new GenericDiscoveryAdapter({ official });
    await a.connect(ctx);
    const req = (official.provider() as CIP0103Provider).request as ReturnType<typeof vi.fn>;
    req.mockImplementation(async (args: { method: string }) => {
      if (args.method === 'prepareExecuteAndWait') throw unsupported;
      if (args.method === 'prepareExecute') {
        return { transactionHash: '0xabc', updateId: ONESWAP_UPDATE };
      }
      return undefined;
    });

    const receipt = await a.submitTransaction(ctx, session, { signedTx: { foo: 1 } });

    expect(req).toHaveBeenCalledWith(expect.objectContaining({ method: 'prepareExecuteAndWait' }));
    expect(req).toHaveBeenCalledWith(expect.objectContaining({ method: 'prepareExecute' }));
    // Preserve identifiers and complete the public receipt contract.
    expect(receipt).toEqual({ transactionHash: '0xabc', updateId: ONESWAP_UPDATE, submittedAt: expect.any(Number) });
  });

  it('asks the wallet for the awaited verb only once', async () => {
    const unsupported = Object.assign(new Error('Unsupported CIP-0103 method'), { code: 4200 });
    const { official } = makeOfficial();
    const a = new GenericDiscoveryAdapter({ official });
    await a.connect(ctx);
    const req = (official.provider() as CIP0103Provider).request as ReturnType<typeof vi.fn>;
    req.mockImplementation(async (args: { method: string }) => {
      if (args.method === 'prepareExecuteAndWait') throw unsupported;
      return { transactionHash: '0xabc' };
    });

    await a.submitTransaction(ctx, session, { signedTx: { foo: 1 } });
    await a.submitTransaction(ctx, session, { signedTx: { foo: 2 } });
    await a.submitTransaction(ctx, session, { signedTx: { foo: 3 } });

    const awaited = req.mock.calls.filter(
      (c: unknown[]) => (c[0] as { method: string }).method === 'prepareExecuteAndWait',
    );
    expect(awaited).toHaveLength(1);
  });
});

describe('GenericDiscoveryAdapter — wallet transaction events', () => {
  function evented() {
    const listeners = new Set<(...args: unknown[]) => void>();
    const provider: CIP0103Provider = {
      request: vi.fn(async () => null) as CIP0103Provider['request'],
      on: ((event: string, listener: (...args: unknown[]) => void) => {
        if (event === 'txChanged') listeners.add(listener);
        return provider;
      }) as CIP0103Provider['on'],
      emit: ((event: string, ...args: unknown[]) => {
        if (event === 'txChanged') for (const listener of listeners) listener(...args);
        return listeners.size > 0;
      }) as CIP0103Provider['emit'],
      removeListener: ((_event: string, listener: (...args: unknown[]) => void) => {
        listeners.delete(listener);
        return provider;
      }) as CIP0103Provider['removeListener'],
    };
    const { official } = makeOfficial({ provider: (() => provider) as unknown as OfficialProviderAdapter['provider'] });
    return { adapter: new GenericDiscoveryAdapter({ official }), provider, listeners };
  }

  it('forwards txChanged as txStatus for events that name a command', () => {
    const { adapter, provider, listeners } = evented();
    const seen: unknown[] = [];
    const off = adapter.on('txStatus', (payload) => seen.push(payload));
    const executed = { status: 'executed', commandId: 'cmd-1', payload: { updateId: UPDATE_1 } };
    provider.emit('txChanged', { status: 'pending', commandId: 'cmd-1' });
    provider.emit('txChanged', executed);
    expect(seen).toEqual([
      { status: 'pending', commandId: 'cmd-1', raw: { status: 'pending', commandId: 'cmd-1' } },
      { status: 'committed', commandId: 'cmd-1', raw: executed },
    ]);
    off();
    expect(listeners.size).toBe(0);
  });

  it('drops session-wide events that name no command, and other adapter events', () => {
    const { adapter, provider } = evented();
    const seen: unknown[] = [];
    adapter.on('txStatus', (payload) => seen.push(payload));
    adapter.on('sessionExpired', (payload) => seen.push(payload));
    provider.emit('txChanged', { status: 'executed', payload: { updateId: UPDATE_1 } });
    provider.emit('txChanged', { status: 'unknown-status', commandId: 'cmd-1' });
    provider.emit('txChanged', null);
    expect(seen).toEqual([]);
  });
});
