/**
 * Store state across a wallet switch, an application logout made through the
 * client, multi-tab messages that are already applied, and a restore or a
 * reconnect that answers after the user acted.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CIP0103Account, CIP0103Provider } from '@partylayer/core';
import { createSessionStore } from '../store';
import { createMemoryStorage } from '../storage';
import type { BroadcastChannelLike, ChannelFactory } from '../broadcast';
import type { SessionEvent } from '../index';

const acct = (partyId: string): CIP0103Account => ({
  primary: true,
  partyId,
  status: 'allocated' as CIP0103Account['status'],
  hint: 'h',
  publicKey: 'pk',
  namespace: 'ns',
  networkId: 'canton:da-devnet',
  signingProviderId: 'webauthn-prf',
});

function makeHub(): ChannelFactory {
  const instances = new Set<BroadcastChannelLike & { _name: string }>();
  return (name) => {
    const inst: BroadcastChannelLike & { _name: string } = {
      _name: name,
      onmessage: null,
      postMessage(data) {
        for (const other of instances) {
          if (other !== inst && other._name === name && other.onmessage) other.onmessage({ data });
        }
      },
      close() { instances.delete(inst); },
    };
    instances.add(inst);
    return inst;
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** A provider whose `status` answers can be held by the test. */
function mockProvider() {
  const ls = new Map<string, Set<(...a: unknown[]) => void>>();
  let connected = true;
  let party = 'party::a';
  const held: Array<ReturnType<typeof deferred<unknown>>> = [];
  let hold = false;
  const status = () => ({ connection: { isConnected: connected }, network: { networkId: 'canton:da-devnet' } });
  const p = {
    on(e: string, l: (...a: unknown[]) => void) {
      (ls.get(e) ?? ls.set(e, new Set()).get(e)!).add(l);
      return p;
    },
    removeListener(e: string, l: (...a: unknown[]) => void) {
      ls.get(e)?.delete(l);
      return p;
    },
    emit(e: string, ...args: unknown[]) {
      ls.get(e)?.forEach((l) => l(...args));
    },
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === 'status') {
        if (!hold) return status();
        const answer = deferred<unknown>();
        held.push(answer);
        return answer.promise;
      }
      if (method === 'listAccounts') return [acct(party)];
      if (method === 'disconnect') connected = false;
      if (method === 'connect') connected = true;
      return {};
    }),
    setConnected(value: boolean) { connected = value; },
    setParty(value: string) { party = value; },
    holdStatus(value: boolean) { hold = value; },
    /** Answer every held `status` read with the given connection state. */
    release(isConnected: boolean) {
      for (const answer of held.splice(0)) {
        answer.resolve({ connection: { isConnected }, network: { networkId: 'canton:da-devnet' } });
      }
    },
    heldCount: () => held.length,
  };
  return p;
}

type Mock = ReturnType<typeof mockProvider>;
const make = (p: Mock, opts: Parameters<typeof createSessionStore>[1] = {}) =>
  createSessionStore(p as unknown as CIP0103Provider, opts);

async function establish(store: ReturnType<typeof createSessionStore>, p: Mock) {
  await store.connect();
  p.emit('accountsChanged', [acct('party::a')]);
  p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
}

