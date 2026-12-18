// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, OfficialProviderAdapter } from '@partylayer/core';
import { NativeConnectionOwner } from './native-owner';

const owners: NativeConnectionOwner[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  owners.splice(0).forEach((owner) => owner.destroy());
  localStorage.clear();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  let account = { partyId: 'party::alice', networkId: 'canton:da-devnet', publicKey: 'actual-key' };
  let status = { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const request = vi.fn(async ({ method }: { method: string }): Promise<unknown> => {
    if (method === 'connect') return { isConnected: true };
    if (method === 'getPrimaryAccount') return account;
    if (method === 'status') return status;
    if (method === 'ledgerApi') return { actualLedgerResponse: true };
    return undefined;
  });
  const provider: CIP0103Provider = {
    request: request as CIP0103Provider['request'],
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return provider;
    },
    emit: (event, ...args) => {
      listeners.get(event)?.forEach((listener) => listener(args[0]));
      return true;
    },
    removeListener: (event, listener) => {
      listeners.get(event)?.delete(listener);
      return provider;
    },
  };
  const source: OfficialProviderAdapter = {
    providerId: 'native-fixture',
    name: 'Native fixture',
    type: 'browser',
    provider: vi.fn(() => provider),
    detect: vi.fn(async () => true),
    restore: vi.fn(async () => provider),
    teardown: vi.fn(),
  };
  const changed = vi.fn();
  const owner = new NativeConnectionOwner(changed);
  owners.push(owner);
  return {
    owner,
    source,
    provider,
    request,
    changed,
    listeners,
    setAccount: (value: typeof account) => {
      account = value;
    },
    setStatus: (value: typeof status) => {
      status = value;
    },
  };
}

