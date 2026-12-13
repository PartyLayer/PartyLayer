// @vitest-environment jsdom
/**
 * Cantor8 adapter against the REAL `@cantor8/wallet-connect-sdk` (0.9.0).
 *
 * The SDK runs unmodified under jsdom. Only the browser edges are faked: the
 * wallet window returned by `window.open`, the messages the wallet posts back,
 * and the wallet backend reached through `fetch`. These tests pin behaviour that
 * depends on the SDK's own internals (its stored `c8-session`, its handshake and
 * its transfer-status polling), which a mock of the SDK cannot show.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterContext, PersistedSession, Session } from '@partylayer/core';

const WALLET_ORIGIN = 'https://wallet.dev.digik.cantor8.tech';
const BACKEND = 'https://backend.c8.test';
const SCANNER = 'https://scanner.c8.test';
const UPDATE_ID = `1220${'ab'.repeat(32)}`;

class FakeWindow {
  closed = false;
  sent: Array<Record<string, unknown>> = [];
  postMessage(message: Record<string, unknown>) {
    this.sent.push(message);
  }
  focus() {}
  close() {
    this.closed = true;
  }
}

const account = (partyId: string) => ({
  accountName: partyId,
  authToken: `token-${partyId}`,
  partyId,
  publicKey: 'pk',
  validator: { id: 'v1', name: 'validator', backendApiUrl: BACKEND, scannerApiUrl: SCANNER },
  holdings: [],
});

function seedVendorSession(partyId: string, expireAt: number | null): void {
  localStorage.setItem('c8-session', JSON.stringify({ accounts: [account(partyId)], expireAt }));
}

function fromWallet(data: unknown): void {
  window.dispatchEvent(new MessageEvent('message', { origin: WALLET_ORIGIN, data }));
}

const ctx = (network = 'devnet'): AdapterContext =>
  ({
    appName: 'TestApp',
    origin: 'https://dapp.test',
    network,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  }) as unknown as AdapterContext;

const persisted = (partyId = 'cantor::alice', network = 'devnet'): PersistedSession =>
  ({
    sessionId: 'session-1',
    walletId: 'cantor8',
    partyId,
    network,
    createdAt: Date.now() - 1000,
    origin: 'https://dapp.test',
    capabilitiesSnapshot: [],
    encrypted: '',
  }) as unknown as PersistedSession;

interface Backend {
  /** Auth tokens the backend refuses with 401. */
  revoked: Set<string>;
  /** Auth tokens whose requests fail at the network layer. */
  unreachable: Set<string>;
  /** Transfer status by command id: an HTTP status, or the backend's status word. */
  transfer: Map<string, number | 'success' | 'failed' | 'pending'>;
  headOffset: number;
  nodes: Array<Record<string, unknown>>;
  calls: string[];
}

let backend: Backend;
let windows: FakeWindow[];
let openResult: 'window' | 'blocked';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function newAdapter() {
  // The SDK keeps its session and polling state in module singletons; a fresh
  // module graph per test is a fresh page.
  vi.resetModules();
  const { Cantor8Adapter } = await import('./cantor8-adapter');
  return new Cantor8Adapter();
}

/** Drive the wallet window through the handshake and answer the pending `connect`. */
async function approveConnect(win: FakeWindow, partyId: string): Promise<void> {
  await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'handshake')).toBe(true));
  fromWallet({ kind: 'handshake-ack', ok: true, walletVersion: 'test' });
  await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'request' && m.method === 'connect')).toBe(true));
  const request = win.sent.find((m) => m.kind === 'request' && m.method === 'connect')!;
  fromWallet({ kind: 'auth-flow', expireAt: Date.now() + 3_600_000, accounts: [account(partyId)], instruments: [] });
  fromWallet({ kind: 'response', id: request.id, result: null });
}

let adapters: Array<{ disconnect(ctx: AdapterContext, session: Session): Promise<void> }> = [];
async function tracked() {
  const adapter = await newAdapter();
  adapters.push(adapter);
  return adapter;
}

