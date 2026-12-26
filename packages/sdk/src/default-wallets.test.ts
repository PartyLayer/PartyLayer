import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { registryEntryToWalletInfo, type WalletRegistryV1 } from '@partylayer/registry-client';
import { createPartyLayer } from './client';
import { GenericDiscoveryAdapter } from './discovery-adapter';
import { walletConnect } from '@partylayer/adapter-walletconnect';
import { resetWalletConnectSetupWarning } from './walletconnect-dev-warning';
import { toWalletId, toPartyId, type WalletAdapter, type SignedMessage } from '@partylayer/core';
// Canton update ids are SHA-256 multihashes (1220 + 64 hex); receipts accept only those.
const UPDATE_1 = '1220' + '1a'.repeat(32);

const mocks = vi.hoisted(() => {
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === 'getPrimaryAccount') return { partyId: 'party::catalog', networkId: 'canton:da-devnet' };
    if (method === 'status') return { network: { networkId: 'canton:da-devnet' } };
    if (method === 'signMessage') return { signature: 'signed' };
    if (method === 'prepareExecuteAndWait') return { tx: { commandId: 'cmd', payload: { updateId: UPDATE_1 } } };
    return {};
  });
  const provider = { request, on() { return provider; }, emit() { return false; }, removeListener() { return provider; } };
  const create = vi.fn((host: string, id: string) => ({
    providerId: id, name: id, detect: async () => true,
    provider: () => provider, restore: async () => provider, host,
  }));
  return { request, create, loopProfile: vi.fn() };
});
vi.mock('#partylayer-hosted-walley', () => ({ walleyHostedAdapterFactory: {
  providerId: 'walley', create: (host: string) => mocks.create(host, 'walley'),
} }));
vi.mock('#partylayer-hosted-cauri', () => ({ cauriHostedAdapterFactory: {
  providerId: 'cauri', create: (host: string) => mocks.create(host, 'cauri'),
} }));
vi.mock('#partylayer-hosted-vala', () => ({ valaHostedAdapterFactory: {
  providerId: 'vala', create: (host: string) => mocks.create(host, 'vala'),
} }));
vi.mock('#partylayer-hosted-loop', () => ({
  createLoopHostedFactory: mocks.loopProfile,
  LOOP_WALLET_HOSTS: {
    devnet: 'https://wallet.devnet.looptech.io',
    testnet: 'https://wallet.testnet.looptech.io',
    mainnet: 'https://wallet.looptech.io',
  },
}));
vi.mock('#partylayer-hosted-wallet-profiles', () => ({
  createOneSwapHostedAdapter: ({ walletUrl }: { walletUrl: string }) => mocks.create(walletUrl, 'oneswap'),
}));

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach(c => c.destroy()); vi.clearAllMocks(); });
beforeEach(() => {
  mocks.loopProfile.mockImplementation(() => ({ providerId: 'loop', name: '5N Loop', create: (host: string) => mocks.create(host, 'loop') }));
});
const registry = (channel: 'stable' | 'beta') => JSON.parse(readFileSync(
  new URL(`../../../registry/v1/${channel}/registry.json`, import.meta.url), 'utf8',
)) as WalletRegistryV1;

function client(options: Partial<Parameters<typeof createPartyLayer>[0]> = {}) {
  const config = { network: 'devnet' as const, channel: 'beta' as const, app: { name: 'Catalog test', origin: 'https://dapp.example' }, discovery: { announce: false }, ...options };
  const c = createPartyLayer(config);
  const r = registry(config.channel);
  vi.spyOn(c.registryClient, 'getRegistry').mockResolvedValue(r);
  vi.spyOn(c.registryClient, 'getWallets').mockImplementation(async () => r.wallets.map(w => registryEntryToWalletInfo(w, config.channel)));
  vi.spyOn(c.registryClient, 'getWalletEntry').mockImplementation(async id => r.wallets.find(w => w.id === id)!);
  clients.push(c);
  return { c, r };
}