describe('native owner with the installed official DiscoveryClient', () => {
  it('does not acquire a provider or open a popup during preparation; connect starts synchronously', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    expect(source.provider).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    const connection = owner.connect('native-fixture');
    expect(request).toHaveBeenCalledWith({ method: 'connect' });
    expect(await connection).toMatchObject({
      account: { partyId: 'party::alice', publicKey: 'actual-key' },
    });
    expect(owner.getSession()?.id).toBe('native-fixture');
    expect(
      await owner
        .getProvider()
        .request({ method: 'ledgerApi', params: { resource: '/v2/version' } })
    ).toEqual({ actualLedgerResponse: true });
  });

  it.each([false, { isConnected: false }])(
    'rejects a negative handshake before the official client commits: %j',
    async (result) => {
      const { owner, source, request } = fixture();
      await owner.prepare('native-fixture', source, 'devnet');
      request.mockResolvedValueOnce(result);
      await expect(owner.connect('native-fixture')).rejects.toThrow(/did not establish/);
      expect(owner.getSession()).toBeNull();
      expect(source.teardown).toHaveBeenCalledTimes(1);
    }
  );

  it('refuses an empty primary account and a contradictory disconnected status', async () => {
    const { owner, source, setAccount, setStatus } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    setAccount({ partyId: ' ', networkId: 'canton:da-devnet', publicKey: '' });
    await expect(owner.connect('native-fixture')).rejects.toThrow(/primary party/);
    await owner.prepare('native-fixture', source, 'devnet');
    setAccount({ partyId: 'party::alice', networkId: 'canton:da-devnet', publicKey: 'actual-key' });
    setStatus({ connection: { isConnected: false }, network: { networkId: 'canton:da-devnet' } });
    await expect(owner.connect('native-fixture')).rejects.toThrow(/no longer active/);
  });

  it('rejects duplicate operations without interrupting the pending approval', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    const approval = deferred<unknown>();
    request.mockReturnValueOnce(approval.promise);
    const connection = owner.connect('native-fixture');
    expect(() => owner.connect('native-fixture')).toThrow(/already in progress/);
    approval.resolve({ isConnected: true });
    await connection;
    expect(owner.getSession()?.identity.account.partyId).toBe('party::alice');
  });

  it('cancels an unresponsive vendor, then allows reconnection; a late approval cannot replace it', async () => {
    const { owner, source, request, setAccount } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    const approval = deferred<unknown>();
    request.mockReturnValueOnce(approval.promise);
    const signal = new AbortController();
    const connection = owner.connect('native-fixture', signal.signal);
    signal.abort();
    await expect(connection).rejects.toThrow(/no longer active/);
    expect(owner.getSession()).toBeNull();
    await owner.prepare('native-fixture', source, 'devnet');
    setAccount({ partyId: 'party::bob', networkId: 'canton:da-devnet', publicKey: 'bob-key' });
    await owner.connect('native-fixture');
    approval.resolve({ isConnected: true });
    await Promise.resolve();
    expect(owner.getSession()?.identity.account.partyId).toBe('party::bob');
  });

  it('disconnect cancels a pending approval without waiting for the vendor to answer', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    request.mockReturnValueOnce(new Promise(() => {}));
    const connection = owner.connect('native-fixture');
    const rejected = expect(connection).rejects.toThrow(/no longer active/);
    await owner.disconnect();
    await rejected;
    expect(owner.getSession()).toBeNull();
    expect(owner.busy).toBe(false);
  });

  it('bounds an unresponsive disconnect and ignores its late reply after reconnection', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    const reply = deferred<unknown>();
    request.mockReturnValueOnce(reply.promise);
    vi.useFakeTimers();
    try {
      let settled = false;
      let failure: unknown;
      const closing = owner.disconnect().catch((error: unknown) => {
        failure = error;
      }).finally(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(10_001);
      expect(settled).toBe(true);
      await closing;
      expect(failure).toBeInstanceOf(Error);
      expect(request).toHaveBeenCalledWith({ method: 'disconnect' });
      expect(owner.busy).toBe(false);
      expect(owner.getSession()).toBeNull();
      expect(source.teardown).toHaveBeenCalledTimes(1);
      await owner.prepare('native-fixture', source, 'devnet');
      await owner.connect('native-fixture');
      const hint = { ...localStorage };
      expect(Object.keys(hint).length).toBeGreaterThan(0);
      reply.resolve(undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(owner.getSession()?.identity.account.partyId).toBe('party::alice');
      expect({ ...localStorage }).toEqual(hint);
      expect(source.teardown).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores only through the official persisted provider hint and validates the live identity', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    owner.destroy();
    const restored = new NativeConnectionOwner();
    owners.push(restored);
    await restored.prepare('native-fixture', source, 'devnet');
    request.mockClear();
    expect(
      await restored.restore({ id: 'native-fixture', partyId: 'party::alice', network: 'devnet' })
    ).toMatchObject({ id: 'native-fixture', identity: { account: { partyId: 'party::alice' } } });
    expect(request.mock.calls.map(([args]) => args.method)).toEqual([
      'getPrimaryAccount',
      'status',
    ]);
    await restored.disconnect();
    expect(restored.getSession()).toBeNull();
  });

  it.each(['party', 'network'] as const)(
    'does not restore a changed %s behind an old application identity',
    async (field) => {
      const { owner, source, setAccount, setStatus } = fixture();
      await owner.prepare('native-fixture', source, 'devnet');
      await owner.connect('native-fixture');
      owner.destroy();
      if (field === 'party')
        setAccount({
          partyId: 'party::other',
          networkId: 'canton:da-devnet',
          publicKey: 'other-key',
        });
      else
        setStatus({
          connection: { isConnected: true },
          network: { networkId: 'canton:da-mainnet' },
        });
      const restored = new NativeConnectionOwner();
      owners.push(restored);
      await restored.prepare('native-fixture', source, 'devnet');
      expect(
        await restored.restore({ id: 'native-fixture', partyId: 'party::alice', network: 'devnet' })
      ).toBeNull();
      expect(restored.getSession()).toBeNull();
    }
  );

  it('publishes current account/network events and removes subscriptions on destroy without wallet logout', async () => {
    const { owner, source, provider, changed, listeners, request, setAccount } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    setAccount({ partyId: 'party::bob', networkId: 'canton:da-devnet', publicKey: 'bob-key' });
    provider.emit('accountsChanged', [{ partyId: 'party::bob' }]);
    await vi.waitFor(() =>
      expect(changed).toHaveBeenCalledWith(
        'native-fixture',
        expect.objectContaining({
          account: expect.objectContaining({ partyId: 'party::bob' }),
        })
      )
    );
    request.mockClear();
    owner.destroy();
    expect([...listeners.values()].reduce((sum, set) => sum + set.size, 0)).toBe(0);
    expect(request).not.toHaveBeenCalledWith({ method: 'disconnect' });
    expect(owner.getSession()).toBeNull();
    provider.emit('accountsChanged', [{ partyId: 'party::late' }]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('invalidates a wallet-side disconnect instead of keeping a cached connected party', async () => {
    const { owner, source, provider, changed } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    provider.emit('statusChanged', { connection: { isConnected: false } });
    expect(owner.getSession()).toBeNull();
    expect(changed).toHaveBeenCalledWith('native-fixture', null);
  });

  it.each([
    { isConnected: true, isNetworkConnected: false },
    { connection: { isConnected: true, isNetworkConnected: false, networkReason: 'socket closed' } },
    { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:da-devnet' } },
  ])('does not re-probe or refuse requests for a connection-only status change: %j', async (payload) => {
    const { owner, source, provider, request, changed } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    const active = owner.getProvider();
    const ledger = deferred<unknown>();
    request.mockClear();
    changed.mockClear();
    request.mockReturnValueOnce(ledger.promise);
    const read = active.request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } });
    provider.emit('statusChanged', payload);
    // A write sent during the blip is not refused as "identity is being refreshed".
    await expect(active.request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/version' } }))
      .resolves.toEqual({ actualLedgerResponse: true });
    ledger.resolve({ offset: 1 });
    await expect(read).resolves.toEqual({ offset: 1 });
    expect(request.mock.calls.map(([args]) => args.method)).toEqual(['ledgerApi', 'ledgerApi']);
    expect(owner.getSession()?.id).toBe('native-fixture');
    expect(changed).not.toHaveBeenCalled();
  });

  it('still re-probes a status change that reports another network', async () => {
    const { owner, source, provider, request, changed, setStatus } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    request.mockClear();
    changed.mockClear();
    setStatus({ connection: { isConnected: true }, network: { networkId: 'canton:da-mainnet' } });
    provider.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-mainnet' } });
    await vi.waitFor(() => expect(owner.getSession()?.identity.network).toBe('canton:da-mainnet'));
    expect(request.mock.calls.map(([args]) => args.method)).toContain('getPrimaryAccount');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another session user', { session: { userId: 'bob' } }],
    ['another party', { session: { userId: 'alice', partyId: 'party::bob' } }],
  ])('re-probes a status change that reports %s on the same network', async (_name, change) => {
    const { owner, source, provider, request, changed, setStatus, setAccount } = fixture();
    const status = { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
    setStatus({ ...status, session: { userId: 'alice' } });
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    request.mockClear();
    changed.mockClear();
    setAccount({ partyId: 'party::bob', networkId: 'canton:da-devnet', publicKey: 'bob-key' });
    setStatus({ ...status, ...change });
    provider.emit('statusChanged', { ...status, ...change });
    await vi.waitFor(() => expect(owner.getSession()?.identity.account.partyId).toBe('party::bob'));
    expect(request.mock.calls.map(([args]) => args.method)).toContain('getPrimaryAccount');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('re-probes a user switch even when status() names no user', async () => {
    const { owner, source, provider, request, changed, setAccount } = fixture();
    const status = { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    request.mockClear();
    changed.mockClear();
    provider.emit('statusChanged', { ...status, session: { userId: 'alice' } });
    await Promise.resolve();
    expect(request).not.toHaveBeenCalled();
    setAccount({ partyId: 'party::bob', networkId: 'canton:da-devnet', publicKey: 'bob-key' });
    provider.emit('statusChanged', { ...status, session: { userId: 'bob' } });
    await vi.waitFor(() => expect(owner.getSession()?.identity.account.partyId).toBe('party::bob'));
    expect(changed).toHaveBeenCalledTimes(1);
    request.mockClear();
    provider.emit('statusChanged', { connection: { isConnected: true, isNetworkConnected: false }, session: { userId: 'bob' } });
    await Promise.resolve();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not re-probe a link report for the same session user', async () => {
    const { owner, source, provider, request, changed, setStatus } = fixture();
    const status = { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' }, session: { userId: 'alice' } };
    setStatus(status);
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    request.mockClear();
    changed.mockClear();
    provider.emit('statusChanged', { ...status, connection: { isConnected: true, isNetworkConnected: false } });
    await Promise.resolve();
    expect(request).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('still invalidates isConnected: false reported at the top level', async () => {
    const { owner, source, provider } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    provider.emit('statusChanged', { isConnected: false, isNetworkConnected: false });
    expect(owner.getSession()).toBeNull();
  });

  it('blocks signing while an account-change probe is pending and rejects a retired provider reference', async () => {
    const { owner, source, request, provider } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    const heldProvider = owner.getProvider();
    const account = deferred<unknown>();
    request.mockReturnValueOnce(account.promise);
    provider.emit('accountsChanged', [{ partyId: 'party::bob' }]);
    await expect(
      heldProvider.request({ method: 'signMessage', params: { message: 'test' } })
    ).rejects.toThrow(/being refreshed/);
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'signMessage' }));
    account.resolve({ partyId: 'party::bob', networkId: 'canton:da-devnet' });
    await vi.waitFor(() => expect(owner.getSession()?.identity.account.partyId).toBe('party::bob'));
    await owner.disconnect();
    await expect(heldProvider.request({ method: 'signMessage' })).rejects.toThrow(
      /no longer active/
    );
  });

  it('bounds an unresponsive silent restore without opening another connect request', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    owner.destroy();
    source.restore = vi.fn(() => new Promise(() => {}));
    const restored = new NativeConnectionOwner();
    owners.push(restored);
    await restored.prepare('native-fixture', source, 'devnet');
    request.mockClear();
    vi.useFakeTimers();
    try {
      const restore = restored.restore();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await restore).toBeNull();
      expect(restored.busy).toBe(false);
      expect(request).not.toHaveBeenCalledWith({ method: 'connect' });
    } finally {
      vi.useRealTimers();
    }
  });
});


const authLosses = [
  { code: 401 }, { code: 403 }, { code: 4100 }, { code: 4900 },
  { error: { code: 4100, message: 'Unauthorized' } },
];
function rejectStatus(request: ReturnType<typeof fixture>['request'], error: unknown) {
  const original = request.getMockImplementation()!;
  request.mockImplementation(async args => {
    if (args.method === 'status') throw error;
    return original(args);
  });
}

describe('explicit native authentication loss', () => {
  it('does not trust an account when the live status explicitly returns false', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    request.mockResolvedValueOnce(true).mockResolvedValueOnce({ partyId: 'party::alice' }).mockResolvedValueOnce(false);
    await expect(owner.connect('native-fixture')).rejects.toThrow(/no longer active/);
    expect(owner.getSession()).toBeNull();
  });

  it.each([false, { connection: { isConnected: false } }, { error: { code: 4100 } }])(
    'does not invalidate a new same-wallet connection when an old probe returns %j',
    async (result) => {
      const { owner, source, request, listeners } = fixture();
      await owner.prepare('native-fixture', source, 'devnet');
      await owner.connect('native-fixture');
      const oldProvider = owner.getProvider();
      const oldStatusListener = [...listeners.get('statusChanged')!][0];
      const status = deferred<unknown>();
      request.mockReturnValueOnce(status.promise);
      const oldProbe = oldProvider.request({ method: 'status' }).catch(error => error);

      await owner.disconnect();
      await owner.prepare('native-fixture', source, 'devnet');
      await owner.connect('native-fixture');
      const activeProvider = owner.getProvider();
      expect(activeProvider).not.toBe(oldProvider);

      oldStatusListener({ isConnected: false });
      status.resolve(result && 'error' in result ? Promise.reject(result) : result);
      await expect(oldProbe).resolves.toEqual(result);
      expect(owner.getProvider()).toBe(activeProvider);
      expect(owner.getSession()?.id).toBe('native-fixture');
    },
  );

  it.each(authLosses)('does not commit a cached account after an unauthorized status: %j', async error => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    rejectStatus(request, error);
    await expect(owner.connect('native-fixture')).rejects.toMatchObject(error);
    expect(owner.getSession()).toBeNull();
    expect(request.mock.calls.map(([args]) => args.method)).toEqual(['connect', 'getPrimaryAccount', 'status']);
  });
  it.each(authLosses)('does not restore a cached account after explicit authentication loss: %j', async error => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    owner.destroy();
    const restored = new NativeConnectionOwner(); owners.push(restored);
    await restored.prepare('native-fixture', source, 'devnet');
    rejectStatus(request, error);
    expect(await restored.restore({ id: 'native-fixture', partyId: 'party::alice', network: 'devnet' })).toBeNull();
    expect(restored.getSession()).toBeNull();
  });
  it.each(authLosses)('invalidates identity revalidation after an explicit status refusal: %j', async error => {
    const { owner, source, request, changed } = fixture();
    await owner.prepare('native-fixture', source, 'devnet'); await owner.connect('native-fixture');
    rejectStatus(request, error);
    await expect(owner.validateIdentity('native-fixture', 'party::alice', 'devnet')).rejects.toThrow(/no longer active/);
    expect(owner.getSession()).toBeNull(); expect(changed).toHaveBeenCalledWith('native-fixture', null);
  });
  it.each([{ code: 4900 }, { error: { code: 4900 } }])('retires a provider after explicit disconnection without replaying its write: %j', async error => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet'); await owner.connect('native-fixture');
    const provider = owner.getProvider(); request.mockClear(); request.mockRejectedValueOnce(error);
    await expect(provider.request({ method: 'prepareExecute', params: { commandId: 'original-command' } })).rejects.toMatchObject(error);
    expect(owner.getSession()).toBeNull();
    await expect(provider.request({ method: 'prepareExecute', params: { commandId: 'original-command' } })).rejects.toThrow(/no longer active/);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each(authLosses.filter(error => error.code !== 4900))('keeps a healthy session after a method-scoped ledger denial: %j', async error => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet'); await owner.connect('native-fixture');
    const provider = owner.getProvider(); request.mockRejectedValueOnce(error);
    await expect(provider.request({ method: 'ledgerApi' })).rejects.toMatchObject(error);
    expect(owner.getSession()).not.toBeNull();
    await expect(provider.request({ method: 'status' })).resolves.toMatchObject({ connection: { isConnected: true } });
  });
  it.each(authLosses)('invalidates a direct status probe on explicit authentication loss: %j', async error => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet'); await owner.connect('native-fixture');
    const provider = owner.getProvider(); request.mockRejectedValueOnce(error);
    await expect(provider.request({ method: 'status' })).rejects.toMatchObject(error);
    expect(owner.getSession()).toBeNull();
  });
  it.each([{ code: -32601 }, { code: 4200 }, new Error('Status unavailable')])('retains account-only compatibility for a missing optional status: %j', async error => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet'); rejectStatus(request, error);
    await expect(owner.connect('native-fixture')).resolves.toMatchObject({ account: { partyId: 'party::alice' } });
  });
});