beforeEach(() => {
  localStorage.clear();
  windows = [];
  openResult = 'window';
  backend = { revoked: new Set(), unreachable: new Set(), transfer: new Map(), headOffset: 100, nodes: [], calls: [] };
  vi.spyOn(window, 'open').mockImplementation(() => {
    if (openResult === 'blocked') return null;
    const win = new FakeWindow();
    windows.push(win);
    return win as unknown as Window;
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
    backend.calls.push(`${url.pathname}${url.search}`);
    if (backend.unreachable.has(token)) throw new TypeError('Failed to fetch');
    if (backend.revoked.has(token)) return json({ error: 'unauthorized' }, 401);
    if (url.origin === BACKEND && url.pathname === '/api/balance') {
      return json({ party_id: token.replace('token-', ''), holdings: {} });
    }
    if (url.origin === BACKEND && url.pathname === '/api/transfer/status') {
      const outcome = backend.transfer.get(url.searchParams.get('command_id') ?? '') ?? 404;
      if (typeof outcome === 'number') return json({ error: 'not found' }, outcome);
      return json({ status: outcome, transfer: { command_id: url.searchParams.get('command_id') } });
    }
    if (url.origin === SCANNER && url.pathname === '/ledger-nodes') {
      const after = Number(url.searchParams.get('after_offset') ?? '-1');
      const nodes = backend.nodes.filter((node) => Number(node.offset) > after);
      return json({ nodes, complete: true, bounds: { floorOffset: 0, headOffset: backend.headOffset } });
    }
    return json({ error: 'unexpected' }, 500);
  }));
});

afterEach(async () => {
  for (const adapter of adapters) {
    await adapter.disconnect(ctx(), { partyId: 'cantor::alice' } as unknown as Session).catch(() => {});
  }
  adapters = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Cantor8 restore after a reload (real SDK)', () => {
  it('advertises restore', async () => {
    expect((await newAdapter()).getCapabilities()).toContain('restore');
  });

  it('restores a live vendor session without opening a window, so calls work', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await tracked();
    const restored = await adapter.restore(ctx(), persisted());
    expect(restored).toMatchObject({ partyId: 'cantor::alice', network: 'devnet' });
    expect(window.open).not.toHaveBeenCalled();
    // The restored adapter has a live provider: a signature request reaches the
    // wallet (it opens the wallet window) instead of failing "disconnected".
    const signing = adapter.signMessage(ctx(), restored!, { message: 'hello' });
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    void signing.catch(() => {});
  });

  it('does not restore when the vendor token was revoked, and clears the vendor login', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    backend.revoked.add('token-cantor::alice');
    const adapter = await tracked();
    await expect(adapter.restore(ctx(), persisted())).resolves.toBeNull();
    expect(localStorage.getItem('c8-session')).toBeNull();
  });

  it('does not restore an expired vendor session', async () => {
    seedVendorSession('cantor::alice', Date.now() - 60_000);
    const adapter = await tracked();
    await expect(adapter.restore(ctx(), persisted())).resolves.toBeNull();
    expect(localStorage.getItem('c8-session')).toBeNull();
  });

  it('does not restore when the vendor is logged in as another party', async () => {
    seedVendorSession('cantor::bob', Date.now() + 3_600_000);
    const adapter = await tracked();
    await expect(adapter.restore(ctx(), persisted('cantor::alice'))).resolves.toBeNull();
  });

  it('does not restore a session saved for another network', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await tracked();
    await expect(adapter.restore(ctx('mainnet'), persisted('cantor::alice', 'devnet'))).resolves.toBeNull();
  });

  it('disconnect after a reload clears the vendor login', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await newAdapter();
    await adapter.disconnect(ctx(), { partyId: 'cantor::alice' } as unknown as Session);
    expect(localStorage.getItem('c8-session')).toBeNull();
  });
});

