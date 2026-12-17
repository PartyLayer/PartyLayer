// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CIP0103Provider,
  OfficialProviderAdapter,
  StorageAdapter,
  WalletAdapter,
} from '@partylayer/core';
import { WalletNotFoundError, toPartyId, toWalletId } from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericAnnounceAdapter } from './announce-adapter';
import { GenericDiscoveryAdapter } from './discovery-adapter';

const clients: ReturnType<typeof createPartyLayer>[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  localStorage.clear();
});

function storage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value);
    },
    remove: async (key) => {
      values.delete(key);
    },
    clear: async () => values.clear(),
  };
}

function fixture() {
  let account = {
    primary: true,
    partyId: 'party::alice',
    publicKey: 'wallet-public-key',
    namespace: 'wallet-namespace',
    networkId: 'canton:da-devnet',
    signingProviderId: 'wallet-signer',
    hint: 'Alice',
    status: 'allocated',
  };
  let network = 'canton:da-devnet';
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const request = vi.fn(async ({ method }: { method: string }): Promise<unknown> => {
    if (method === 'connect') return { isConnected: true };
    if (method === 'status')
      return {
        provider: { id: 'native-test', providerType: 'browser' },
        connection: { isConnected: true },
        network: { networkId: network },
      };
    if (method === 'getPrimaryAccount') return account;
    if (method === 'getActiveNetwork') return { networkId: network };
    if (method === 'listAccounts')
      return [
        account,
        { ...account, primary: false, partyId: 'party::secondary', publicKey: 'secondary-key' },
      ];
    if (method === 'ledgerApi') return { version: 'real-ledger-shape' };
    if (method === 'signMessage') return { signature: 'test-signature', partyId: account.partyId };
    if (method === 'prepareExecuteAndWait')
      return {
        tx: {
          status: 'executed',
          commandId: 'cmd',
          payload: { updateId: 'update', completionOffset: 27 },
        },
      };
    return null;
  });
  const provider: CIP0103Provider = {
    request: request as CIP0103Provider['request'],
    on: (name, listener) => {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);
      return provider;
    },
    removeListener: (name, listener) => {
      listeners.get(name)?.delete(listener);
      return provider;
    },
    emit: (name, value) => {
      listeners.get(name)?.forEach((listener) => listener(value));
      return true;
    },
  };
  const source: OfficialProviderAdapter = {
    providerId: 'native-test',
    name: 'Native Test',
    type: 'browser',
    detect: async () => true,
    provider: () => provider,
    restore: async () => provider,
    teardown: vi.fn(),
  };
  const sharedStorage = storage();
  function client(
    adapters: Parameters<typeof createPartyLayer>[0]['adapters'] = [source],
    enforcement?: 'strict'
  ) {
    const c = createPartyLayer({
      network: 'devnet',
      app: { name: 'Native acceptance fixture', origin: 'https://dapp.test' },
      adapters,
      storage: sharedStorage,
      discovery: { announce: false },
      networkEnforcement: enforcement,
      crypto: {
        encrypt: async (value) => value,
        decrypt: async (value) => value,
        generateKey: async () => 'fixture-key',
      },
    });
    vi.spyOn(c.registryClient, 'getWallets').mockResolvedValue([]);
    vi.spyOn(c.registryClient, 'getWalletEntry').mockRejectedValue(
      new WalletNotFoundError('fixture')
    );
    clients.push(c);
    return c;
  }
  return {
    client,
    provider,
    request,
    source,
    listeners,
    sharedStorage,
    getAccount: () => account,
    switchAccount: (partyId: string) => {
      account = { ...account, partyId };
    },
    switchNetwork: (value: string) => {
      network = value;
    },
  };
}