describe('a second DiscoveryClient on the page', () => {
  const HINT = 'splice_discovery_client_session';
  const foreign = JSON.stringify({ providerId: 'https://gateway.example/api' });

  it('restores PartyLayer\'s wallet after another client overwrote the shared hint, and leaves that hint alone', async () => {
    const { owner, source } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    owner.destroy();
    localStorage.setItem(HINT, foreign);
    const restored = new NativeConnectionOwner();
    owners.push(restored);
    await restored.prepare('native-fixture', source, 'devnet');
    expect(
      await restored.restore({ id: 'native-fixture', partyId: 'party::alice', network: 'devnet' })
    ).toMatchObject({ id: 'native-fixture' });
    await expect(restored.getProvider('native-fixture').request({ method: 'status' })).resolves.toMatchObject({
      connection: { isConnected: true },
    });
    await restored.disconnect();
    expect(restored.getSession()).toBeNull();
    expect(localStorage.getItem(HINT)).toBe(foreign);
  });

  it('clears the hint naming the wallet the user disconnected, as the reference SDK does', async () => {
    const { owner, source } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    await owner.connect('native-fixture');
    // The official client's connect() wrote the hint for this wallet.
    expect(JSON.parse(localStorage.getItem(HINT)!)).toEqual({ providerId: 'native-fixture' });
    await owner.disconnect();
    expect(localStorage.getItem(HINT)).toBeNull();
  });

  it('does not clear another client\'s hint when a restore finds no session', async () => {
    const { owner, source } = fixture();
    source.restore = vi.fn(async () => null);
    localStorage.setItem(HINT, foreign);
    await owner.prepare('native-fixture', source, 'devnet');
    expect(await owner.restore({ id: 'native-fixture', partyId: 'party::alice', network: 'devnet' })).toBeNull();
    expect(localStorage.getItem(HINT)).toBe(foreign);
  });

  it('does not restore from the shared hint without PartyLayer\'s own saved wallet', async () => {
    const { owner, source } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    localStorage.setItem(HINT, JSON.stringify({ providerId: 'native-fixture' }));
    expect(await owner.restore()).toBeNull();
    expect(source.restore).not.toHaveBeenCalled();
  });
});