describe('Cantor8 connect window lifecycle (real SDK)', () => {
  it('rejects as USER_REJECTED when the wallet window is closed after it loaded', async () => {
    const adapter = await tracked();
    const connecting = adapter.connect(ctx());
    const outcome = connecting.then(() => 'resolved', (error) => error);
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    const win = windows[0]!;
    await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'handshake')).toBe(true));
    fromWallet({ kind: 'handshake-ack', ok: true, walletVersion: 'test' });
    await vi.waitFor(() => expect(win.sent.some((m) => m.method === 'connect')).toBe(true));
    win.closed = true;
    await vi.waitFor(async () => expect(await Promise.race([outcome, 'pending'])).not.toBe('pending'), { timeout: 3000 });
    expect(await outcome).toMatchObject({ code: 'USER_REJECTED' });
  });

  it('tears the wallet window down when the caller aborts', async () => {
    const adapter = await tracked();
    const controller = new AbortController();
    const connecting = adapter.connect(ctx(), { signal: controller.signal });
    const outcome = connecting.then(() => 'resolved', (error) => error);
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    controller.abort();
    await vi.waitFor(async () => expect(await Promise.race([outcome, 'pending'])).not.toBe('pending'), { timeout: 1000 });
    expect(await outcome).toBeInstanceOf(Error);
    expect(windows[0]!.closed).toBe(true);
  });

  it('reports a blocked window as POPUP_BLOCKED', async () => {
    openResult = 'blocked';
    const adapter = await tracked();
    await expect(adapter.connect(ctx())).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
  });

  it('reports a blocked window for signing and submission as POPUP_BLOCKED', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await tracked();
    const session = await adapter.restore(ctx(), persisted());
    openResult = 'blocked';
    await expect(adapter.signMessage(ctx(), session!, { message: 'hello' })).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
    await expect(adapter.submitTransaction(ctx(), session!, {
      signedTx: { partyId: 'cantor::alice', commandId: 'cmd-blocked', commandsJson: '[]' },
    })).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
    // The next click opens a window, and only the new request reaches it: the
    // refused ones were dropped before POPUP_BLOCKED was reported.
    openResult = 'window';
    const signing = adapter.signMessage(ctx(), session!, { message: 'again' });
    void signing.catch(() => {});
    await vi.waitFor(() => expect(windows).toHaveLength(1), { timeout: 2000 });
    const win = windows[0]!;
    await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'handshake')).toBe(true));
    fromWallet({ kind: 'handshake-ack', ok: true, walletVersion: 'test' });
    await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'request')).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(win.sent.filter((m) => m.kind === 'request').map((m) => m.method)).toEqual(['signMessage']);
  });

  it('reports a window closed before it loaded as USER_REJECTED', async () => {
    const adapter = await tracked();
    const connecting = adapter.connect(ctx());
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    windows[0]!.closed = true;
    await expect(connecting).rejects.toMatchObject({ code: 'USER_REJECTED' });
  });

  it('connects through the wallet window and reads the approved party', async () => {
    const adapter = await tracked();
    const connecting = adapter.connect(ctx());
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    await approveConnect(windows[0]!, 'cantor::alice');
    await expect(connecting).resolves.toMatchObject({ partyId: 'cantor::alice' });
  });
});

describe('Cantor8 signing window closed after it loaded (real SDK)', () => {
  // The SDK never watches its window after the handshake and drops a request
  // to a closed window without an error, so the call would wait forever.
  async function restoredWithWindow(start: (adapter: Awaited<ReturnType<typeof tracked>>, session: Session) => Promise<unknown>, method: string) {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await tracked();
    const session = await adapter.restore(ctx(), persisted());
    const outcome = start(adapter, session!).then(() => 'resolved', (error: unknown) => error);
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    const win = windows[0]!;
    await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'handshake')).toBe(true));
    fromWallet({ kind: 'handshake-ack', ok: true, walletVersion: 'test' });
    await vi.waitFor(() => expect(win.sent.some((m) => m.method === method)).toBe(true));
    win.closed = true;
    await vi.waitFor(async () => expect(await Promise.race([outcome, 'pending'])).not.toBe('pending'), { timeout: 3000 });
    return outcome;
  }

  it('ends a message signature as USER_REJECTED', async () => {
    const error = await restoredWithWindow(
      (adapter, session) => adapter.signMessage(ctx(), session, { message: 'hello' }),
      'signMessage',
    );
    expect(error).toMatchObject({ code: 'USER_REJECTED' });
  });

  it('ends a transaction as SUBMISSION_OUTCOME_UNKNOWN, never a rejection', async () => {
    const error = await restoredWithWindow(
      (adapter, session) => adapter.submitTransaction(ctx(), session, {
        signedTx: { partyId: 'cantor::alice', commandId: 'cmd-closed', commandsJson: '[]' },
      }),
      'signAndExecute',
    );
    expect(error).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: expect.objectContaining({ commandId: 'cmd-closed' }) });
  });
});