describe('public SDK native-owner integration', () => {
  it.each(['discovery', 'announce'] as const)(
    'keeps a reused %s configuration attached to each client owner',
    async (kind) => {
      const f = fixture();
      const adapter = kind === 'discovery'
        ? new GenericDiscoveryAdapter({ official: f.source })
        : new GenericAnnounceAdapter({
            announceId: 'native-test', walletId: toWalletId('native-test'),
            provider: f.provider, config: { restore: true, events: true },
          });
      const first = f.client([adapter]);
      const second = f.client([adapter]);
      expect(second.getAdapter('native-test')).not.toBe(first.getAdapter('native-test'));
      await first.connect({ walletId: toWalletId('native-test') });
      expect((await first.getActiveSession())?.partyId).toBe('party::alice');
      // A discarded second render/client must not remove the committed owner.
      second.destroy();
      expect((await first.signMessage({ message: 'first client' })).signature).toBe('test-signature');
    }
  );

  it('does not attribute a bare signature to the old party when an eventless wallet changes its primary during approval', async () => {
    const f = fixture();
    const c = f.client();
    await c.connect({ walletId: toWalletId('native-test') });
    f.request.mockImplementationOnce(async ({ method }) => {
      expect(method).toBe('signMessage');
      f.switchAccount('party::changed-during-approval');
      return 'signature-from-the-new-party';
    });
    await expect(c.signMessage({ message: 'original message' })).rejects.toThrow(
      /identity changed/
    );
    expect((await c.getActiveSession())?.partyId).toBe('party::changed-during-approval');
  });

  it('returns one stable provider with actual native accounts and raw standard ledger request/response shapes', async () => {
    const f = fixture();
    const c = f.client();
    const provider = c.asProvider();
    expect(c.asProvider()).toBe(provider);
    const prepared = await c.prepareConnect({ walletId: toWalletId('native-test') });
    f.request.mockClear();
    const connection = prepared.connect();
    expect(f.request).toHaveBeenCalledWith({ method: 'connect' });
    await connection;
    expect(await provider.request({ method: 'getPrimaryAccount' })).toBe(f.getAccount());
    expect(await provider.request<unknown[]>({ method: 'listAccounts' })).toHaveLength(2);
    const params = {
      requestMethod: 'get',
      resource: '/v2/updates/{updateId}',
      path: { updateId: 'update' },
      query: { verbose: true },
      headers: { 'x-request-id': 'request' },
    };
    expect(await provider.request({ method: 'ledgerApi', params })).toEqual({
      version: 'real-ledger-shape',
    });
    expect(f.request).toHaveBeenCalledWith({ method: 'ledgerApi', params });
    await c.disconnect();
    expect(await c.getActiveSession()).toBeNull();
  });

  it('restores the official provider before exposing the persisted PartyLayer projection', async () => {
    const f = fixture();
    const first = f.client();
    await first.connect({ walletId: toWalletId('native-test') });
    first.destroy();
    f.request.mockClear();
    const second = f.client();
    expect((await second.getActiveSession())?.partyId).toBe('party::alice');
    expect(f.request).not.toHaveBeenCalledWith({ method: 'connect' });
    expect(await second.asProvider().request({ method: 'getPrimaryAccount' })).toBe(f.getAccount());
    expect((await second.signMessage({ message: 'test message' })).signature).toBe(
      'test-signature'
    );
  });

  it('rejects a changed party on reload instead of silently adopting it into the previous application session', async () => {
    const f = fixture();
    const first = f.client();
    await first.connect({ walletId: toWalletId('native-test') });
    first.destroy();
    f.switchAccount('party::other');
    const second = f.client();
    expect(await second.getActiveSession()).toBeNull();
    expect(await f.sharedStorage.get('active_session')).toBeNull();
  });

  it('updates SDK identity on native account events and forwards genuine transaction events', async () => {
    const f = fixture();
    const c = f.client();
    const provider = c.asProvider();
    const transactions = vi.fn();
    provider.on('txChanged', transactions);
    await c.connect({ walletId: toWalletId('native-test') });
    f.switchAccount('party::bob');
    f.provider.emit('accountsChanged', [{ ...f.getAccount() }]);
    await vi.waitFor(async () => expect((await c.getActiveSession())?.partyId).toBe('party::bob'));
    const event = {
      status: 'executed',
      commandId: 'wallet-command',
      payload: { updateId: 'ledger-update', completionOffset: 29 },
    };
    f.provider.emit('txChanged', event);
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(transactions).toHaveBeenCalledWith(event);
    c.destroy();
    expect([...f.listeners.values()].reduce((sum, set) => sum + set.size, 0)).toBe(0);
  });

  it('rejects a contradictory native receipt through the public provider without resubmitting', async () => {
    const f = fixture();
    const c = f.client();
    await c.connect({ walletId: toWalletId('native-test') });
    f.request.mockClear();
    await expect(c.asProvider().request({ method: 'prepareExecuteAndWait',
      params: { commandId: 'another-command', commands: [] } })).rejects.toThrow(/commandId.*outcome.*unknown/i);
    expect(f.request.mock.calls.filter(([args]) => args.method.startsWith('prepareExecute'))).toHaveLength(1);
  });

  it('reports a network switch made inside the wallet once as session:networkMismatch', async () => {
    const f = fixture();
    const c = f.client();
    await c.connect({ walletId: toWalletId('native-test') });
    const mismatches: unknown[] = [];
    c.on('session:networkMismatch', (event) => mismatches.push(event));
    f.switchNetwork('canton:da-mainnet');
    f.provider.emit('statusChanged', { network: { networkId: 'canton:da-mainnet' } });
    await vi.waitFor(() => expect(mismatches).toHaveLength(1));
    expect(mismatches[0]).toMatchObject({ actual: 'canton:da-mainnet', enforced: true });
    f.provider.emit('statusChanged', { network: { networkId: 'canton:da-mainnet' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mismatches).toHaveLength(1);
  });

  it('blocks transactions after a live network change and releases the rejected strict connection', async () => {
    const f = fixture();
    const c = f.client();
    await c.connect({ walletId: toWalletId('native-test') });
    f.switchNetwork('canton:da-mainnet');
    f.provider.emit('statusChanged', { network: { networkId: 'canton:da-mainnet' } });
    await vi.waitFor(async () =>
      expect((await c.getActiveSession())?.network).toBe('canton:da-mainnet')
    );
    await expect(c.submitTransaction({ signedTx: { commands: [] } })).rejects.toThrow(/network/i);
    await expect(
      c.asProvider().request({ method: 'prepareExecute', params: { commands: [] } })
    ).rejects.toThrow(/network/i);
    await c.disconnect();
    const strict = f.client([f.source], 'strict');
    await expect(strict.connect({ walletId: toWalletId('native-test') })).rejects.toThrow(
      /network/i
    );
    expect(await strict.getActiveSession()).toBeNull();
  });

  it('treats a wallet-side disconnect as terminal for the SDK identity', async () => {
    const f = fixture();
    const c = f.client();
    const disconnected = vi.fn();
    c.on('session:disconnected', disconnected);
    const session = await c.connect({ walletId: toWalletId('native-test') });
    f.provider.emit('statusChanged', { connection: { isConnected: false } });
    expect(await c.getActiveSession()).toBeNull();
    expect(disconnected).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: session.sessionId })
    );
    // Removal first checks that the stored session is still this one.
    await vi.waitFor(async () => expect(await f.sharedStorage.get('active_session')).toBeNull());
  });

  it('also clears a disconnected native status observed by an explicit read without a push event', async () => {
    const f = fixture();
    const c = f.client();
    const provider = c.asProvider();
    await c.connect({ walletId: toWalletId('native-test') });
    f.request.mockResolvedValueOnce({ connection: { isConnected: false } });
    expect(await provider.request({ method: 'status' })).toEqual({
      connection: { isConnected: false },
    });
    expect(await c.getActiveSession()).toBeNull();
  });

  it('keeps Console-style message encoding at the compatibility boundary while exposing actual native accounts', async () => {
    const f = fixture();
    const announced = new GenericAnnounceAdapter({
      announceId: 'test-extension',
      walletId: toWalletId('native-test'),
      provider: f.provider,
      config: { signMessageBase64: true, restore: true },
    });
    const c = f.client([announced]);
    await c.connect({ walletId: toWalletId('native-test') });
    expect(
      await c.asProvider().request({ method: 'signMessage', params: { message: 'hello' } })
    ).toEqual({ signature: 'test-signature' });
    expect(f.request).toHaveBeenCalledWith({
      method: 'signMessage',
      params: { message: 'aGVsbG8=' },
    });
    expect(await c.asProvider().request({ method: 'getPrimaryAccount' })).toBe(f.getAccount());
  });

  it('cleans up native transport when switching to an existing proprietary/custom adapter', async () => {
    const f = fixture();
    const legacy: WalletAdapter = {
      walletId: toWalletId('legacy'),
      name: 'Legacy',
      getCapabilities: () => ['connect'],
      detectInstalled: async () => ({ installed: true }),
      disconnect: async () => {},
      connect: async () => ({
        partyId: toPartyId('party::legacy'),
        session: { network: 'devnet' },
        capabilities: ['connect'],
      }),
    };
    const c = f.client([f.source, legacy]);
    await c.connect({ walletId: toWalletId('native-test') });
    await c.connect({ walletId: toWalletId('legacy') });
    expect((await c.getActiveSession())?.partyId).toBe('party::legacy');
    expect(f.source.teardown).toHaveBeenCalledTimes(1);
    expect([...f.listeners.values()].reduce((sum, set) => sum + set.size, 0)).toBe(0);
  });
});