describe('switching native wallets', () => {
  function second() {
    const other = fixture();
    return { ...other, source: { ...other.source, providerId: 'native-other' } };
  }

  it('keeps wallet A connected when the switch to B is refused', async () => {
    const a = fixture();
    const b = second();
    const owner = a.owner;
    await owner.prepare('native-fixture', a.source, 'devnet');
    await owner.prepare('native-other', b.source, 'devnet');
    await owner.connect('native-fixture');
    b.request.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(owner.connect('native-other')).rejects.toMatchObject({ code: 4001 });
    expect(owner.getSession()?.id).toBe('native-fixture');
    expect(a.changed).not.toHaveBeenCalledWith('native-fixture', null);
    expect(a.source.teardown).not.toHaveBeenCalled();
    expect(owner.isPrepared('native-other')).toBe(true);
    await expect(owner.getProvider('native-fixture').request({ method: 'status' })).resolves.toBeTruthy();
  });

  it('ends wallet A in the background once B connects', async () => {
    const a = fixture();
    const b = second();
    const owner = a.owner;
    await owner.prepare('native-fixture', a.source, 'devnet');
    await owner.prepare('native-other', b.source, 'devnet');
    await owner.connect('native-fixture');
    a.request.mockImplementation(async () => new Promise(() => {}));
    await owner.connect('native-other');
    expect(owner.getSession()?.id).toBe('native-other');
    expect(a.changed).toHaveBeenCalledWith('native-fixture', null, 'switched');
    await vi.waitFor(() => expect(a.request).toHaveBeenCalledWith({ method: 'disconnect' }));
  });
});