describe('public default wallet catalog', () => {
  it('validates signature results at the public client boundary for legacy/custom adapters too', async () => {
    const signMessage = vi.fn(async () => ({ signature: 'valid-signature' }) as SignedMessage);
    const adapter: WalletAdapter = {
      walletId: toWalletId('loop'),
      name: 'Loop boundary fixture',
      getCapabilities: () => ['connect', 'disconnect', 'signMessage'],
      detectInstalled: async () => ({ installed: true }),
      connect: async () => ({
        partyId: toPartyId('party::boundary'),
        session: { network: 'devnet' },
        capabilities: ['connect', 'signMessage'],
      }),
      disconnect: async () => {},
      signMessage,
    };
    const { c } = client({ adapters: [adapter] });
    await c.connect({ walletId: toWalletId('loop') });
    expect(
      await c.signMessage({ message: 'original', nonce: 'challenge', domain: 'dapp.example' })
    ).toEqual({
      signature: 'valid-signature',
      partyId: 'party::boundary',
      message: 'original',
      nonce: 'challenge',
      domain: 'dapp.example',
    });
    for (const signature of ['', undefined, { error: 'Could not unlock private key' }]) {
      signMessage.mockResolvedValueOnce({ signature } as unknown as SignedMessage);
      await expect(c.signMessage({ message: 'original' })).rejects.toThrow(
        /invalid message signature/
      );
    }
  });

  it.each(['stable', 'beta'] as const)('checks every %s registry wallet across all three networks', async (channel) => {
    for (const network of ['devnet', 'testnet', 'mainnet'] as const) {
      const { c, r } = client({ channel, network, walletConnect: walletConnect({ projectId: 'catalog-test' }), bron: {
        auth: { authorizationUrl: 'https://auth.example/authorize', tokenUrl: 'https://auth.example/token',
          clientId: 'catalog-test', redirectUri: 'https://dapp.example/callback' },
        api: { baseUrl: 'https://signer.example' },
      } });
      const wallets = await c.listWallets();
      expect(wallets.map(w => String(w.walletId)).sort()).toEqual(
        r.wallets.filter(w => w.supportedNetworks.includes(network) || w.additionalNetworks?.includes(network))
          // The published Nightly entry still names the bundled NightlyAdapter,
          // which the default client no longer registers. Nightly returns with
          // its announce entry (transport 'announce'), which every client serves.
          .filter(w => w.adapter.type !== '@partylayer/adapter-nightly')
          .map(w => w.id).sort(),
      );
      for (const wallet of wallets) {
        expect(wallet.networks).toContain(network);
        expect(wallet.channel).toBe(channel);
        const adapter = c.getAdapter(wallet.walletId);
        if (adapter) expect(wallet.capabilities).toEqual(adapter.getCapabilities());
      }
      expect(wallets.find(w => String(w.walletId) === 'console')?.capabilities).not.toContain('signTransaction');
      for (const capability of ['signMessage', 'signTransaction', 'submitTransaction', 'events', 'transfer'] as const) {
        const filtered = await c.listWallets({ requiredCapabilities: [capability] });
        expect(filtered.map(w => w.walletId).sort()).toEqual(
          wallets.filter(w => w.capabilities.includes(capability)).map(w => w.walletId).sort(),
        );
      }
    }
  });

  it('shows Loop on Testnet only when the registered runtime supports it', async () => {
    const walletId = toWalletId('loop');
    const legacyAdapter: WalletAdapter = {
      walletId,
      name: 'Legacy Loop',
      getCapabilities: () => ['connect', 'disconnect'],
      detectInstalled: async () => ({ installed: true }),
      connect: vi.fn(),
      disconnect: async () => {},
    };
    const { c: upgraded, r } = client({ network: 'testnet' });
    const loopEntry = r.wallets.find(w => w.id === walletId)!;
    expect(loopEntry.supportedNetworks).toEqual(['devnet', 'mainnet']);
    expect(loopEntry.additionalNetworks).toEqual(['testnet']);
    expect(registryEntryToWalletInfo(loopEntry, 'beta').networks).toEqual(['devnet', 'mainnet']);
    expect(await upgraded.listWallets()).toContainEqual(expect.objectContaining({
      walletId, networks: expect.arrayContaining(['devnet', 'testnet', 'mainnet']),
    }));
    const { c: legacy } = client({ network: 'testnet', adapters: [legacyAdapter] });
    expect(await legacy.listWallets()).not.toContainEqual(expect.objectContaining({ walletId }));
    await expect(legacy.connect({ walletId })).rejects.toThrow(/unavailable on testnet/);
    expect(legacyAdapter.connect).not.toHaveBeenCalled();
  });

  it.each(['stable', 'beta'] as const)('serves Loop through its loader by default, on the vendor hosts while the entry names none (%s)', async (channel) => {
    const { LoopAdapter } = await import('@partylayer/adapter-loop');
    for (const network of ['devnet', 'testnet', 'mainnet'] as const) {
      const { c, r } = client({ channel, network });
      // An entry published before Loop moved to the discovery path: no transport, no hosts.
      const loop = r.wallets.find(w => w.id === 'loop')!;
      loop.adapter = { type: '@partylayer/adapter-loop' };
      expect(await c.listWallets()).toContainEqual(expect.objectContaining({ walletId: toWalletId('loop') }));
      expect(c.getAdapter('loop')).toBeInstanceOf(GenericDiscoveryAdapter);
      expect(c.getAdapter('loop')).not.toBeInstanceOf(LoopAdapter);
      await c.connect({ walletId: toWalletId('loop') });
      const host = { devnet: 'https://wallet.devnet.looptech.io', testnet: 'https://wallet.testnet.looptech.io', mainnet: 'https://wallet.looptech.io' }[network];
      expect(mocks.create).toHaveBeenCalledWith(host, 'loop');
    }
    expect(mocks.loopProfile).toHaveBeenCalled();
  });

  it('lets a registry host map for Loop replace the vendor hosts whole', async () => {
    const { c, r } = client({ network: 'mainnet' });
    const loop = r.wallets.find(w => w.id === 'loop')!;
    loop.adapter = { ...loop.adapter, transport: 'discovery-adapter', networkHosts: { devnet: 'https://loop-devnet.example' } };
    loop.supportedNetworks = ['devnet', 'mainnet'];
    // The registry names no mainnet host, so the vendor's mainnet host is not used.
    await expect(c.connect({ walletId: toWalletId('loop') })).rejects.toThrow();
    expect(mocks.create).not.toHaveBeenCalledWith('https://wallet.looptech.io', 'loop');
    const { c: devnet, r: devnetRegistry } = client({ network: 'devnet' });
    const devnetLoop = devnetRegistry.wallets.find(w => w.id === 'loop')!;
    devnetLoop.adapter = { ...devnetLoop.adapter, transport: 'discovery-adapter', networkHosts: { devnet: 'https://loop-devnet.example' } };
    await devnet.connect({ walletId: toWalletId('loop') });
    expect(mocks.create).toHaveBeenCalledWith('https://loop-devnet.example', 'loop');
  });

  it('omits both transports that require developer credentials by default', async () => {
    const { c } = client();
    expect((await c.listWallets()).some(w => ['walletconnect', 'bron'].includes(String(w.walletId)))).toBe(false);
  });

  it('includes every registry official SDK without app imports and warms the popup synchronously', async () => {
    const { c, r } = client();
    const wallets = await c.listWallets();
    for (const entry of r.wallets.filter(w => w.adapter.transport === 'discovery-adapter')) {
      expect(wallets.some(w => String(w.walletId) === entry.id)).toBe(true);
      expect(c.getAdapter(entry.id)).toBeInstanceOf(GenericDiscoveryAdapter);
    }
    mocks.request.mockClear();
    const connecting = c.connect({ walletId: toWalletId('vala') });
    // The connect RPC (which opens the vendor popup) starts in the click stack.
    expect(mocks.request).toHaveBeenCalledWith({ method: 'connect' });
    const session = await connecting;
    expect(session.capabilitiesSnapshot).toEqual(wallets.find(w => String(w.walletId) === 'vala')!.capabilities);
    expect(session.capabilitiesSnapshot).not.toContain('events');
    await c.signMessage({ message: 'hello' });
    expect((await c.submitTransaction({ signedTx: { commands: [] } })).updateId).toBe(UPDATE_1);
    await c.disconnect();
    expect(mocks.request).toHaveBeenCalledWith({ method: 'disconnect' });
  });

  it('preserves the live registry wallet and retires its obsolete connect plans', async () => {
    const registryUrl = 'https://registry.example';
    const cached = registry('beta');
    const fresh = structuredClone(cached);
    ++fresh.metadata.sequence;
    const host = 'https://wallet.devnet.example';
    fresh.wallets.find(wallet => wallet.id === 'walley')!.adapter.networkHosts!.devnet = host;
    const key = `registry_v2_${encodeURIComponent(`${registryUrl}/v1/beta/registry.json`)}`;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let approve!: () => void;
    const approval = new Promise<void>(resolve => { approve = resolve; });
    vi.stubGlobal('fetch', vi.fn(async () => {
      await pending;
      return Response.json(fresh);
    }));
    try {
      const c = createPartyLayer({
        network: 'devnet',
        channel: 'beta',
        registryUrl,
        app: { name: 'Catalog test', origin: 'https://dapp.example' },
        discovery: { announce: false },
        storage: {
          get: async requested => requested === key
            ? JSON.stringify({ registry: cached, sequence: cached.metadata.sequence, fetchedAt: Date.now(), verified: false })
            : null,
          set: async () => {},
          remove: async () => {},
          clear: async () => {},
        },
      });
      clients.push(c);
      const updated = vi.fn();
      c.on('registry:updated', updated);
      const walletId = toWalletId('walley');
      const obsolete = await c.prepareConnect({ walletId });
      const liveAdapter = c.getAdapter(walletId);
      mocks.request.mockImplementationOnce(async () => {
        await approval;
        return {};
      });
      const connecting = c.connect({ walletId });
      expect(mocks.request).toHaveBeenCalledWith({ method: 'connect' });
      release();
      await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
      expect(c.getAdapter(walletId)).toBe(liveAdapter);
      approve();
      const liveSession = await connecting;
      expect(c.getAdapter(walletId)).toBe(liveAdapter);
      expect(await c.getActiveSession()).toEqual(liveSession);
      await c.disconnect();
      const current = await c.prepareConnect({ walletId });
      expect(c.getAdapter(walletId)).not.toBe(liveAdapter);
      expect(mocks.create).toHaveBeenCalledWith(host, 'walley');
      mocks.request.mockClear();
      await expect(obsolete.connect()).rejects.toThrow(/Wallet configuration changed/);
      expect(mocks.request).not.toHaveBeenCalledWith({ method: 'connect' });
      await expect(current.connect()).resolves.toMatchObject({ walletId });
    } finally {
      release();
      approve();
      vi.unstubAllGlobals();
    }
  });

  it.each(['vala', 'walley'])('reloads %s through its live provider without app registration', async wallet => {
    const values = new Map<string, string>();
    const storage = {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: string) => { values.set(key, value); },
      remove: async (key: string) => { values.delete(key); },
      clear: async () => { values.clear(); },
    };
    const crypto = { encrypt: async (s: string) => s, decrypt: async (s: string) => s, generateKey: async () => 'test-key' };
    const { c, r } = client({ storage, crypto });
    if (wallet === 'walley') {
      // Model a session persisted before the SDK exposed Walley's ledger API.
      r.wallets.find(entry => entry.id === wallet)!.capabilities.ledgerApi = false;
    }
    const previous = await c.connect({ walletId: toWalletId(wallet) });
    if (wallet === 'walley') expect(previous.capabilitiesSnapshot).not.toContain('ledgerApi');
    c.destroy();
    const { c: reloaded, r: reused } = client({ storage, crypto });
    if (wallet === 'walley') delete reused.wallets.find(entry => entry.id === wallet)?.adapter.config?.ledgerApi;
    await vi.waitFor(async () => expect((await reloaded.getActiveSession())?.partyId).toBe('party::catalog'));
    if (wallet === 'walley') expect((await reloaded.getActiveSession())?.capabilitiesSnapshot).toContain('ledgerApi');
    expect((await reloaded.signMessage({ message: 'after reload' })).signature).toBe('signed');
  });

  it.each(['vala', 'cauri'])('preserves ledger query fields through the default %s provider', async (id) => {
    const { c } = client();
    const session = await c.connect({ walletId: toWalletId(id) });
    expect(session.capabilitiesSnapshot).toContain('ledgerApi');
    const params = {
      requestMethod: 'post' as const,
      resource: '/v2/commands/completions',
      query: { limit: 100, stream_idle_timeout_ms: 500 },
      body: { beginExclusive: 10, parties: [String(session.partyId)] },
    };
    await c.ledgerApi(params);
    expect(mocks.request).toHaveBeenCalledWith({ method: 'ledgerApi', params });
  });

  it('offers Walley ledger access through the default adapter and session even with an older registry', async () => {
    const { c, r } = client();
    delete r.wallets.find(w => w.id === 'walley')?.adapter.config?.ledgerApi;
    const wallets = await c.listWallets({ requiredCapabilities: ['ledgerApi'] });
    expect(wallets.map(wallet => String(wallet.walletId))).toContain('walley');
    expect(wallets.map(wallet => String(wallet.walletId))).not.toContain('oneswap');
    const session = await c.connect({ walletId: toWalletId('walley') });
    expect(session.capabilitiesSnapshot).toContain('ledgerApi');
    const params = {
      requestMethod: 'post' as const, resource: '/v2/state/active-contracts',
      body: { activeAtOffset: 42, eventFormat: { filtersByParty: {} } },
    };
    await c.ledgerApi(params);
    expect(mocks.request).toHaveBeenCalledWith({ method: 'ledgerApi', params });
  });

  it('keeps ledger reads for hosted wallets out of the registry flags that published 0.22.x SDKs honour', () => {
    // sdk <= 0.22.x turns on capabilities.ledgerApi but strips `query`, so the
    // flag lives in this SDK's loaders; a CDN deploy cannot enable a broken proxy.
    for (const channel of ['stable', 'beta'] as const) {
      for (const entry of registry(channel).wallets as Array<{ id: string; capabilities: Record<string, unknown> }>) {
        if (['vala', 'cauri', 'supanova'].includes(entry.id)) expect(entry.capabilities.ledgerApi).toBeUndefined();
      }
    }
  });

  it('respects an explicit registry opt-out for Cauri ledger access', async () => {
    const { c, r } = client();
    r.wallets.find(w => w.id === 'cauri')!.capabilities.ledgerApi = false;
    const wallets = await c.listWallets({ requiredCapabilities: ['ledgerApi'] });
    expect(wallets.map(wallet => String(wallet.walletId))).not.toContain('cauri');
  });

  it('respects an explicit registry opt-out for Walley ledger access', async () => {
    const { c, r } = client();
    const entry = r.wallets.find(w => w.id === 'walley')!;
    entry.capabilities.ledgerApi = false;
    const wallets = await c.listWallets({ requiredCapabilities: ['ledgerApi'] });
    expect(wallets.map(wallet => String(wallet.walletId))).not.toContain('walley');
    const session = await c.connect({ walletId: toWalletId('walley') });
    expect(session.capabilitiesSnapshot).not.toContain('ledgerApi');
  });

  it('lists Vala on stable/mainnet and uses the registry MainNet host', async () => {
    const { c } = client({ network: 'mainnet', channel: 'stable' });
    const wallets = await c.listWallets({ requiredCapabilities: ['signMessage'] });
    expect(wallets.some(w => String(w.walletId) === 'vala')).toBe(true);
    expect(c.getAdapter('vala')).toBeInstanceOf(GenericDiscoveryAdapter);
    expect(wallets.every(w => w.channel === 'stable' && w.networks.includes('mainnet'))).toBe(true);
    expect(mocks.create).toHaveBeenCalledWith('https://vala-wallet.cc', 'vala');
  });

  it('hides Vala on testnet because the registry has no testnet host', async () => {
    const { c } = client({ network: 'testnet', channel: 'stable' });
    const wallets = await c.listWallets({ requiredCapabilities: ['signMessage'] });
    expect(wallets.some(w => String(w.walletId) === 'vala')).toBe(false);
    expect(c.getAdapter('vala')).toBeUndefined();
    expect(mocks.create.mock.calls.some(([, id]) => id === 'vala')).toBe(false);
  });

  it('preserves explicit custom adapter replacement and hides unconfigured transports', async () => {
    const { c } = client({ adapters: [] });
    const wallets = await c.listWallets();
    expect(wallets.some(w => ['vala', 'walley', 'cauri', 'oneswap', 'walletconnect', 'bron'].includes(String(w.walletId)))).toBe(false);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('registers configured WalletConnect/Bron through the existing SDK and deduplicates concurrent discovery', async () => {
    const { c } = client({ walletConnect: walletConnect({ projectId: 'my-project' }) });
    await Promise.all([c.listWallets(), c.listWallets()]);
    expect(c.getAdapter('walletconnect')).toBeDefined();
    expect(c.getAdapter('bron')).toBeUndefined();
    expect(mocks.create.mock.calls.filter(([, id]) => id === 'vala')).toHaveLength(1);
  });

  it('enforces the registry network limit even for a directly requested native wallet', async () => {
    const { c, r } = client();
    r.wallets.find(wallet => wallet.id === 'send')!.supportedNetworks = ['mainnet'];
    expect((await c.listWallets()).some(w => String(w.walletId) === 'send')).toBe(false);
    await expect(c.connect({ walletId: toWalletId('send') })).rejects.toThrow();
  });

  it('filters by the bridge capability set instead of offering unsupported signing/events', async () => {
    const { c } = client();
    const wallets = await c.listWallets({ requiredCapabilities: ['signTransaction'] });
    expect(wallets.some(w => String(w.walletId) === 'cauri')).toBe(false);
  });
});

describe('WalletConnect setup guidance', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); resetWalletConnectSetupWarning(); });
  const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
  const listsWalletConnect = async (c: ReturnType<typeof createPartyLayer>) =>
    (await c.listWallets()).some(w => String(w.walletId) === 'walletconnect');

  it('prints one actionable warning in development when WalletConnect is not configured', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const warn = warnings();
    expect(await listsWalletConnect(client().c)).toBe(false);
    // A second client (React StrictMode, a remount) does not repeat it.
    await client().c.listWallets();
    const lines = warn.mock.calls.map(([line]) => String(line)).filter(line => line.includes('WalletConnect'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[PartyLayer\] WalletConnect is off: no project id is configured/);
    expect(lines[0]).toContain('https://dashboard.reown.com');
    expect(lines[0]).toContain('walletConnect: walletConnect({ projectId })');
  });

  it.each([['   ', /is empty/], ['YOUR_PROJECT_ID', /"YOUR_PROJECT_ID" is a placeholder/]])(
    'hides WalletConnect and explains the unusable id %j in development', async (projectId, reason) => {
      vi.stubEnv('NODE_ENV', 'development');
      const warn = warnings();
      const { c } = client({ walletConnect: walletConnect({ projectId }) });
      expect(await listsWalletConnect(c)).toBe(false);
      expect(c.getAdapter('walletconnect')).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toMatch(reason);
    });

  it.each(['production', 'test'])('stays silent when NODE_ENV is %s', async (mode) => {
    vi.stubEnv('NODE_ENV', mode);
    const warn = warnings();
    expect(await listsWalletConnect(client({ walletConnect: walletConnect({ projectId: 'YOUR_PROJECT_ID' }) }).c)).toBe(false);
    expect(await listsWalletConnect(client().c)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stays silent when the app replaces the catalog with its own adapters', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const warn = warnings();
    await client({ adapters: [] }).c.listWallets();
    expect(warn).not.toHaveBeenCalled();
  });

  it('hides WalletConnect and names the package when the option is a plain object', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plain = { projectId: '0123456789abcdef0123456789abcdef' } as ReturnType<typeof walletConnect>;
    const { c } = client({ walletConnect: plain });
    expect(await listsWalletConnect(c)).toBe(false);
    expect(c.getAdapter('walletconnect')).toBeUndefined();
    const lines = warn.mock.calls.map(([line]) => String(line)).filter(line => line.includes('WalletConnect'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Install @partylayer/adapter-walletconnect');
    c.destroy();
  });

  it('registers WalletConnect with a trimmed real id and does not warn', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const warn = warnings();
    const { c } = client({ walletConnect: walletConnect({ projectId: ' 0123456789abcdef0123456789abcdef ' }) });
    await c.listWallets();
    expect(c.getAdapter('walletconnect')).toBeDefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