describe('Cantor8 reused wallet window closed (real SDK)', () => {
  it('ends a signature in the window the SDK reused from connect', async () => {
    const adapter = await tracked();
    const connecting = adapter.connect(ctx());
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    const win = windows[0]!;
    await approveConnect(win, 'cantor::alice');
    const connected = await connecting;
    const session = { partyId: connected.partyId, network: 'devnet' } as unknown as Session;
    const outcome = adapter.signMessage(ctx(), session, { message: 'hello' }).then(() => 'resolved', (error: unknown) => error);
    // The SDK posts to the still-open window without calling window.open.
    await vi.waitFor(() => expect(win.sent.some((m) => m.method === 'signMessage')).toBe(true));
    expect(windows).toHaveLength(1);
    win.closed = true;
    await vi.waitFor(async () => expect(await Promise.race([outcome, 'pending'])).not.toBe('pending'), { timeout: 3000 });
    expect(await outcome).toMatchObject({ code: 'USER_REJECTED' });
  });
});

describe('Cantor8 session ended by the SDK (real SDK)', () => {
  it('reports the stored login expiring during a live session as sessionExpired', async () => {
    seedVendorSession('cantor::alice', Date.now() + 1_000);
    const adapter = await tracked();
    const session = await adapter.restore(ctx(), persisted());
    expect(session).not.toBeNull();
    const expired: unknown[] = [];
    adapter.on('sessionExpired', (payload) => expired.push(payload));
    await vi.waitFor(() => expect(expired).toHaveLength(1), { timeout: 3000 });
    expect(expired[0]).toMatchObject({ walletId: 'cantor8', reason: 'authToken expired' });
    // The session is over: a later call does not reuse the dead provider.
    await expect(adapter.signMessage(ctx(), session!, { message: 'hello' })).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('does not report our own disconnect as sessionExpired', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await newAdapter();
    const session = await adapter.restore(ctx(), persisted());
    const expired: unknown[] = [];
    adapter.on('sessionExpired', (payload) => expired.push(payload));
    await adapter.disconnect(ctx(), session!);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(expired).toEqual([]);
  });
});

describe('Cantor8 connect with a stored vendor login (real SDK)', () => {
  it('opens the wallet window instead of reusing an expired stored login', async () => {
    seedVendorSession('cantor::alice', Date.now() - 60_000);
    // Backend unreachable: nothing but the stored expiry says the login is over.
    backend.unreachable.add('token-cantor::alice');
    const adapter = await tracked();
    const connecting = adapter.connect(ctx());
    const outcome = connecting.then((value) => value, (error) => error);
    await vi.waitFor(() => expect(windows).toHaveLength(1), { timeout: 1000 });
    await approveConnect(windows[0]!, 'cantor::bob');
    expect(await outcome).toMatchObject({ partyId: 'cantor::bob' });
  });

  it('opens the wallet window when the stored login was revoked', async () => {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    backend.revoked.add('token-cantor::alice');
    const adapter = await tracked();
    const connecting = adapter.connect(ctx());
    const outcome = connecting.then((value) => value, (error) => error);
    await vi.waitFor(() => expect(windows).toHaveLength(1), { timeout: 2000 });
    await approveConnect(windows[0]!, 'cantor::bob');
    expect(await outcome).toMatchObject({ partyId: 'cantor::bob' });
  });
});

describe('Cantor8 transaction status (real SDK)', () => {
  async function submitted(commandId: string) {
    seedVendorSession('cantor::alice', Date.now() + 3_600_000);
    const adapter = await tracked();
    const session = await adapter.restore(ctx(), persisted());
    expect(session).not.toBeNull();
    const events: Array<Record<string, unknown>> = [];
    adapter.on('txStatus', (payload) => events.push(payload as Record<string, unknown>));
    const submitting = adapter.submitTransaction(ctx(), session!, {
      signedTx: { partyId: 'cantor::alice', commandId, commandsJson: '[]' },
    });
    await vi.waitFor(() => expect(windows).toHaveLength(1));
    const win = windows[0]!;
    await vi.waitFor(() => expect(win.sent.some((m) => m.kind === 'handshake')).toBe(true));
    fromWallet({ kind: 'handshake-ack', ok: true, walletVersion: 'test' });
    await vi.waitFor(() => expect(win.sent.some((m) => m.method === 'signAndExecute')).toBe(true));
    const request = win.sent.find((m) => m.method === 'signAndExecute')!;
    fromWallet({ kind: 'response', id: request.id, result: null });
    await expect(submitting).resolves.toMatchObject({ commandId });
    return { adapter, events };
  }

  it('reports a confirmed transfer as committed with its ledger update id and command id', async () => {
    backend.transfer.set('cmd-1', 'success');
    backend.nodes = [{ offset: 101, nodeId: 0, updateId: UPDATE_ID, commandId: 'cmd-1', eventType: 'created', actingParties: [], payload: null }];
    const { events } = await submitted('cmd-1');
    fromWallet({ kind: 'event', event: { type: 'txInitiated', txId: 'cmd-1', partyId: 'cantor::alice' } });
    await vi.waitFor(() => expect(events.some((e) => e.status === 'committed')).toBe(true));
    expect(events.find((e) => e.status === 'committed')).toMatchObject({ commandId: 'cmd-1', updateId: UPDATE_ID });
  });

  it('reports a confirmed transfer it cannot find on the ledger as submitted, never committed', async () => {
    backend.transfer.set('cmd-2', 'success');
    const { events } = await submitted('cmd-2');
    fromWallet({ kind: 'event', event: { type: 'txInitiated', txId: 'cmd-2', partyId: 'cantor::alice' } });
    await vi.waitFor(() => expect(events.some((e) => e.walletStatus === 'confirmed')).toBe(true));
    expect(events.find((e) => e.walletStatus === 'confirmed')).toMatchObject({ status: 'submitted', commandId: 'cmd-2' });
    expect(events.some((e) => e.status === 'committed')).toBe(false);
  });

  it('forwards a failure the wallet backend reports, with the command id', async () => {
    backend.transfer.set('cmd-3', 'failed');
    const { events } = await submitted('cmd-3');
    fromWallet({ kind: 'event', event: { type: 'txInitiated', txId: 'cmd-3', partyId: 'cantor::alice' } });
    await vi.waitFor(() => expect(events.some((e) => e.status === 'failed')).toBe(true));
    expect(events.find((e) => e.status === 'failed')).toMatchObject({ commandId: 'cmd-3' });
  });

  it('does not report a definite failure when the status endpoint answers 404', async () => {
    backend.transfer.set('cmd-4', 404);
    const { events } = await submitted('cmd-4');
    fromWallet({ kind: 'event', event: { type: 'txInitiated', txId: 'cmd-4', partyId: 'cantor::alice' } });
    // The SDK turns the 404 into a synthetic `failed`; wait until it has been
    // emitted and re-checked (two status reads), then a little longer.
    await vi.waitFor(() => expect(backend.calls.filter((c) => c.includes('command_id=cmd-4')).length).toBeGreaterThanOrEqual(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.some((e) => e.status === 'failed')).toBe(false);
  });
});
