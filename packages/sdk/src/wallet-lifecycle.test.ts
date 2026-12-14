// @vitest-environment jsdom
/**
 * Session lifecycle shared by every wallet: the user gesture survives every
 * reconnect, a wallet switch keeps the previous wallet until the new one is
 * connected, overlapping calls cannot leave a dead session, and the active
 * adapter's own events reach the application.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  toPartyId,
  toWalletId,
  RegistryVerificationFailedError,
  TransportError,
  WalletNotFoundError,
  type AdapterConnectResult,
  type AdapterContext,
  type CapabilityKey,
  type CIP0103Provider,
  type OfficialProviderAdapter,
  type Session,
  type WalletAdapter,
} from '@partylayer/core';
import type { WalletRegistryV1 } from '@partylayer/registry-client';
import { createPartyLayer } from './client';
import { GenericDiscoveryAdapter } from './discovery-adapter';

const clients: { destroy(): void }[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  vi.restoreAllMocks();
  localStorage.clear();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
// Canton update ids: `1220` followed by 64 hex digits.
const UPDATE_1 = '1220abababababababababababababababababababababababababababababababab';
const UPDATE_2 = '1220cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd';
const UPDATE_3 = '1220c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3';
const UPDATE_4 = '1220d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4';

function popupWallet(id: string, party = `party::${id}`) {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const request = vi.fn(async ({ method }: { method: string }): Promise<unknown> => {
    if (method === 'connect') return { isConnected: true };
    if (method === 'getPrimaryAccount') return { partyId: party, networkId: 'canton:da-devnet' };
    if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
    return null;
  });
  const provider: CIP0103Provider = {
    request: request as CIP0103Provider['request'],
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener as (payload: unknown) => void);
      listeners.set(event, set);
      return provider;
    },
    emit: () => false,
    removeListener: (event, listener) => {
      listeners.get(event)?.delete(listener as (payload: unknown) => void);
      return provider;
    },
  };
  const official = {
    providerId: id,
    name: id,
    type: 'browser',
    detect: vi.fn(async () => true),
    provider: vi.fn(() => provider),
    teardown: vi.fn(),
  } as OfficialProviderAdapter & { provider: ReturnType<typeof vi.fn>; teardown: ReturnType<typeof vi.fn> };
  return { official, request };
}

const connectCalls = (request: ReturnType<typeof vi.fn>) =>
  request.mock.calls.filter(([args]) => (args as { method: string }).method === 'connect').length;

const registry = (wallets: unknown[], sequence = 1): WalletRegistryV1 => ({
  metadata: { registryVersion: '1.0.0', schemaVersion: '1.0.0', publishedAt: '2026-01-01T00:00:00.000Z', channel: 'stable', sequence },
  wallets,
} as unknown as WalletRegistryV1);

function makeClient(adapters: unknown[]) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'lifecycle', origin: 'https://dapp.example' },
    adapters: adapters as never,
    discovery: { announce: false },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry([]));
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  return client;
}

class PlainAdapter implements WalletAdapter {
  readonly walletId;
  readonly name;
  readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  dispose = vi.fn();
  disconnect = vi.fn(async () => {});
  connect = vi.fn(async (_ctx: AdapterContext, _options?: { signal?: AbortSignal }): Promise<AdapterConnectResult> => ({
    partyId: toPartyId(`party::${String(this.walletId)}`),
    session: { walletId: this.walletId },
    capabilities: this.getCapabilities(),
  }));
  submitTransaction = vi.fn(async (): Promise<never> => { throw new Error('not configured'); });
  ledgerApi = vi.fn(async (): Promise<{ response: string }> => ({ response: '{}' }));
  constructor(id: string) {
    this.walletId = toWalletId(id);
    this.name = id;
  }
  getCapabilities(): CapabilityKey[] { return ['connect', 'disconnect', 'submitTransaction', 'ledgerApi', 'events']; }
  async detectInstalled() { return { installed: true }; }
  on(event: string, handler: (payload: unknown) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(handler);
    this.listeners.set(event, set);
    return () => set.delete(handler);
  }
  fire(event: string, payload: unknown): void {
    this.listeners.get(event)?.forEach((handler) => handler(payload));
  }
}

describe('popup wallets keep the user gesture on every click', () => {
  it('opens the wallet synchronously after a disconnect', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    await client.disconnect();
    await flush();

    const before = connectCalls(a.request);
    const connection = client.connect({ walletId: toWalletId('alpha') });
    expect(connectCalls(a.request)).toBe(before + 1);
    await connection;
  });

  it('opens the wallet synchronously after a refused connect', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    await client.prewarm();
    a.request.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(client.connect({ walletId: toWalletId('alpha') })).rejects.toMatchObject({ code: 'USER_REJECTED' });
    await flush();

    const before = connectCalls(a.request);
    const connection = client.connect({ walletId: toWalletId('alpha') });
    expect(connectCalls(a.request)).toBe(before + 1);
    await expect(connection).resolves.toMatchObject({ walletId: 'alpha' });
  });

  it('opens wallet B synchronously after wallet A was refused', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    const client = makeClient([a.official, b.official]);
    await client.prewarm();
    a.request.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(client.connect({ walletId: toWalletId('alpha') })).rejects.toMatchObject({ code: 'USER_REJECTED' });
    await flush();

    const connection = client.connect({ walletId: toWalletId('beta') });
    expect(connectCalls(b.request)).toBe(1);
    await connection;
  });

  it('opens wallet B synchronously while wallet A is connected', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    const client = makeClient([a.official, b.official]);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    await flush();

    const connection = client.connect({ walletId: toWalletId('beta') });
    expect(connectCalls(b.request)).toBe(1);
    await connection;
  });

  it('keeps the prepared connection when a registry refresh changes only an icon', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    const entry = { id: 'alpha', name: 'Alpha', icon: 'https://cdn.example/a.png', supportedNetworks: ['devnet'], capabilities: {}, adapter: { type: 'x' } };
    await client.prewarm();
    const getRegistry = vi.mocked(client.registryClient.getRegistry);
    getRegistry.mockClear();
    const update = (client as unknown as { onRegistryUpdate(p: WalletRegistryV1, c: WalletRegistryV1): void });
    update.onRegistryUpdate(registry([entry], 1), registry([{ ...entry, icon: 'https://cdn.example/a2.png' }], 2));

    const connection = client.connect({ walletId: toWalletId('alpha') });
    expect(connectCalls(a.request)).toBe(1);
    expect(getRegistry).not.toHaveBeenCalled();
    await connection;
  });

  it('falls back to the normal path, then re-prepares, after a connection-relevant registry change', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    const entry = { id: 'alpha', name: 'Alpha', supportedNetworks: ['devnet'], capabilities: {}, adapter: { type: 'x' } };
    await client.prewarm();
    const update = (client as unknown as { onRegistryUpdate(p: WalletRegistryV1, c: WalletRegistryV1): void });
    update.onRegistryUpdate(registry([entry], 1), registry([{ ...entry, originAllowlist: ['https://dapp.example'] }], 2));
    await vi.waitFor(async () => {
      await flush();
      const connection = client.connect({ walletId: toWalletId('alpha') });
      const opened = connectCalls(a.request) === 1;
      await connection;
      await client.disconnect();
      a.request.mockClear();
      expect(opened).toBe(true);
    });
  });

  it('does not fail the click when a prepared adapter was replaced', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    await client.prewarm();
    client.registerAdapter(new GenericDiscoveryAdapter({ official: popupWallet('alpha').official }));
    await expect(client.connect({ walletId: toWalletId('alpha') })).resolves.toMatchObject({ walletId: 'alpha' });
  });

  it('rejects a refused connect at once even when re-preparing the wallet stalls', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    await client.prewarm();
    vi.spyOn(GenericDiscoveryAdapter.prototype, 'prepareNativeConnection').mockReturnValue(new Promise(() => {}));
    a.request.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    const outcome = await Promise.race([
      client.connect({ walletId: toWalletId('alpha') }).then(() => 'connected', () => 'rejected'),
      new Promise((resolve) => setTimeout(() => resolve('held'), 200)),
    ]);
    expect(outcome).toBe('rejected');
  });
});

describe('switching wallets', () => {
  it('keeps native wallet A connected when the switch to B is refused', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    const client = makeClient([a.official, b.official]);
    await client.prewarm();
    const sessionA = await client.connect({ walletId: toWalletId('alpha') });
    const disconnected = vi.fn();
    client.on('session:disconnected', disconnected);
    b.request.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(client.connect({ walletId: toWalletId('beta') })).rejects.toMatchObject({ code: 'USER_REJECTED' });

    expect(disconnected).not.toHaveBeenCalled();
    expect((await client.getActiveSession())?.sessionId).toBe(sessionA.sessionId);
    expect(a.official.teardown).not.toHaveBeenCalled();
    await expect(client.ledgerApi({ requestMethod: 'GET', resource: '/v2/version' }).catch((e) => e.code))
      .resolves.not.toBe('SESSION_EXPIRED');
  });

  it('ends native wallet A once B connects, without waiting for it', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    const client = makeClient([a.official, b.official]);
    await client.prewarm();
    const sessionA = await client.connect({ walletId: toWalletId('alpha') });
    const events: string[] = [];
    client.on('session:disconnected', (e) => events.push(`disconnected:${String(e.sessionId)}`));
    client.on('session:connected', (e) => events.push(`connected:${String(e.session.walletId)}`));
    a.request.mockImplementation(async ({ method }) => (method === 'disconnect' ? new Promise(() => {}) : null));
    const sessionB = await client.connect({ walletId: toWalletId('beta') });

    expect(events).toEqual([`disconnected:${String(sessionA.sessionId)}`, 'connected:beta']);
    expect(sessionB.walletId).toBe('beta');
    expect(a.request).toHaveBeenCalledWith({ method: 'disconnect' });
  });

  it('disconnects proprietary wallet A only after B connects, and keeps it when B is cancelled', async () => {
    const a = new PlainAdapter('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a, b]);
    const sessionA = await client.connect({ walletId: toWalletId('alpha') });
    b.connect.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(client.connect({ walletId: toWalletId('beta') })).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(a.disconnect).not.toHaveBeenCalled();
    expect((await client.getActiveSession())?.sessionId).toBe(sessionA.sessionId);

    const events: string[] = [];
    client.on('session:disconnected', (e) => events.push(`disconnected:${String(e.sessionId)}`));
    client.on('session:connected', (e) => events.push(`connected:${String(e.session.walletId)}`));
    a.disconnect.mockReturnValue(new Promise(() => {}));
    await client.connect({ walletId: toWalletId('beta') });
    expect(events).toEqual([`disconnected:${String(sessionA.sessionId)}`, 'connected:beta']);
    expect(a.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('the receipt rule for every adapter', () => {
  it.each([
    ['a UUID', '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'],
    ['an opaque value', 'upd-42'],
  ])('keeps %s out of updateId and txId, and reports submitted', async (_label, reported) => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.submitTransaction.mockResolvedValueOnce({
      submittedAt: 1, commandId: 'cmd-5', updateId: reported, completionOffset: 3, transactionHash: 'wallet-hash',
    } as never);
    const receipt = await client.submitTransaction({ signedTx: {} });

    expect(receipt).not.toHaveProperty('updateId');
    expect(receipt).not.toHaveProperty('completionOffset');
    expect(receipt).toMatchObject({ commandId: 'cmd-5', transactionHash: 'wallet-hash' });
    // A UUID is a command acknowledgement; any other value stays visible as opaque.
    if (reported.startsWith('upd')) expect(receipt).toMatchObject({ reportedUpdateId: reported });
    else expect(receipt).not.toHaveProperty('reportedUpdateId');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ status: 'submitted', commandId: 'cmd-5' });
    expect(statuses[0]).not.toHaveProperty('updateId');
    expect(statuses[0]).not.toHaveProperty('txId');
  });

  it('reports a Canton update id named only as transactionHash as committed', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.submitTransaction.mockResolvedValueOnce({ submittedAt: 1, commandId: 'cmd-6', transactionHash: UPDATE_3 } as never);
    const receipt = await client.submitTransaction({ signedTx: {} });
    expect(receipt).toMatchObject({ updateId: UPDATE_3, transactionHash: UPDATE_3 });
    expect(statuses).toEqual([expect.objectContaining({ status: 'committed', updateId: UPDATE_3, txId: UPDATE_3 })]);
  });

  it('keeps a non-Canton id out of a wallet event', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.fire('txStatus', { status: 'committed', commandId: 'cmd-7', txId: 'upd-7', updateId: 'upd-7', completionOffset: 1 });
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).not.toHaveProperty('updateId');
    expect(statuses[0]).not.toHaveProperty('txId');
  });

  it('reports a refusal before submission as rejected, once', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.submitTransaction.mockImplementationOnce(async () => {
      a.fire('txStatus', { status: 'rejected', commandId: 'cmd-8' });
      throw Object.assign(new Error('User rejected'), { code: 4001, details: { commandId: 'cmd-8' } });
    });
    await expect(client.submitTransaction({ signedTx: {} }, { requestCommandId: 'req-8' }))
      .rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(statuses.map((e) => e.status)).toEqual(['rejected']);

    a.submitTransaction.mockRejectedValueOnce(Object.assign(new Error('User rejected'), { code: 4001 }));
    await expect(client.submitTransaction({ signedTx: {} }, { requestCommandId: 'req-9' }))
      .rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(statuses[1]).toMatchObject({ status: 'rejected', requestCommandId: 'req-9' });
  });
});

describe('a wallet switch ends the previous session with reason switched', () => {
  it('for a proprietary previous wallet', async () => {
    const a = new PlainAdapter('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a, b]);
    const sessionA = await client.connect({ walletId: toWalletId('alpha') });
    const disconnected = vi.fn();
    client.on('session:disconnected', disconnected);
    await client.connect({ walletId: toWalletId('beta') });
    expect(disconnected).toHaveBeenCalledWith(expect.objectContaining({ sessionId: sessionA.sessionId, reason: 'switched' }));
  });

  it.each(['native', 'proprietary'])('for a native previous wallet switching to a %s one', async (kind) => {
    const a = popupWallet('alpha');
    const b = kind === 'native' ? popupWallet('beta').official : new PlainAdapter('beta');
    const client = makeClient([a.official, b]);
    await client.prewarm();
    const sessionA = await client.connect({ walletId: toWalletId('alpha') });
    const disconnected = vi.fn();
    client.on('session:disconnected', disconnected);
    await client.connect({ walletId: toWalletId('beta') });
    expect(disconnected).toHaveBeenCalledTimes(1);
    expect(disconnected).toHaveBeenCalledWith(expect.objectContaining({ sessionId: sessionA.sessionId, reason: 'switched' }));
  });

  it('lets a click on another native wallet open it in the same tick once the pending one was aborted', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    a.request.mockImplementation(async ({ method }: { method: string }) =>
      method === 'connect' ? new Promise(() => {}) : null);
    const client = makeClient([a.official, b.official]);
    await client.prewarm();
    const errors: unknown[] = [];
    client.on('error', (event) => errors.push(event));
    const pick = new AbortController();
    const first = client.connect({ walletId: toWalletId('alpha'), signal: pick.signal }).catch((error: unknown) => error);
    expect(connectCalls(a.request)).toBe(1);
    // The picker ends A and starts B inside the same click.
    pick.abort();
    const second = client.connect({ walletId: toWalletId('beta') });
    expect(connectCalls(b.request)).toBe(1); // reached B's wallet with no await
    expect((await second).partyId).toBe('party::beta');
    expect(await first).toMatchObject({ code: 'USER_REJECTED' });
    // No error event: not a busy refusal, not a blocked window, and A's
    // cancellation for the switch is not a failure to show either.
    expect(errors.map((event) => (event as { error: { code: string } }).error.code)).toEqual([]);
    expect((await client.getActiveSession())?.walletId).toBe('beta');
  });

  it('refuses a second native connect while one is still open, with no error event', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    a.request.mockImplementation(async ({ method }: { method: string }) =>
      method === 'connect' ? new Promise(() => {}) : null);
    const client = makeClient([a.official, b.official]);
    await client.prewarm();
    const errors: unknown[] = [];
    client.on('error', (event) => errors.push(event));
    void client.connect({ walletId: toWalletId('alpha') }).catch(() => {});
    await expect(client.connect({ walletId: toWalletId('beta') }))
      .rejects.toMatchObject({ code: 'TRANSPORT_ERROR', details: { busy: true } });
    expect(connectCalls(b.request)).toBe(0);
    expect(errors).toEqual([]);
  });

  it('marks a generic wallet session whose network the wallet did not report', async () => {
    const reported = popupWallet('alpha');
    const silent = popupWallet('beta');
    silent.request.mockImplementation(async ({ method }: { method: string }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'getPrimaryAccount') return { partyId: 'party::beta', networkId: 'canton:unknown' };
      if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:unknown' } };
      return null;
    });
    const client = makeClient([reported.official, silent.official]);
    await client.prewarm();
    expect(await client.connect({ walletId: toWalletId('alpha') })).not.toHaveProperty('networkReported');
    expect(await client.connect({ walletId: toWalletId('beta') })).toMatchObject({ networkReported: false });
  });

  it('reports a strictly refused native switch as a plain end of the previous session, never as a switch', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    b.request.mockImplementation(async ({ method }: { method: string }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'getPrimaryAccount') return { partyId: 'party::beta', networkId: 'canton:da-mainnet' };
      if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-mainnet' } };
      return null;
    });
    const client = createPartyLayer({
      network: 'devnet',
      app: { name: 'lifecycle', origin: 'https://dapp.example' },
      adapters: [a.official, b.official] as never,
      discovery: { announce: false },
      networkEnforcement: 'strict',
    });
    clients.push(client);
    vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry([]));
    vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
    vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
    await client.prewarm();
    const sessionA = await client.connect({ walletId: toWalletId('alpha') });
    const events: unknown[] = [];
    client.on('session:disconnected', (event) => events.push(event));
    client.on('session:connected', (event) => events.push(event));
    await expect(client.connect({ walletId: toWalletId('beta') })).rejects.toMatchObject({ code: 'NETWORK_MISMATCH' });
    expect(events).toEqual([{ type: 'session:disconnected', sessionId: sessionA.sessionId }]);
    expect(await client.getActiveSession()).toBeNull();
  });

  it('carries reason disconnect, never switched, when the application disconnects', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const disconnected = vi.fn();
    client.on('session:disconnected', disconnected);
    await client.disconnect();
    expect(disconnected.mock.calls[0][0]).toMatchObject({ reason: 'disconnect' });
  });
});

describe('retiring a replaced registry adapter during a switch', () => {
  it('disposes the previous wallet only after its switch disconnect was sent', async () => {
    const a = new PlainAdapter('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a, b]);
    await client.connect({ walletId: toWalletId('alpha') });
    // Make A a client-built registry adapter whose registry entry changed.
    const internals = client as unknown as {
      ownedAdapters: Set<unknown>; registryManagedIds: Set<unknown>; staleRegistryAdapters: Set<unknown>;
      retireStaleRegistryAdapters(): void;
    };
    internals.ownedAdapters.add(a);
    internals.registryManagedIds.add(a.walletId);
    internals.staleRegistryAdapters.add(a.walletId);
    const order: string[] = [];
    a.disconnect.mockImplementation(async () => { order.push('disconnect'); });
    a.dispose.mockImplementation(() => { order.push('dispose'); });
    // A registry update lands while the switch is being announced.
    client.on('session:disconnected', () => internals.retireStaleRegistryAdapters());
    await client.connect({ walletId: toWalletId('beta') });
    await flush();

    expect(order).toEqual(['disconnect', 'dispose']);
  });
});

describe('background re-warm', () => {
  it('prepares wallets in parallel, so a stalled probe does not hold the others', async () => {
    const a = popupWallet('alpha');
    const b = popupWallet('beta');
    const client = makeClient([a.official, b.official]);
    // Alpha's lookup never answers.
    vi.mocked(client.registryClient.getWalletEntry).mockImplementation(async (id: string) => {
      if (id === 'alpha') return new Promise<never>(() => {});
      throw new WalletNotFoundError(id);
    });
    void client.prewarm();
    const plans = (client as unknown as { warmPlans: Map<string, unknown> }).warmPlans;
    await vi.waitFor(() => expect(plans.has('beta')).toBe(true));
    expect(plans.has('alpha')).toBe(false);
  });

  it('reads the registry without revalidating it over the network', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    await client.prewarm();
    const entry = vi.mocked(client.registryClient.getWalletEntry);
    expect(entry).toHaveBeenCalled();
    for (const call of entry.mock.calls) expect(call[1]).toEqual({ revalidate: false });
  });
});

describe('tx:status across retries and without a ledger id', () => {
  it('reports the outcome of a resubmission that reuses a rejected command id', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    const signedTx = { commandId: 'cmd-retry' };
    a.submitTransaction.mockRejectedValueOnce(
      Object.assign(new Error('User rejected'), { code: 4001, details: { commandId: 'cmd-retry' } }));
    await expect(client.submitTransaction({ signedTx }, { requestCommandId: 'cmd-retry' })).rejects.toBeTruthy();
    a.submitTransaction.mockResolvedValueOnce({
      submittedAt: 1, commandId: 'cmd-retry', updateId: UPDATE_4, completionOffset: 2, transactionHash: UPDATE_4,
    } as never);
    await client.submitTransaction({ signedTx }, { requestCommandId: 'cmd-retry' });
    expect(statuses.map((e) => e.status)).toEqual(['rejected', 'committed']);
  });

  it('reports a transfer without a Canton update id as submitted, and its outcome as unknown', async () => {
    const a = new PlainAdapter('alpha') as PlainAdapter & { requestTransfer: ReturnType<typeof vi.fn> };
    a.requestTransfer = vi.fn(async () => ({ commandId: 'cmd-t', updateId: '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f' }));
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    await expect(client.requestTransfer({
      receiver: 'party::bob', amount: '1.0', instrumentId: { admin: 'party::admin', id: 'Amulet' },
    } as never)).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-t' } });
    a.requestTransfer.mockResolvedValueOnce({ commandId: 'cmd-u', updateId: UPDATE_3 });
    await client.requestTransfer({
      receiver: 'party::bob', amount: '1.0', instrumentId: { admin: 'party::admin', id: 'Amulet' },
    } as never);
    expect(statuses).toEqual([
      expect.objectContaining({ status: 'submitted', commandId: 'cmd-t' }),
      expect.objectContaining({ status: 'committed', commandId: 'cmd-u', updateId: UPDATE_3, txId: UPDATE_3 }),
    ]);
    expect(statuses[0]).not.toHaveProperty('txId');
  });

  it.each([
    ['a UUID', { status: 'executed', commandId: 'cmd-e1', payload: { updateId: '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f', completionOffset: 1 } }],
    ['no id', { status: 'executed', commandId: 'cmd-e2' }],
  ])('reports a wallet executed event with %s as submitted', async (_label, event) => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<Record<string, unknown>> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.fire('txStatus', event);
    expect(statuses.map((e) => e.status)).toEqual(['submitted']);
  });
});

describe('releasing a native wallet the client no longer uses', () => {
  type Owner = { release(): void; idle(): Promise<void>; getSession(): { id: string } | null };
  const ownerOf = (client: unknown) => (client as { nativeOwner: Owner }).nativeOwner;

  it('releases native wallet A once the busy owner settles after a switch to a proprietary wallet', async () => {
    const a = popupWallet('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a.official, b]);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    const owner = ownerOf(client);
    const release = vi.spyOn(owner, 'release')
      .mockImplementationOnce(() => { throw new Error('A native wallet operation is already in progress'); });
    await client.connect({ walletId: toWalletId('beta') });
    await flush();
    await flush();

    expect(release).toHaveBeenCalledTimes(2);
    expect(owner.getSession()).toBeNull();
    expect(a.request).toHaveBeenCalledWith({ method: 'disconnect' });
    expect((await client.getActiveSession())?.walletId).toBe('beta');
  });

  it('stops retrying when release fails while the owner is not busy', async () => {
    const a = popupWallet('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a.official, b]);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    const owner = ownerOf(client);
    const release = vi.spyOn(owner, 'release').mockImplementation(() => { throw new Error('broken'); });
    await client.connect({ walletId: toWalletId('beta') });
    for (let i = 0; i < 50; i++) await Promise.resolve();
    // One attempt per trigger (the switch and each release check), then it stops.
    const attempts = release.mock.calls.length;
    expect(attempts).toBeLessThanOrEqual(3);
    for (let i = 0; i < 200; i++) await Promise.resolve();
    expect(release).toHaveBeenCalledTimes(attempts);
  });

  it('keeps native wallet A when it is the active session again once the owner settles', async () => {
    const a = popupWallet('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a.official, b]);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    const owner = ownerOf(client);
    let settle!: () => void;
    vi.spyOn(owner, 'idle').mockReturnValueOnce(new Promise<void>((resolve) => { settle = resolve; }));
    const release = vi.spyOn(owner, 'release')
      .mockImplementationOnce(() => { throw new Error('A native wallet operation is already in progress'); });
    await client.connect({ walletId: toWalletId('beta') });
    // The user switches back to A before the owner settled.
    release.mockClear();
    await client.prewarm();
    const again = await client.connect({ walletId: toWalletId('alpha') });
    release.mockClear();
    settle();
    await flush();
    await flush();

    expect(release).not.toHaveBeenCalled();
    expect(owner.getSession()?.id).toBe('alpha');
    expect((await client.getActiveSession())?.sessionId).toBe(again.sessionId);
  });
});

describe('overlapping disconnect and connect', () => {
  it('does not leave a dead session active when an overlapping connect fails', async () => {
    const a = new PlainAdapter('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a, b]);
    await client.connect({ walletId: toWalletId('alpha') });
    let finish!: () => void;
    a.disconnect.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    const disconnected = vi.fn();
    client.on('session:disconnected', disconnected);
    const disconnecting = client.disconnect();
    b.connect.mockRejectedValueOnce(new Error('wallet unavailable'));
    await expect(client.connect({ walletId: toWalletId('beta') })).rejects.toThrow();
    finish();
    await disconnecting;
    expect(await client.getActiveSession()).toBeNull();
    expect(disconnected).toHaveBeenCalledTimes(1);
  });

  it('disconnect() aborts an in-flight connect for any adapter', async () => {
    const a = new PlainAdapter('alpha');
    let signal: AbortSignal | undefined;
    a.connect.mockImplementationOnce((_ctx, options) => {
      signal = options?.signal;
      return new Promise(() => {});
    });
    const client = makeClient([a]);
    const connection = client.connect({ walletId: toWalletId('alpha') });
    await vi.waitFor(() => expect(signal).toBeDefined());
    await client.disconnect();
    expect(signal!.aborted).toBe(true);
    await expect(connection).rejects.toThrow(/superseded/);
  });

  it('destroy() aborts an in-flight connect and disposes only the adapters the client built', async () => {
    const shared = new PlainAdapter('shared');
    const built: PlainAdapter[] = [];
    class Built extends PlainAdapter {
      constructor() { super('built'); built.push(this); }
    }
    let signal: AbortSignal | undefined;
    shared.connect.mockImplementationOnce((_ctx, options) => {
      signal = options?.signal;
      return new Promise(() => {});
    });
    const client = makeClient([shared, Built]);
    void client.connect({ walletId: toWalletId('shared') }).catch(() => {});
    await vi.waitFor(() => expect(signal).toBeDefined());
    client.destroy();
    expect(signal!.aborted).toBe(true);
    expect(built[0].dispose).toHaveBeenCalledTimes(1);
    expect(shared.dispose).not.toHaveBeenCalled();
  });
});

describe('active adapter events', () => {
  it('re-emits wallet transaction updates as tx:status, only for the active session', async () => {
    const a = new PlainAdapter('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a, b]);
    const statuses: unknown[] = [];
    client.on('tx:status', (e) => statuses.push(e));
    const session = await client.connect({ walletId: toWalletId('alpha') });
    // Loop's shape.
    a.fire('txStatus', { status: 'committed', commandId: 'cmd-1', txId: UPDATE_1, updateId: UPDATE_1, completionOffset: 42 });
    // A CIP-0103 txChanged event as Console reports it.
    a.fire('txStatus', { status: 'executed', commandId: 'cmd-2', payload: { updateId: UPDATE_2, completionOffset: 43 } });
    // A command id is never reported as an update id.
    a.fire('txStatus', { status: 'committed', commandId: 'cmd-3', txId: 'cmd-3' });
    expect(statuses).toEqual([
      expect.objectContaining({ sessionId: session.sessionId, status: 'committed', txId: UPDATE_1, updateId: UPDATE_1, commandId: 'cmd-1', source: 'wallet',
        raw: expect.objectContaining({ tx: { commandId: 'cmd-1', status: 'committed', payload: { updateId: UPDATE_1, completionOffset: 42 } } }) }),
      expect.objectContaining({ status: 'committed', updateId: UPDATE_2, commandId: 'cmd-2' }),
      expect.not.objectContaining({ updateId: expect.anything() }),
    ]);

    await client.connect({ walletId: toWalletId('beta') });
    a.fire('txStatus', { status: 'committed', commandId: 'late', updateId: 'upd-late' });
    expect(statuses).toHaveLength(3);
    b.fire('txStatus', { status: 'pending', commandId: 'cmd-b' });
    expect(statuses).toHaveLength(4);
    await client.disconnect();
    b.fire('txStatus', { status: 'pending', commandId: 'cmd-c' });
    expect(statuses).toHaveLength(4);
    expect(a.listeners.get('txStatus')?.size ?? 0).toBe(0);
    expect(b.listeners.get('txStatus')?.size ?? 0).toBe(0);
  });

  it('reports one failed status per command when the wallet event and the error both report it', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const failed: unknown[] = [];
    client.on('tx:status', (e) => { if (e.status === 'failed') failed.push(e); });
    a.submitTransaction.mockImplementationOnce(async () => {
      a.fire('txStatus', { status: 'failed', commandId: 'cmd-x' });
      throw new TransportError('Command failed', undefined, { transactionStatus: 'failed', commandId: 'cmd-x' });
    });
    await expect(client.submitTransaction({ signedTx: {} }, { requestCommandId: 'dapp-cmd' })).rejects.toThrow('Command failed');
    expect(failed).toHaveLength(1);
    a.submitTransaction.mockImplementationOnce(async () => {
      throw new TransportError('Command failed', undefined, { transactionStatus: 'failed', commandId: 'cmd-y' });
    });
    await expect(client.submitTransaction({ signedTx: {} }, { requestCommandId: 'dapp-cmd-2' })).rejects.toThrow('Command failed');
    expect(failed[1]).toMatchObject({ commandId: 'cmd-y', requestCommandId: 'dapp-cmd-2', raw: { commandId: 'cmd-y' } });
    expect((failed[1] as { raw: Record<string, unknown> }).raw).not.toHaveProperty('requestCommandId');
  });

  it('ends the session when the active adapter reports it expired', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    const session = await client.connect({ walletId: toWalletId('alpha') });
    const expired = vi.fn();
    client.on('session:expired', expired);
    a.fire('sessionExpired', { walletId: 'alpha', partyId: session.partyId, reason: 'ticket expired' });
    expect(expired).toHaveBeenCalledWith(expect.objectContaining({ sessionId: session.sessionId }));
    expect(await client.getActiveSession()).toBeNull();
  });
});

describe('session-bound calls', () => {
  it('rejects a ledger read bound to another session, or answered after a switch', async () => {
    const a = new PlainAdapter('alpha');
    const b = new PlainAdapter('beta');
    const client = makeClient([a, b]);
    const session: Session = await client.connect({ walletId: toWalletId('alpha') });
    await expect(client.ledgerApi({ requestMethod: 'GET', resource: '/v2/version' }, { expectedSessionId: 'other' }))
      .rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(a.ledgerApi).not.toHaveBeenCalled();
    await expect(client.submitTransaction({ signedTx: {} }, { expectedSessionId: 'other' }))
      .rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(a.submitTransaction).not.toHaveBeenCalled();

    let answer!: (value: { response: string }) => void;
    a.ledgerApi.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const read = client.ledgerApi({ requestMethod: 'GET', resource: '/v2/version' }, { expectedSessionId: session.sessionId });
    await client.connect({ walletId: toWalletId('beta') });
    answer({ response: '{"party":"alpha"}' });
    await expect(read).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('ledgerApiJson returns the parsed JSON for every wallet response shape', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    for (const shape of [
      { response: '{"offset":7}' },
      { response: '{"offset":7}', status: 200 },
      { response: JSON.stringify({ response: '{"offset":7}' }) },
      { result: { offset: 7 } },
      { offset: 7 },
    ]) {
      a.ledgerApi.mockResolvedValueOnce(shape as never);
      await expect(client.ledgerApiJson({ requestMethod: 'GET', resource: '/v2/state/ledger-end' })).resolves.toEqual({ offset: 7 });
    }
    a.ledgerApi.mockResolvedValueOnce({ response: 'not json' });
    await expect(client.ledgerApiJson({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))
      .rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
  });
});

describe('restore after reload', () => {
  it('restores a native wallet after another DiscoveryClient rewrote the shared hint', async () => {
    const a = popupWallet('alpha');
    a.official.restore = vi.fn(async () => a.official.provider());
    const first = makeClient([a.official]);
    await first.prewarm();
    const session = await first.connect({ walletId: toWalletId('alpha') });
    await flush();
    first.destroy();
    const foreign = JSON.stringify({ providerId: 'https://gateway.example/api' });
    localStorage.setItem('splice_discovery_client_session', foreign);

    const second = makeClient([a.official]);
    const restored = await second.getActiveSession();
    expect(restored?.sessionId).toBe(session.sessionId);
    expect(localStorage.getItem('splice_discovery_client_session')).toBe(foreign);
  });
});

describe('registry unavailable', () => {
  it('lists and connects an application adapter when the registry was never reachable', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    const offline = new TypeError('Failed to fetch');
    vi.mocked(client.registryClient.getRegistry).mockRejectedValue(offline);
    vi.mocked(client.registryClient.getWallets).mockRejectedValue(offline);
    vi.mocked(client.registryClient.getWalletEntry).mockRejectedValue(offline);
    expect((await client.listWallets()).map((w) => w.walletId)).toEqual(['alpha']);
    await expect(client.connect({ walletId: toWalletId('alpha') })).resolves.toMatchObject({ walletId: 'alpha' });
  });

  it('lists nothing when the catalog failed its signature check, as connect would refuse', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    const tampered = new RegistryVerificationFailedError('signature mismatch');
    vi.mocked(client.registryClient.getWallets).mockRejectedValue(tampered);
    vi.mocked(client.registryClient.getWalletEntry).mockRejectedValue(tampered);
    await expect(client.listWallets()).rejects.toBeInstanceOf(RegistryVerificationFailedError);
    await expect(client.connect({ walletId: toWalletId('alpha') })).rejects.toBeInstanceOf(RegistryVerificationFailedError);
    expect(a.connect).not.toHaveBeenCalled();
  });
});

describe('prewarm and tx:status fields', () => {
  it('prewarm is cheap after the first listing and re-prepares a released wallet', async () => {
    const a = popupWallet('alpha');
    const client = makeClient([a.official]);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    await client.disconnect();
    const getRegistry = vi.mocked(client.registryClient.getRegistry);
    const getWallets = vi.mocked(client.registryClient.getWallets);
    getRegistry.mockClear();
    getWallets.mockClear();
    await Promise.all([client.prewarm(), client.prewarm()]);
    expect(getWallets).not.toHaveBeenCalled();
    const before = connectCalls(a.request);
    const connection = client.connect({ walletId: toWalletId('alpha') });
    expect(connectCalls(a.request)).toBe(before + 1);
    await connection;
  });

  it('puts commandId, updateId and txId = updateId at the top level of a submission status', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: unknown[] = [];
    client.on('tx:status', (e) => statuses.push(e));
    a.submitTransaction.mockResolvedValueOnce({
      submittedAt: 1, commandId: 'cmd-1', updateId: UPDATE_1, completionOffset: 9, transactionHash: UPDATE_1,
    } as never);
    await client.submitTransaction({ signedTx: {} });
    expect(statuses[0]).toMatchObject({ status: 'committed', commandId: 'cmd-1', updateId: UPDATE_1, txId: UPDATE_1 });
  });

  it('reports submitted, not committed, for a receipt without an updateId', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<{ status: string }> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.submitTransaction.mockResolvedValueOnce({ submittedAt: 1, commandId: 'cmd-2' } as never);
    await client.submitTransaction({ signedTx: {} });
    expect(statuses.map((e) => e.status)).toEqual(['submitted']);
  });

  it('ends on committed when the wallet reports committed before the receipt returns', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<{ status: string; commandId?: string }> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.submitTransaction.mockImplementationOnce(async () => {
      a.fire('txStatus', { status: 'committed', commandId: 'cmd-3', txId: UPDATE_3, updateId: UPDATE_3, completionOffset: 5 });
      return { submittedAt: 1, commandId: 'cmd-3' } as never;
    });
    await client.submitTransaction({ signedTx: {} });
    // No non-terminal status may follow the terminal one for the same command.
    expect(statuses.map((e) => e.status)).toEqual(['committed']);
  });

  it('ignores wallet events for a command that already reported a terminal status', async () => {
    const a = new PlainAdapter('alpha');
    const client = makeClient([a]);
    await client.connect({ walletId: toWalletId('alpha') });
    const statuses: Array<{ status: string }> = [];
    client.on('tx:status', (e) => statuses.push(e as never));
    a.submitTransaction.mockResolvedValueOnce({
      submittedAt: 1, commandId: 'cmd-4', updateId: UPDATE_4, completionOffset: 7, transactionHash: UPDATE_4,
    } as never);
    await client.submitTransaction({ signedTx: {} });
    a.fire('txStatus', { status: 'pending', commandId: 'cmd-4' });
    a.fire('txStatus', { status: 'committed', commandId: 'cmd-4', txId: UPDATE_4, updateId: UPDATE_4, completionOffset: 7 });
    expect(statuses.map((e) => e.status)).toEqual(['committed']);
  });
});
