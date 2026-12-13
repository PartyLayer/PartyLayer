// @vitest-environment jsdom
/**
 * Console Wallet's mobile app on the generic discovery path, end to end
 * through `createPartyLayer`.
 *
 * Console's vendor SDK (`@console-wallet/dapp-sdk` 3.x) runs as shipped: its
 * request functions, relay session service, Socket.IO transport, IndexedDB
 * storage (in fake-indexeddb) and QR overlay are all real. Only the relay
 * network beneath it is faked: the vendor's HTTP client gets an in-memory
 * adapter for consolewallet.io and its Socket.IO client an in-memory socket,
 * with a scripted phone on the other side. The registry stub carries the
 * `console-mobile` discovery entry, which no published channel lists yet.
 */
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { registryEntryToWalletInfo, type RegistryWalletEntry, type WalletRegistryV1 } from '@partylayer/registry-client';
import { toWalletId, type AdapterContext, type StorageAdapter } from '@partylayer/core';
import type { TxStatusEvent } from './events';

interface PhoneRequest { session: string; method: string; messageId: string; payload: Record<string, unknown> }
type Answer = { data: unknown } | { error: unknown };
type Handler = (request: PhoneRequest) => Answer | undefined;

/** The relay server and the phone behind it. */
const relay = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  const state = {
    next: 1,
    seq: 0,
    sessions: new Map<string, { open: boolean; outbox: unknown[] }>(),
    sockets: new Set<FakeSocket>(),
    received: [] as PhoneRequest[],
    log: [] as string[],
    handlers: {} as Record<string, Handler>,
    failSends: false,
    ioCalls: 0,
    /** Every origin the vendor's HTTP and Socket.IO clients were pointed at. */
    origins: new Set<string>(),
  };
  class FakeSocket {
    connected = false;
    session: string | undefined;
    private readonly listeners = new Map<string, Listener[]>();
    constructor() {
      state.sockets.add(this);
      setTimeout(() => { this.connected = true; this.fire('connect'); }, 0);
    }
    on(event: string, listener: Listener) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
      return this;
    }
    fire(event: string, ...args: unknown[]) { (this.listeners.get(event) ?? []).forEach((listener) => listener(...args)); }
    emit(event: string, payload?: { sessionId?: string; method?: string; messageId?: string; serializedPayload?: string }, ack?: (value: unknown) => void) {
      if (event === 'join') {
        this.session = payload!.sessionId;
        const session = state.sessions.get(this.session!);
        setTimeout(() => {
          if (!session?.open) this.fire('session_dead', { reason: 'not_found' });
          else this.fire('session_ready', { messages: session.outbox.splice(0) });
        }, 0);
      } else if (event === 'send') {
        if (state.failSends) { ack?.({ ok: false, error: new Error('relay unreachable') }); return; }
        ack?.({ ok: true });
        receive(this.session!, payload!.method!, payload!.messageId!, payload!.serializedPayload!);
      }
    }
    disconnect() { this.connected = false; state.sockets.delete(this); }
  }
  function deliver(session: string, message: { messageId?: string; method: string; serializedPayload: string; seq: number }) {
    const sockets = [...state.sockets].filter((socket) => socket.connected && socket.session === session);
    if (sockets.length) sockets.forEach((socket) => socket.fire('message', message));
    else state.sessions.get(session)?.outbox.push(message);
  }
  function answer(request: PhoneRequest, result: Answer) {
    const type = `${request.method}_RESPONSE`;
    deliver(request.session, {
      messageId: request.messageId, method: type, seq: ++state.seq,
      serializedPayload: JSON.stringify({ type, id: request.messageId, ...result }),
    });
  }
  function receive(session: string, method: string, messageId: string, serializedPayload: string) {
    const request: PhoneRequest = { session, method, messageId, payload: JSON.parse(serializedPayload) };
    state.received.push(request);
    const result = state.handlers[method]?.(request);
    if (result) setTimeout(() => answer(request, result), 0);
  }
  function push(trigger: string, payload: unknown) {
    const session = [...state.sessions].reverse().find(([, value]) => value.open)?.[0];
    if (session) deliver(session, { method: trigger, seq: ++state.seq, serializedPayload: JSON.stringify(payload) });
  }
  function close(reason = 'closed_by_wallet') {
    for (const [id, session] of state.sessions) {
      if (!session.open) continue;
      session.open = false;
      [...state.sockets].filter((socket) => socket.session === id).forEach((socket) => socket.fire('session_closed', { reason }));
    }
  }
  async function http(config: { url?: string; method?: string; data?: unknown; baseURL?: string }) {
    state.origins.add(config.baseURL ?? '');
    const method = (config.method ?? 'get').toUpperCase();
    const url = config.url ?? '';
    state.log.push(`${method} ${url}`);
    const ok = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config, request: {} });
    if (method === 'POST' && url.endsWith('/web/init')) {
      const id = `relay-session-${state.next++}`;
      state.sessions.set(id, { open: true, outbox: [] });
      return ok({ sessionId: id });
    }
    const match = /\/qr-api\/v1\/qr-session\/web\/([^/]+)\/(message-payload|new-messages|terminate)$/.exec(url);
    const session = match && state.sessions.get(match[1]);
    if (!match || !session) {
      throw Object.assign(new Error('Not found'), { isAxiosError: true, response: { status: 404 } });
    }
    if (match[2] === 'terminate') { session.open = false; return ok({}); }
    if (!session.open) throw Object.assign(new Error('Gone'), { isAxiosError: true, response: { status: 410 } });
    if (match[2] === 'new-messages') return ok({ messages: session.outbox.splice(0) });
    // A stalled send: the vendor waits on it forever. (A rejected send never
    // settles either, and leaks an unhandled rejection from the vendor.)
    if (state.failSends) return new Promise(() => {});
    const body = (typeof config.data === 'string' ? JSON.parse(config.data) : config.data) as {
      method: string; messageId: string; serializedPayload: string;
    };
    receive(match[1], body.method, body.messageId, body.serializedPayload);
    return ok({});
  }
  function io(url: string) {
    state.origins.add(url);
    state.ioCalls += 1;
    return new FakeSocket();
  }
  return { state, answer, push, close, http, io };
});