describe('releasing a hosted wallet session on retirement', () => {
  function withRelease(base: ReturnType<typeof fixture>, providerId: string) {
    const order: string[] = [];
    const release = vi.fn(() => { order.push(`release:${providerId}`); });
    const source = {
      ...base.source, providerId, release,
      teardown: vi.fn(() => { order.push(`teardown:${providerId}`); }),
    };
    return { ...base, source, release, order };
  }

  it('releases only the retired wallet, before its teardown, when a switch succeeds', async () => {
    const a = withRelease(fixture(), 'native-fixture');
    const b = withRelease(fixture(), 'native-other');
    const owner = a.owner;
    await owner.prepare('native-fixture', a.source, 'devnet');
    await owner.prepare('native-other', b.source, 'devnet');
    await owner.connect('native-fixture');
    await owner.connect('native-other');
    await vi.waitFor(() => expect(a.release).toHaveBeenCalledTimes(1));
    expect(a.order.indexOf('release:native-fixture')).toBeLessThan(a.order.indexOf('teardown:native-fixture'));
    expect(b.release).not.toHaveBeenCalled();
  });

  it('releases the wallet on owner.release(), and survives a throwing release', async () => {
    const a = withRelease(fixture(), 'native-fixture');
    a.release.mockImplementation(() => { throw new Error('storage unavailable'); });
    await a.owner.prepare('native-fixture', a.source, 'devnet');
    await a.owner.connect('native-fixture');
    a.owner.release();
    await vi.waitFor(() => expect(a.source.teardown).toHaveBeenCalled());
    expect(a.release).toHaveBeenCalledTimes(1);
    expect(a.owner.getSession()).toBeNull();
  });

  it('does not release the connected wallet when a switch is refused', async () => {
    const a = withRelease(fixture(), 'native-fixture');
    const b = withRelease(fixture(), 'native-other');
    const owner = a.owner;
    await owner.prepare('native-fixture', a.source, 'devnet');
    await owner.prepare('native-other', b.source, 'devnet');
    await owner.connect('native-fixture');
    b.request.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(owner.connect('native-other')).rejects.toMatchObject({ code: 4001 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(a.release).not.toHaveBeenCalled();
  });
});

describe('waiting for the owner to settle', () => {
  it('idle() resolves only after a running connect settles, and release then succeeds', async () => {
    const a = fixture();
    const owner = a.owner;
    await owner.prepare('native-fixture', a.source, 'devnet');
    const approval = deferred<unknown>();
    a.request.mockImplementationOnce(async () => approval.promise);
    const connecting = owner.connect('native-fixture');
    expect(() => owner.release()).toThrow('already in progress');
    let idle = false;
    const waiting = owner.idle().then(() => { idle = true; });
    await Promise.resolve();
    expect(idle).toBe(false);
    approval.resolve({ isConnected: true });
    await connecting;
    await waiting;
    expect(owner.busy).toBe(false);
    owner.release();
    expect(owner.getSession()).toBeNull();
  });
});

describe('loading the official discovery client', () => {
  it('retries the load after one failed attempt instead of failing every later connect', async () => {
    const discovery = await import('@canton-network/core-wallet-discovery');
    const create = vi
      .spyOn(discovery.DiscoveryClient, 'create')
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
    try {
      const { owner, source } = fixture();
      await expect(owner.prepare('native-fixture', source, 'devnet')).rejects.toThrow(
        /Failed to fetch/
      );
      await owner.prepare('native-fixture', source, 'devnet');
      expect(create).toHaveBeenCalledTimes(2);
      expect(await owner.connect('native-fixture')).toMatchObject({
        account: { partyId: 'party::alice' },
      });
    } finally {
      create.mockRestore();
    }
  });
});

describe('an aborted connect followed at once by another', () => {
  it('frees the owner synchronously, and the aborted attempt never tears down the retry of the same wallet', async () => {
    const { owner, source, request } = fixture();
    await owner.prepare('native-fixture', source, 'devnet');
    request.mockReturnValueOnce(new Promise(() => {}));
    const pick = new AbortController();
    const first = owner.connect('native-fixture', pick.signal).catch((error: unknown) => error);
    pick.abort();
    expect(owner.busy).toBe(false);
    const teardowns = vi.mocked(source.teardown!).mock.calls.length;
    const second = owner.connect('native-fixture');
    expect(await first).toBeInstanceOf(Error);
    expect(vi.mocked(source.teardown!).mock.calls.length).toBe(teardowns);
    expect(await second).toMatchObject({ account: { partyId: 'party::alice' } });
    expect(owner.getSession()?.id).toBe('native-fixture');
  });
});