describe('native asProvider submissions: tx:status and unknown outcomes', () => {
  const UPDATE = '1220' + 'cd'.repeat(32);
  async function connected(answer: (method: string) => unknown) {
    const f = fixture();
    const c = f.client();
    await c.connect({ walletId: toWalletId('native-test') });
    const base = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (args: { method: string }) =>
      args.method.startsWith('prepareExecute') ? answer(args.method) : base(args));
    f.request.mockClear();
    const events: { status: string; commandId?: string }[] = [];
    c.on('tx:status', (event) => { events.push(event as never); });
    const submits = () => f.request.mock.calls.filter(([args]) => args.method.startsWith('prepareExecute')).length;
    return { c, events, submits };
  }

  it('reports a native commit as committed', async () => {
    const { c, events } = await connected(() => ({ tx: { status: 'executed', commandId: 'cmd-1', payload: { updateId: UPDATE } } }));
    await c.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-1', commands: [] } });
    expect(events).toEqual([expect.objectContaining({ status: 'committed', commandId: 'cmd-1', updateId: UPDATE })]);
  });

  it('reports a plain prepareExecute acknowledgement as submitted', async () => {
    const { c, events } = await connected(() => null);
    await expect(c.asProvider().request({ method: 'prepareExecute', params: { commandId: 'cmd-2', commands: [] } })).resolves.toBeNull();
    expect(events).toEqual([expect.objectContaining({ status: 'submitted', commandId: 'cmd-2' })]);
  });

  it('reports a failed native result as failed while returning it unchanged', async () => {
    const failed = { tx: { status: 'failed', commandId: 'cmd-3' } };
    const { c, events } = await connected(() => failed);
    await expect(c.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-3' } })).resolves.toEqual(failed);
    expect(events).toEqual([expect.objectContaining({ status: 'failed', commandId: 'cmd-3' })]);
  });

  it.each([
    ['a JSON-RPC internal error', () => Object.assign(new Error('Wallet request failed'), { code: -32603 })],
    ['a timeout', () => Object.assign(new Error('Timed out waiting for transaction approval'), { name: 'TimeoutError' })],
  ])('turns %s after dispatch into SUBMISSION_OUTCOME_UNKNOWN, as the bridge path does', async (_name, make) => {
    const { c, events, submits } = await connected(() => { throw make(); });
    const error = await c.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-4' } }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: -32002, data: { originalCode: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-4' } } });
    expect(events).toEqual([]);
    expect(submits()).toBe(1);
  });

  it.each([
    [-32003, 'failed'],
    [4001, 'rejected'],
  ])('keeps the definite wallet code %s and reports %s', async (code, status) => {
    const { c, events, submits } = await connected(() => { throw Object.assign(new Error('refused'), { code }); });
    await expect(c.asProvider().request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-5' } }))
      .rejects.toMatchObject({ code });
    expect(events).toEqual([expect.objectContaining({ status, commandId: 'cmd-5' })]);
    expect(submits()).toBe(1);
  });
});