// The vendor's ESM build, which browsers and bundlers load. Node would pick its
// CommonJS build, which requires its CSS and image files.
const vendorDir = dirname(createRequire(import.meta.url).resolve('@console-wallet/dapp-sdk/package.json'));
const vendorModule = () => import(/* @vite-ignore */ join(vendorDir, 'dist/esm/index.js'));
vi.mock('@console-wallet/dapp-sdk', () => vendorModule());
vi.mock('socket.io-client', () => ({ io: relay.io, default: relay.io }));
vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<{ default: { defaults: { adapter: unknown } } }>();
  actual.default.defaults.adapter = relay.http;
  return actual;
});
// The default client's eager adapters are not under test here.
vi.mock('./default-wallets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./default-wallets')>()),
  getEagerDefaultAdapters: () => [],
}));
vi.mock('#partylayer-hosted-console-mobile', () => import('./hosted-console-mobile'));

// Connecting waits on the vendor's real relay timings (its extension probe and
// its stored-session read), so a test can take a few seconds.
vi.setConfig({ testTimeout: 30_000 });
/** Waits that include a connect, generous for a loaded CI machine. */
const SLOW = { timeout: 10_000 };

const UPDATE_ID = `1220${'c'.repeat(64)}`;
const walletId = toWalletId('console-mobile');
const command = { CreateCommand: { templateId: '#pkg:Module:Template', createArguments: {} } };
const PAGE_KEY = Symbol.for('@partylayer/console-relay-page@1');
const LEGACY_KEY = Symbol.for('@partylayer/adapter-console/vendor@1');
const RELAY_KEY = Symbol.for('@console-wallet/dapp-sdk/wc-session-service');
const SOCKET_KEY = Symbol.for('@console-wallet/dapp-sdk/wc-socket-service');
const OVERLAY = 'console-wallet-connect-placeholder';
const TX_TRIGGER = 'GET_TRANSFER_DETAILS_TRIGGER';
const account = (networkId = 'CANTON_NETWORK_DEV') => ({
  primary: true, status: 'allocated', partyId: 'alice::ns', hint: 'alice', publicKey: 'pk', namespace: 'ns',
  networkId, signingProviderId: 'console',
});

let createPartyLayer: typeof import('./client')['createPartyLayer'];
let profile: typeof import('./hosted-console-mobile');
let storage: StorageAdapter;
let phoneNetwork: string;
const clients: Array<ReturnType<typeof createPartyLayer>> = [];

function readRegistry(channel: string): WalletRegistryV1 {
  const rel = `registry/v1/${channel}/registry.json`;
  const path = [resolve(process.cwd(), rel), resolve(process.cwd(), '../..', rel)].find((p) => existsSync(p));
  return JSON.parse(readFileSync(path!, 'utf8')) as WalletRegistryV1;
}