function statuses(store: ReturnType<typeof createSessionStore>): string[] {
  const out: string[] = [];
  store.subscribe(() => {
    const status = store.getSnapshot().status;
    if (out[out.length - 1] !== status) out.push(status);
  });
  return out;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a wallet switch made through the client', () => {
  it('is one party change: no disconnect in between, no reconnect, caches invalidated', async () => {
    const p = mockProvider();
    const onInvalidate = vi.fn();
    const store = make(p, { onInvalidate, reconnect: { baseDelayMs: 1, maxDelayMs: 2, factor: 2, maxAttempts: 2 } });
    await establish(store, p);
    const seen = statuses(store);
    const events: SessionEvent[] = [];
    store.on('party:changed', (e) => events.push(e));
    store.on('reconnect:scheduled', (e) => events.push(e));

    p.emit('statusChanged', { connection: { isConnected: false }, reason: 'switched' });
    p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
    p.emit('accountsChanged', [acct('party::b')]);
    await tick();

    expect(seen).not.toContain('disconnected');
    expect(seen).not.toContain('reconnecting');
    expect(store.getSnapshot()).toMatchObject({ status: 'connected', account: { partyId: 'party::b' } });
    expect(events).toEqual([{ type: 'party:changed', previous: 'party::a', current: 'party::b' }]);
    expect(onInvalidate).toHaveBeenCalledWith({ type: 'party:changed', previous: 'party::a', current: 'party::b' });
    store.destroy();
  });

  it.each([['party::b'], ['party::a']])('reports the switch itself once B is applied, to %s', async (next) => {
    const p = mockProvider();
    const store = make(p);
    await establish(store, p);
    const events: SessionEvent[] = [];
    store.on('session:switched', (e) => events.push({ ...e, account: store.getSnapshot().account?.partyId } as SessionEvent));
    p.emit('statusChanged', { connection: { isConnected: false }, reason: 'switched' });
    p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
    expect(events).toEqual([]);
    p.emit('accountsChanged', [acct(next)]);
    // A later accounts update in the same session is not another switch.
    p.emit('accountsChanged', [acct(next)]);
    await tick();
    // Also with the same party on both wallets, and with B's accounts applied when it fires.
    expect(events).toEqual([{ type: 'session:switched', previous: 'party::a', current: next, account: next }]);
    store.destroy();
  });

  it('reads the switch reason from connection.reason, where CIP-0103 carries it', async () => {
    const p = mockProvider();
    const store = make(p);
    await establish(store, p);
    const events: SessionEvent[] = [];
    store.on('session:switched', (e) => events.push(e));
    p.emit('statusChanged', { provider: { id: 'wallet', providerType: 'browser' }, connection: { isConnected: false, isNetworkConnected: false, reason: 'switched' } });
    p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
    p.emit('accountsChanged', [acct('party::b')]);
    await tick();
    expect(events).toEqual([{ type: 'session:switched', previous: 'party::a', current: 'party::b' }]);
    store.destroy();
  });

  it('is not a switch when the wallet refused it and the session ended instead', async () => {
    const p = mockProvider();
    const store = make(p);
    await establish(store, p);
    const switched = vi.fn();
    store.on('session:switched', switched);
    p.emit('statusChanged', { connection: { isConnected: false }, reason: 'switched' });
    p.emit('statusChanged', { connection: { isConnected: false } });
    p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
    p.emit('accountsChanged', [acct('party::b')]);
    await tick();
    expect(switched).not.toHaveBeenCalled();
    store.destroy();
  });
});

describe('an application logout made through the client', () => {
  it('is broadcast to the other tabs and never reconnects', async () => {
    const channelFactory = makeHub();
    const pA = mockProvider();
    const pB = mockProvider();
    const reconnect = { baseDelayMs: 1, maxDelayMs: 2, factor: 2, maxAttempts: 2 };
    const tabA = make(pA, { broadcast: { channelFactory }, reconnect });
    const tabB = make(pB, { broadcast: { channelFactory }, reconnect });
    await establish(tabA, pA);
    await establish(tabB, pB);
    const scheduled = vi.fn();
    tabA.on('reconnect:scheduled', scheduled);

    // client.disconnect() reaches the store only as the provider's event.
    pA.setConnected(false);
    pA.emit('statusChanged', { connection: { isConnected: false }, reason: 'disconnect' });
    await tick();

    expect(tabA.getSnapshot().status).toBe('disconnected');
    expect(tabB.getSnapshot().status).toBe('disconnected');
    expect(scheduled).not.toHaveBeenCalled();
    tabA.destroy();
    tabB.destroy();
  });

  it('is broadcast every time, also after a connect made through the client, which also re-arms reconnects', async () => {
    const channelFactory = makeHub();
    const pA = mockProvider();
    const pB = mockProvider();
    const reconnect = { baseDelayMs: 1, maxDelayMs: 2, factor: 2, maxAttempts: 2 };
    const tabA = make(pA, { broadcast: { channelFactory }, reconnect });
    const tabB = make(pB, { broadcast: { channelFactory }, reconnect });
    await establish(tabA, pA);
    await establish(tabB, pB);
    const logout = () => {
      pA.setConnected(false);
      pA.emit('statusChanged', { connection: { isConnected: false }, reason: 'disconnect' });
    };
    // A connect made through the client (the modal), not through store.connect().
    const reconnectThroughClient = (p: Mock) => {
      p.setConnected(true);
      p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
      p.emit('accountsChanged', [acct('party::a')]);
    };
    logout();
    await tick();
    expect([tabA.getSnapshot().status, tabB.getSnapshot().status]).toEqual(['disconnected', 'disconnected']);

    reconnectThroughClient(pA);
    reconnectThroughClient(pB);
    expect([tabA.getSnapshot().status, tabB.getSnapshot().status]).toEqual(['connected', 'connected']);
    logout();
    await tick();
    expect([tabA.getSnapshot().status, tabB.getSnapshot().status]).toEqual(['disconnected', 'disconnected']);

    // After a new connect, a transient drop reconnects again.
    reconnectThroughClient(pB);
    const scheduled = vi.fn();
    tabB.on('reconnect:scheduled', scheduled);
    pB.emit('statusChanged', { connection: { isConnected: false } });
    expect(scheduled).toHaveBeenCalledTimes(1);
    tabA.destroy();
    tabB.destroy();
  });
});