/** The entry the design proposes for the registry, not published yet. */
function consoleMobileEntry(): RegistryWalletEntry {
  const host = 'https://consolewallet.io';
  return {
    id: 'console-mobile', name: 'Console Wallet (mobile)',
    description: 'Console Wallet mobile app via QR code or deep link',
    homepage: 'https://consolewallet.io', icon: 'https://registry.partylayer.xyz/wallets/console.png',
    supportedNetworks: ['devnet', 'testnet', 'mainnet'],
    capabilities: {
      signMessage: true, signTransaction: false, submitTransaction: true, transactionStatus: true,
      switchNetwork: false, multiParty: false, ledgerApi: true, events: true, mobileConnect: true,
    },
    adapter: {
      type: '@console-wallet/dapp-sdk', transport: 'discovery-adapter',
      config: { providerId: 'console-mobile', ledgerApi: true },
      networkHosts: { devnet: host, testnet: host, mainnet: host },
    },
    connect: ['relay'],
    installation: { remote: true },
  } as unknown as RegistryWalletEntry;
}

function adapterContext(): AdapterContext {
  return {
    network: 'devnet', appName: 'Console parity', origin: 'https://dapp.example',
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    registry: { getWallet: vi.fn() }, storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
    crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() }, timeout: vi.fn(),
  } as unknown as AdapterContext;
}

function memoryStorage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => { values.set(key, value); },
    remove: async (key) => { values.delete(key); },
    clear: async () => values.clear(),
  };
}

function client(entries: RegistryWalletEntry[] = [consoleMobileEntry()]) {
  const c = createPartyLayer({
    network: 'devnet', app: { name: 'Console parity', origin: 'https://dapp.example' }, storage,
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
    discovery: { announce: false },
  });
  const registry = { metadata: { channel: 'stable' }, wallets: entries } as unknown as WalletRegistryV1;
  vi.spyOn(c.registryClient, 'getRegistry').mockResolvedValue(registry);
  vi.spyOn(c.registryClient, 'getWallets').mockResolvedValue(entries.map((entry) => registryEntryToWalletInfo(entry, 'stable')));
  vi.spyOn(c.registryClient, 'getWalletEntry').mockImplementation(async (id) => entries.find((entry) => entry.id === id) as RegistryWalletEntry);
  clients.push(c);
  return c;
}

/** A fresh page: new module instances and vendor singletons; IndexedDB and PartyLayer storage persist. */
async function newPage(): Promise<void> {
  vi.resetModules();
  // A new page evaluates the vendor SDK again (a mocked module survives resetModules).
  vi.doMock('@console-wallet/dapp-sdk', vendorModule);
  vi.doMock('#partylayer-hosted-console-mobile', () => import('./hosted-console-mobile'));
  const scope = globalThis as unknown as Record<symbol, unknown>;
  for (const key of [PAGE_KEY, LEGACY_KEY, RELAY_KEY, SOCKET_KEY]) delete scope[key];
  document.body.innerHTML = '';
  ({ createPartyLayer } = await import('./client'));
  profile = await import('./hosted-console-mobile');
}

const relaySession = () => (globalThis as unknown as Record<symbol, { session: string | null } | undefined>)[RELAY_KEY]?.session ?? null;
const received = (method: string) => relay.state.received.filter((request) => request.method === method);
const lastRequest = (method: string) => received(method).at(-1)!;
async function nextRequest(method: string, after = received(method).length): Promise<PhoneRequest> {
  await vi.waitFor(() => expect(received(method).length).toBeGreaterThan(after), SLOW);
  return received(method)[after];
}

/** Connect, with the phone approving once the QR is shown. */
async function connected() {
  const c = client();
  const connecting = c.connect({ walletId });
  const request = await nextRequest('CONNECT', received('CONNECT').length);
  await vi.waitFor(() => expect(document.getElementById(OVERLAY)).not.toBeNull(), SLOW);
  relay.answer(request, { data: { isConnected: true } });
  const session = await connecting;
  return { c, session };
}

function statuses(c: ReturnType<typeof createPartyLayer>): TxStatusEvent[] {
  const list: TxStatusEvent[] = [];
  c.on('tx:status', (event) => list.push(event as TxStatusEvent));
  return list;
}
const terminal = (list: TxStatusEvent[]) => list.filter((event) => ['failed', 'rejected', 'committed'].includes(event.status));
const submit = (c: ReturnType<typeof createPartyLayer>, commandId: string) =>
  c.submitTransaction({ signedTx: { commands: [command], commandId } }).catch((error: unknown) => error);

// Transform the vendor's modules once, so each simulated page only evaluates them.
beforeAll(async () => { await vendorModule(); }, 60_000);

beforeEach(async () => {
  vi.useRealTimers();
  // Nothing reaches a real network: the vendor's clients must use the fakes.
  vi.stubGlobal('XMLHttpRequest', class { constructor() { throw new Error('real XHR used'); } });
  vi.stubGlobal('WebSocket', class { constructor() { throw new Error('real WebSocket used'); } });
  Object.assign(relay.state, { received: [], log: [], failSends: false, ioCalls: 0 });
  relay.state.sockets.clear();
  relay.state.sessions.clear();
  relay.state.origins.clear();
  localStorage.clear();
  phoneNetwork = 'CANTON_NETWORK_DEV';
  relay.state.handlers = {
    GET_ACTIVE_ACCOUNT: () => ({ data: account(phoneNetwork) }),
    GET_ACCOUNTS: () => ({ data: [account(phoneNetwork)] }),
    GET_STATUS: () => ({ data: { connection: { isConnected: true }, provider: { id: 'console-mobile', providerType: 'mobile' } } }),
    GET_ACTIVE_NETWORK: () => ({ data: { id: phoneNetwork } }),
    GET_IS_CONNECTED: () => ({ data: { isConnected: true } }),
    DISCONNECT: () => ({ data: null }),
  };
  // Each test starts with no stored relay session.
  indexedDB.deleteDatabase('Console_Wallet_WC');
  storage = memoryStorage();
  await newPage();
});

afterEach(() => {
  vi.useRealTimers();
  clients.splice(0).forEach((c) => c.destroy());
  vi.unstubAllGlobals();
});

// Leave no Console page behind for another test file in this worker. The fake
// HTTP adapter stays on axios on purpose: the vendor's own 300 s relay timers
// are never cleared and must not reach the real relay when they fire.
afterAll(() => {
  const scope = globalThis as unknown as Record<symbol, unknown>;
  for (const key of [PAGE_KEY, LEGACY_KEY, RELAY_KEY, SOCKET_KEY]) delete scope[key];
});