describe('multi-tab party and network messages', () => {
  it('does not report a party change this tab already applied', async () => {
    const channelFactory = makeHub();
    const pA = mockProvider();
    const pB = mockProvider();
    const tabA = make(pA, { broadcast: { channelFactory } });
    const tabB = make(pB, { broadcast: { channelFactory } });
    await establish(tabA, pA);
    await establish(tabB, pB);
    const seenB: SessionEvent[] = [];
    tabB.on('party:changed', (e) => seenB.push(e));
    // The same wallet switches account in both tabs; tab B hears its own first.
    pB.emit('accountsChanged', [acct('party::b')]);
    pA.emit('accountsChanged', [acct('party::b')]);
    expect(seenB).toEqual([{ type: 'party:changed', previous: 'party::a', current: 'party::b' }]);
    tabA.destroy();
    tabB.destroy();
  });

  it('leaves a disconnected tab untouched', async () => {
    const channelFactory = makeHub();
    const pA = mockProvider();
    const pB = mockProvider();
    const tabA = make(pA, { broadcast: { channelFactory } });
    const tabB = make(pB, { broadcast: { channelFactory } });
    // Tab B's own provider has no session: tab A's connect announcement makes
    // it read that provider, which keeps it disconnected.
    pB.setConnected(false);
    await establish(tabA, pA);
    tabB.init();
    await tabB.restore();
    const seenB: SessionEvent[] = [];
    tabB.on('party:changed', (e) => seenB.push(e));
    tabB.on('network:changed', (e) => seenB.push(e));
    pA.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-mainnet' } });
    pA.emit('accountsChanged', [acct('party::c')]);
    expect(tabB.getSnapshot()).toMatchObject({ status: 'disconnected', networkId: null, account: null });
    expect(seenB).toEqual([]);
    tabA.destroy();
    tabB.destroy();
  });
});

describe('a restore that answers late', () => {
  it('does not overwrite a connect the user started meanwhile', async () => {
    const p = mockProvider();
    const storage = createMemoryStorage();
    const first = make(p, { storage });
    await establish(first, p);
    first.destroy();

    p.holdStatus(true);
    const store = make(p, { storage, deferInitialization: true });
    const restoring = store.restore();
    await vi.waitFor(() => expect(p.heldCount()).toBe(1));
    expect(store.getSnapshot().status).toBe('reconnecting');
    p.holdStatus(false);
    const connecting = store.connect();
    expect(store.getSnapshot().status).toBe('connecting');
    p.emit('accountsChanged', [acct('party::a')]);
    p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
    await connecting;
    // The restore's earlier read now answers "not connected".
    p.release(false);
    await restoring;
    expect(store.getSnapshot()).toMatchObject({ status: 'connected', account: { partyId: 'party::a' } });
    expect(await storage.getItem('partylayer.session.connected')).not.toBeNull();
    store.destroy();
  });

  it('does not show reconnecting to a first visitor with no saved session', async () => {
    const p = mockProvider();
    p.holdStatus(true);
    const store = make(p, { storage: createMemoryStorage(), deferInitialization: true });
    const seen = statuses(store);
    const restoring = store.restore();
    await vi.waitFor(() => expect(p.heldCount()).toBe(1));
    p.release(false);
    await restoring;
    expect(seen).not.toContain('reconnecting');
    expect(store.getSnapshot().status).toBe('disconnected');
    store.destroy();
  });
});

describe('a reconnect in flight', () => {
  it('stops when the user connects, instead of taking the status back to reconnecting', async () => {
    const p = mockProvider();
    const store = make(p, { reconnect: { baseDelayMs: 1, maxDelayMs: 2, factor: 2, maxAttempts: 2 } });
    await establish(store, p);
    const events: string[] = [];
    store.on('reconnect:scheduled', () => events.push('scheduled'));
    store.on('reconnect:gaveup', () => events.push('gaveup'));

    p.holdStatus(true);
    p.setConnected(false);
    p.emit('statusChanged', { connection: { isConnected: false } }); // a transient drop
    await vi.waitFor(() => expect(p.heldCount()).toBe(1)); // attempt 1 waits on status
    p.holdStatus(false);
    p.setConnected(true);
    const connecting = store.connect();
    p.emit('accountsChanged', [acct('party::a')]);
    p.emit('statusChanged', { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } });
    await connecting;
    // Attempt 1's read now answers "not connected".
    p.release(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(store.getSnapshot().status).toBe('connected');
    expect(events).toEqual(['scheduled']);
    store.destroy();
  });
});