describe('Console mobile through the hosted profile and the generic discovery path', () => {
  // ── Listing, connect, restore, disconnect ──

  it('is listed from its registry entry without loading the vendor SDK', async () => {
    const c = client();
    expect(await c.listWallets()).toContainEqual(expect.objectContaining({ walletId }));
    expect((globalThis as Record<symbol, unknown>)[RELAY_KEY]).toBeUndefined();
    expect((globalThis as Record<symbol, unknown>)[PAGE_KEY]).toBeUndefined();
    expect(relay.state.log).toEqual([]);
  });

  it('connects over the relay: shows the QR, and records the party once the phone approves', async () => {
    const c = client();
    const connecting = c.connect({ walletId });
    const request = await nextRequest('CONNECT', 0);
    // The vendor's own QR overlay, encoding the relay session id.
    await vi.waitFor(() => expect(document.querySelector(`#${OVERLAY} svg`)).not.toBeNull(), SLOW);
    expect(request.payload).toMatchObject({
      type: 'CONNECT', target: 'remote', name: 'Console parity', icon: 'https://dapp.example/favicon.ico',
    });
    relay.answer(request, { data: { isConnected: true } });
    const session = await connecting;
    expect(session).toMatchObject({ walletId, partyId: 'alice::ns', network: 'CANTON_NETWORK_DEV' });
    expect(session.networkMismatch).toBeUndefined();
    expect(session.capabilitiesSnapshot).toEqual(expect.arrayContaining(['restore', 'ledgerApi', 'events', 'signMessage']));
    expect(session.capabilitiesSnapshot).not.toContain('signTransaction');
    expect(document.getElementById(OVERLAY)).toBeNull();
    expect(relaySession()).toBe(request.session);
    expect(relay.state.ioCalls).toBe(1);
  });

  it('reports a closed QR as the user cancelling, and keeps no relay session', async () => {
    const c = client();
    const connecting = c.connect({ walletId }).catch((error: unknown) => error);
    const request = await nextRequest('CONNECT', 0);
    await vi.waitFor(() => expect(document.querySelector(`#${OVERLAY} img.closeWrapper`)).not.toBeNull(), SLOW);
    (document.querySelector(`#${OVERLAY} img.closeWrapper`) as HTMLElement).click();
    expect(await connecting).toMatchObject({ code: 'USER_REJECTED' });
    await vi.waitFor(() => expect(relaySession()).toBeNull());
    expect(relay.state.sessions.get(request.session)?.open).toBe(false);
  });

  it('closes the QR and its relay session when the dApp abandons the attempt', async () => {
    const c = client();
    const abort = new AbortController();
    const connecting = c.connect({ walletId, signal: abort.signal }).catch((error: unknown) => error);
    const request = await nextRequest('CONNECT', 0);
    await vi.waitFor(() => expect(document.getElementById(OVERLAY)).not.toBeNull(), SLOW);
    await vi.waitFor(() => expect(relaySession()).toBe(request.session), SLOW);
    abort.abort();
    expect(await connecting).toBeInstanceOf(Error);
    await vi.waitFor(() => expect(relay.state.sessions.get(request.session)?.open).toBe(false));
    expect(document.getElementById(OVERLAY)).toBeNull();
    await vi.waitFor(() => expect(relaySession()).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(relaySession()).toBeNull();
  });

  it('refuses a connect the browser extension answered instead of the phone', async () => {
    // With no relay session the vendor asks the extension first; one already
    // connected to this site answers, and the vendor resolves without a QR.
    const { WALLET_TARGET } = await vendorModule() as { WALLET_TARGET: string };
    const extension = (event: MessageEvent) => {
      const data = event.data as { type?: string; target?: string; id?: string } | null;
      if (data?.target !== WALLET_TARGET || data.type !== 'GET_IS_CONNECTED') return;
      const answer = { type: 'GET_IS_CONNECTED_RESPONSE', target: WALLET_TARGET, id: data.id, data: { isConnected: true } };
      setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: answer, source: window })), 0);
    };
    window.addEventListener('message', extension);
    try {
      await expect(client().connect({ walletId })).rejects.toThrow(/extension answered instead of the mobile app/);
    } finally {
      window.removeEventListener('message', extension);
    }
    expect(received('CONNECT')).toHaveLength(0);
    expect(relaySession()).toBeNull();
  });

  it('restores after a reload over the stored relay session, without a second QR', async () => {
    const { c, session } = await connected();
    const pairing = relaySession();
    c.destroy();
    // Destroying the client keeps the phone's session.
    expect(relay.state.sessions.get(pairing!)?.open).toBe(true);
    await newPage();
    const reloaded = client();
    await vi.waitFor(async () => expect(await reloaded.getActiveSession()).toMatchObject({
      walletId, partyId: 'alice::ns', sessionId: session.sessionId,
    }), SLOW);
    expect(received('CONNECT')).toHaveLength(1);
    expect(document.getElementById(OVERLAY)).toBeNull();
    expect(relaySession()).toBe(pairing);
    // The restored session reaches the phone.
    const signing = reloaded.signMessage({ message: 'after reload' });
    relay.answer(await nextRequest('SIGN_MESSAGE', 0), { data: 'sig-reload' });
    await expect(signing).resolves.toMatchObject({ signature: 'sig-reload' });
  });

  it('pairs afresh over a stored relay session nobody restored, even with the phone asleep', async () => {
    const { c } = await connected();
    const stale = relaySession()!;
    c.destroy();
    // A new page whose app kept no session, with a phone that no longer answers.
    storage = memoryStorage();
    delete relay.state.handlers.GET_IS_CONNECTED;
    await newPage();
    const connecting = client().connect({ walletId });
    const request = await nextRequest('CONNECT', 1);
    expect(request.session).not.toBe(stale);
    expect(relay.state.sessions.get(stale)?.open).toBe(false);
    relay.answer(request, { data: { isConnected: true } });
    await expect(connecting).resolves.toMatchObject({ partyId: 'alice::ns' });
    expect(relaySession()).toBe(request.session);
  });

  it('restores nothing when the relay no longer knows the stored session', async () => {
    const { c } = await connected();
    c.destroy();
    relay.close('expired');
    await newPage();
    const reloaded = client();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await vi.waitFor(async () => expect(await reloaded.getActiveSession()).toBeNull(), SLOW);
    expect(received('CONNECT')).toHaveLength(1);
  });

  it('disconnects through the phone and clears the relay session', async () => {
    const { c } = await connected();
    const pairing = relaySession()!;
    await c.disconnect();
    expect(received('DISCONNECT')).toHaveLength(1);
    await vi.waitFor(() => expect(relay.state.sessions.get(pairing)?.open).toBe(false));
    expect(relaySession()).toBeNull();
    expect(await c.getActiveSession()).toBeNull();
    // Nothing stored survives a reload.
    await newPage();
    const reloaded = client();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await reloaded.getActiveSession()).toBeNull();
  });

  it('ends the session when the phone closes the relay session', async () => {
    const { c } = await connected();
    const ended = new Promise((resolve) => c.on('session:disconnected', resolve));
    relay.close();
    await ended;
    expect(await c.getActiveSession()).toBeNull();
    // Nothing is sent without a relay session: the vendor would ask the extension.
    await expect(c.signMessage({ message: 'late' })).rejects.toThrow();
    expect(received('SIGN_MESSAGE')).toHaveLength(0);
  });

  // ── Signing and ledger reads ──

  it('signs the base64 of the message\'s UTF-8 bytes over the relay', async () => {
    const { c } = await connected();
    const signing = c.signMessage({ message: 'héllo canton' });
    const request = await nextRequest('SIGN_MESSAGE', 0);
    expect(request.payload.message).toEqual({ base64: Buffer.from('héllo canton', 'utf8').toString('base64') });
    expect(request.payload).not.toHaveProperty('metaData');
    relay.answer(request, { data: 'sig-1' });
    await expect(signing).resolves.toMatchObject({ signature: 'sig-1', partyId: 'alice::ns', message: 'héllo canton' });
  });

  it('proxies ledgerApi GET and POST with Console\'s network label and string parts', async () => {
    const { c } = await connected();
    const read = c.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    const get = await nextRequest('LEDGER_API', 0);
    expect(get.payload).toMatchObject({ requestMethod: 'GET', resource: '/v2/state/ledger-end', network: 'CANTON_NETWORK_DEV' });
    relay.answer(get, { data: { response: '{"offset":7}' } });
    await expect(read).resolves.toEqual({ response: '{"offset":7}' });

    const query = c.ledgerApi({ requestMethod: 'POST', resource: '/v2/state/active-contracts', body: { filter: { a: 1 } } });
    const post = await nextRequest('LEDGER_API', 1);
    expect(post.payload).toMatchObject({ requestMethod: 'POST', network: 'CANTON_NETWORK_DEV', body: '{"filter":{"a":1}}' });
    relay.answer(post, { data: { response: '[]' } });
    await expect(query).resolves.toEqual({ response: '[]' });
  });

  // ── Network ──

  it('flags a phone on another network and sends no transaction to it', async () => {
    phoneNetwork = 'CANTON_NETWORK';
    const { c, session } = await connected();
    expect(session.network).toBe('CANTON_NETWORK');
    expect(session.networkMismatch).toMatchObject({ expected: 'canton:da-devnet', actual: 'canton:da-mainnet' });
    expect(await submit(c, 'cmd-wrong-net')).toMatchObject({ code: 'NETWORK_MISMATCH' });
    expect(received('EXECUTE_AND_WAIT')).toHaveLength(0);
    expect(received('EXECUTE')).toHaveLength(0);
  });

  // ── Transactions ──

  describe.each([
    ['prepareExecuteAndWait', 'EXECUTE_AND_WAIT'],
    ['prepareExecute', 'EXECUTE'],
  ] as const)('%s over the relay', (verb, method) => {
    beforeEach(() => {
      // A phone without the awaited verb says so, and the bridge falls back once.
      if (verb === 'prepareExecute') relay.state.handlers.EXECUTE_AND_WAIT = () => ({ error: { code: 4200, message: 'Unsupported method.' } });
    });
    const executed = (commandId: string, updateId = UPDATE_ID) =>
      ({ status: 'executed', commandId, payload: { updateId, completionOffset: 9 } });

    it('commits only with a real 1220 update id, once', async () => {
      const { c } = await connected();
      const list = statuses(c);
      const submitting = c.submitTransaction({ signedTx: { commands: [command], commandId: `cmd-ok-${verb}` } });
      const request = await nextRequest(method, 0);
      expect(request.payload).toMatchObject({ commands: [command], commandId: `cmd-ok-${verb}` });
      relay.push(TX_TRIGGER, { status: 'signed', commandId: `cmd-ok-${verb}`, payload: { signature: 's', signedBy: 'ns', party: 'alice::ns' } });
      if (verb === 'prepareExecuteAndWait') {
        relay.answer(request, { data: { tx: executed(`cmd-ok-${verb}`) } });
        await expect(submitting).resolves.toMatchObject({ updateId: UPDATE_ID, commandId: `cmd-ok-${verb}` });
        relay.push(TX_TRIGGER, executed(`cmd-ok-${verb}`));
      } else {
        relay.answer(request, { data: null });
        const receipt = await submitting;
        expect(receipt.updateId).toBeUndefined();
        relay.push(TX_TRIGGER, executed(`cmd-ok-${verb}`));
      }
      await vi.waitFor(() => expect(terminal(list)).toEqual([
        expect.objectContaining({ status: 'committed', commandId: `cmd-ok-${verb}`, updateId: UPDATE_ID }),
      ]));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(terminal(list)).toHaveLength(1);
      expect(received(method)).toHaveLength(1);
    });

    it('never commits without a Canton update id', async () => {
      const { c } = await connected();
      const list = statuses(c);
      const submitting = submit(c, `cmd-noid-${verb}`);
      const request = await nextRequest(method, 0);
      if (verb === 'prepareExecuteAndWait') relay.answer(request, { data: { tx: executed(`cmd-noid-${verb}`, 'not-an-update-id') } });
      else relay.answer(request, { data: null });
      relay.push(TX_TRIGGER, executed(`cmd-noid-${verb}`, 'not-an-update-id'));
      const receipt = await submitting as { updateId?: string };
      expect(receipt.updateId).toBeUndefined();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(list.some((event) => event.status === 'committed')).toBe(false);
    });

    it('keeps a relay timeout after sending as an unknown outcome', async () => {
      const { c } = await connected();
      const list = statuses(c);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const submitting = submit(c, `cmd-timeout-${verb}`);
      await vi.waitFor(() => expect(received(method)).toHaveLength(1));
      // The vendor's own relay timeout: it ends the session and rejects with 4900.
      await vi.advanceTimersByTimeAsync(300_000);
      expect(await submitting).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: `cmd-timeout-${verb}` } });
      expect(list.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
      expect(received(method)).toHaveLength(1);
    });

    it('keeps a send that never completes as an unknown outcome', async () => {
      const { c } = await connected();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      // The vendor never settles a request whose send failed.
      relay.state.failSends = true;
      const submitting = submit(c, `cmd-lost-${verb}`);
      await vi.advanceTimersByTimeAsync(306_000);
      expect(await submitting).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: `cmd-lost-${verb}` } });
    });

    it('keeps a relay session closed after sending as an unknown outcome', async () => {
      const { c } = await connected();
      const list = statuses(c);
      const submitting = submit(c, `cmd-closed-${verb}`);
      await nextRequest(method, 0);
      // The pairing ends while the phone holds the request (closed on the phone,
      // or the vendor closing its session): the vendor settles nothing.
      relay.close();
      expect(await submitting).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: `cmd-closed-${verb}` } });
      expect(list.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
    });

    it('reports the phone\'s refusal as rejected once, although it also pushes failed', async () => {
      const { c } = await connected();
      const list = statuses(c);
      const submitting = submit(c, `cmd-refused-${verb}`);
      const request = await nextRequest(method, 0);
      relay.push(TX_TRIGGER, { status: 'failed', commandId: `cmd-refused-${verb}` });
      relay.answer(request, { error: { code: 4001, message: 'User rejected the request.' } });
      expect(await submitting).toMatchObject({ code: 'USER_REJECTED' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(terminal(list)).toEqual([expect.objectContaining({ status: 'rejected' })]);
    });

    it('keeps a refusal after the phone pushed signed as an unknown outcome', async () => {
      const { c } = await connected();
      const list = statuses(c);
      const submitting = submit(c, `cmd-signed-${verb}`);
      const request = await nextRequest(method, 0);
      relay.push(TX_TRIGGER, { status: 'signed', commandId: `cmd-signed-${verb}`, payload: { signature: 's', signedBy: 'ns', party: 'alice::ns' } });
      relay.answer(request, { error: { code: 4001, message: 'User rejected the request.' } });
      expect(await submitting).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: `cmd-signed-${verb}` } });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(list.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
    });

    it('keeps any other phone error after sending as an unknown outcome', async () => {
      const { c } = await connected();
      const submitting = submit(c, `cmd-other-${verb}`);
      relay.answer(await nextRequest(method, 0), { error: { code: 4100, message: 'Unauthorized.' } });
      expect(await submitting).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    });

    it('keeps a reused command id unknown when the phone refuses it', async () => {
      const { c } = await connected();
      const first = submit(c, `cmd-dup-${verb}`);
      relay.answer(await nextRequest(method, 0), { error: { code: -32603, message: 'Internal error.' } });
      expect(await first).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      // Canton deduplicates on the command id, so the same id may be sent again;
      // a definite refusal of that second send says nothing about the first.
      const list = statuses(c);
      const retry = submit(c, `cmd-dup-${verb}`);
      relay.answer(await nextRequest(method, 1), { error: { code: -32003, message: 'Command ID was already used' } });
      expect(await retry).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: `cmd-dup-${verb}` } });
      expect(list.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
    });
  });

  // ── Known vendor limitation: Console's SDK 3.0.0 ends every relay session
  //    300 s after pairing (its relay timers are never cleared) ──

  it('reports the vendor ending the relay session 300 s after pairing: the session ends, a transaction in flight is unknown', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const { c } = await connected();
    const list = statuses(c);
    await vi.advanceTimersByTimeAsync(290_000);
    // Still in use: the phone answers.
    const signing = c.signMessage({ message: 'still here' });
    relay.answer(await nextRequest('SIGN_MESSAGE', 0), { data: 'sig-late' });
    await expect(signing).resolves.toMatchObject({ signature: 'sig-late' });
    const submitting = submit(c, 'cmd-at-300s');
    await nextRequest('EXECUTE_AND_WAIT', 0);
    const ended = new Promise((resolve) => c.on('session:disconnected', resolve));
    await vi.advanceTimersByTimeAsync(11_000);
    expect(await submitting).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-at-300s' } });
    await ended;
    expect(await c.getActiveSession()).toBeNull();
    expect(relaySession()).toBeNull();
    expect(list.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
  });

  // ── One Console relay per page ──

  it('refuses when the deprecated ConsoleAdapter loaded its SDK on this page', async () => {
    (globalThis as Record<symbol, unknown>)[LEGACY_KEY] = true;
    await expect(client().connect({ walletId })).rejects.toThrow(/deprecated ConsoleAdapter/);
    expect((globalThis as Record<symbol, unknown>)[RELAY_KEY]).toBeUndefined();
    expect(relay.state.log).toEqual([]);
  });

  it('makes the deprecated ConsoleAdapter refuse after this path loaded Console', async () => {
    await connected();
    const { ConsoleAdapter } = await import('@partylayer/adapter-console');
    const ctx = {
      network: 'devnet', appName: 'Console parity', origin: 'https://dapp.example',
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      registry: { getWallet: vi.fn() }, storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
      crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() }, timeout: vi.fn(),
    } as unknown as AdapterContext;
    await expect(new ConsoleAdapter({ target: 'remote' }).connect(ctx)).rejects.toThrow(/generic Console mobile path/);
    expect((globalThis as Record<symbol, unknown>)[LEGACY_KEY]).toBeUndefined();
  });

  it('pins the relay host the registry entry must name to the origin the vendor actually uses', async () => {
    await connected();
    // Observed on the wire, not read from the vendor's internals.
    expect([...relay.state.origins]).toEqual([profile.CONSOLE_RELAY_HOST]);
    expect(Object.values(consoleMobileEntry().adapter.networkHosts ?? {})).toEqual(Array(3).fill(profile.CONSOLE_RELAY_HOST));
  });

  // ── The stored relay session outlives the page ──

  it('marks the site while a relay session is stored, across a reload, and clears it on disconnect', async () => {
    const { c } = await connected();
    expect(localStorage.getItem(profile.RELAY_MARKER_KEY)).not.toBeNull();
    c.destroy();
    await newPage();
    // A later page that only has ConsoleAdapter must not load its SDK, which
    // would pick the stored session up and send extension calls to the phone.
    const { ConsoleAdapter } = await import('@partylayer/adapter-console');
    await expect(new ConsoleAdapter({ target: 'local' }).connect(adapterContext())).rejects.toThrow(/stored on this site/);
    expect((globalThis as Record<symbol, unknown>)[LEGACY_KEY]).toBeUndefined();
    // Back on a page with the generic path: it restores, then disconnects.
    await newPage();
    const reloaded = client();
    await vi.waitFor(async () => expect(await reloaded.getActiveSession()).not.toBeNull(), SLOW);
    await reloaded.disconnect();
    await vi.waitFor(() => expect(localStorage.getItem(profile.RELAY_MARKER_KEY)).toBeNull());
    // Let the vendor's own one-second disconnect timer fire on this page, not
    // on the next test's.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(localStorage.getItem(profile.RELAY_MARKER_KEY)).toBeNull();
  });

  it('clears the marker when a pairing is cancelled', async () => {
    const c = client();
    const connecting = c.connect({ walletId }).catch((error: unknown) => error);
    await nextRequest('CONNECT', 0);
    expect(localStorage.getItem(profile.RELAY_MARKER_KEY)).not.toBeNull();
    await vi.waitFor(() => expect(document.querySelector(`#${OVERLAY} img.closeWrapper`)).not.toBeNull(), SLOW);
    (document.querySelector(`#${OVERLAY} img.closeWrapper`) as HTMLElement).click();
    expect(await connecting).toMatchObject({ code: 'USER_REJECTED' });
    await vi.waitFor(() => expect(localStorage.getItem(profile.RELAY_MARKER_KEY)).toBeNull());
  });

  it('gives the page back when the vendor SDK fails to load', async () => {
    vi.doMock('@console-wallet/dapp-sdk', () => { throw new Error('chunk load failed'); });
    await expect(client().connect({ walletId })).rejects.toThrow();
    expect((globalThis as Record<symbol, unknown>)[PAGE_KEY]).toBeUndefined();
    // So the deprecated ConsoleAdapter, or a later attempt, may load.
    const { ConsoleAdapter } = await import('@partylayer/adapter-console');
    await new ConsoleAdapter().detectInstalled();
    expect((globalThis as Record<symbol, unknown>)[LEGACY_KEY]).toBe(true);
  });
});

describe('Console mobile stays inert by default', () => {
  it('is in no registry channel, so the default client neither lists nor loads it', async () => {
    for (const channel of ['stable', 'beta']) {
      expect(readRegistry(channel).wallets.map((wallet) => wallet.id)).not.toContain('console-mobile');
    }
    const stable = readRegistry('stable').wallets;
    const c = client(stable);
    const listed = await c.listWallets();
    expect(listed.map((wallet) => String(wallet.walletId))).not.toContain('console-mobile');
    expect((globalThis as Record<symbol, unknown>)[PAGE_KEY]).toBeUndefined();
    expect((globalThis as Record<symbol, unknown>)[RELAY_KEY]).toBeUndefined();
    expect(relay.state.log).toEqual([]);
  });
});
