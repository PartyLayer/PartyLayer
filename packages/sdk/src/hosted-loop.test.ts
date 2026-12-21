// @vitest-environment jsdom
/**
 * Loop on the generic discovery path, end to end through `createPartyLayer`.
 *
 * `createLoopCip103Provider` and `createTransactionHandlers` are the vendor's
 * real code (the unbundled dist/cip103 modules of `@fivenorth/loop-sdk` 0.18).
 * Only the bridge beneath them, which talks to Loop's servers and WebSocket, is
 * faked, as in the bespoke adapter's own vendor harness. The client is the
 * default `createPartyLayer` client, which registers no LoopAdapter, and the
 * registry stub carries Loop as a discovery-adapter entry, so these tests drive
 * the hosted profile, the generic bridge and the native owner the default
 * client uses for Loop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { registryEntryToWalletInfo, type RegistryWalletEntry, type WalletRegistryV1 } from '@partylayer/registry-client';
import { toWalletId, type AdapterContext, type StorageAdapter } from '@partylayer/core';
import type { TxStatusEvent } from './events';

const vendor = vi.hoisted(() => ({ init: vi.fn(), logout: vi.fn(), getCip103Provider: vi.fn() }));
const dist = dirname(createRequire(import.meta.url).resolve('@fivenorth/loop-sdk'));
const fromVendor = (file: string) => import(/* @vite-ignore */ join(dist, file));
// The profile's error classes must be the ones the unbundled vendor modules
// throw, as they are in the shipped bundle.
vi.mock('@fivenorth/loop-sdk', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@fivenorth/loop-sdk');
  return { ...actual, ...(await fromVendor('errors.js')), loop: vendor };
});
vi.mock('#partylayer-hosted-loop', () => import('./hosted-loop'));

const { createPartyLayer } = await import('./client');
const { LOOP_WALLET_HOSTS } = await import('./hosted-loop');

const UPDATE_ID = `1220${'d'.repeat(64)}`;
const walletId = toWalletId('loop');
const command = { CreateCommand: { templateId: '#pkg:Module:Template', createArguments: {} } };
const vendorAccount = {
  party_id: 'alice::ns', public_key: 'pk',
  cip103: {
    primary: true, partyId: 'alice::ns', publicKey: 'pk', hint: 'alice', namespace: 'ns',
    status: 'allocated', networkId: 'canton:devnet', signingProviderId: 'loop',
  },
};
const storedSession = JSON.stringify({
  sessionId: 's-1', ticketId: 't-1', ticketAuthToken: 'ticket-token', authToken: 'auth', partyId: 'alice::ns', publicKey: 'pk',
});
const PAGE_KEY = Symbol.for('@partylayer/loop-page@1');

function readRegistry(channel: string): WalletRegistryV1 {
  const rel = `registry/v1/${channel}/registry.json`;
  const path = [resolve(process.cwd(), rel), resolve(process.cwd(), '../..', rel)].find((p) => existsSync(p));
  return JSON.parse(readFileSync(path!, 'utf8')) as WalletRegistryV1;
}

function loopEntry(): RegistryWalletEntry {
  const stable = readRegistry('stable');
  const current = stable.wallets.find((wallet) => wallet.id === 'loop')!;
  return {
    ...current,
    capabilities: { ...current.capabilities, ledgerApi: true, events: true },
    adapter: {
      type: '@fivenorth/loop-sdk', transport: 'discovery-adapter',
      config: { providerId: 'loop', ledgerApi: true }, networkHosts: { ...LOOP_WALLET_HOSTS },
    },
  } as RegistryWalletEntry;
}

function adapterContext(): AdapterContext {
  return {
    network: 'devnet', appName: 'Loop parity', origin: 'https://dapp.example',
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

type Bridge = Record<string, ReturnType<typeof vi.fn>>;
let bridge: Bridge;
let authorized: boolean;
let sessionChanged: Array<() => void>;
let errors: Record<string, new (...args: never[]) => Error>;
let createLoopCip103Provider: (bridge: unknown) => unknown;
let storage: StorageAdapter;
const clients: Array<ReturnType<typeof createPartyLayer>> = [];

/** A fresh vendor page: the bridge keeps Loop's stored session. */
function newPage(): void {
  delete (globalThis as Record<symbol, unknown>)[PAGE_KEY];
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('@partylayer/adapter-loop/runtimes@1')];
  sessionChanged = [];
  vendor.getCip103Provider.mockReturnValue(createLoopCip103Provider({ walletUrl: LOOP_WALLET_HOSTS.devnet, ...bridge }));
}

function client(
  network: 'devnet' | 'testnet' | 'mainnet' = 'devnet',
  { entry = loopEntry(), ...options }: { entry?: RegistryWalletEntry } & Partial<Parameters<typeof createPartyLayer>[0]> = {},
) {
  const c = createPartyLayer({
    network, app: { name: 'Loop parity', origin: 'https://dapp.example' }, storage,
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
    discovery: { announce: false },
    ...options,
  });
  const registry = { metadata: { channel: 'stable' }, wallets: [entry] } as unknown as WalletRegistryV1;
  vi.spyOn(c.registryClient, 'getRegistry').mockResolvedValue(registry);
  vi.spyOn(c.registryClient, 'getWallets').mockResolvedValue([registryEntryToWalletInfo(entry, 'stable')]);
  vi.spyOn(c.registryClient, 'getWalletEntry').mockResolvedValue(entry);
  clients.push(c);
  return c;
}

async function connected() {
  const c = client();
  const session = await c.connect({ walletId });
  return { c, session };
}

const submit = (c: ReturnType<typeof createPartyLayer>, commandId: string) =>
  c.submitTransaction({ signedTx: { commands: [command], commandId } }).catch((error: unknown) => error);

beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  storage = memoryStorage();
  authorized = false;
  errors = await fromVendor('errors.js');
  ({ createLoopCip103Provider } = await fromVendor('cip103/loop-adapter.js'));
  const accept = () => vendor.init.mock.calls.at(-1)?.[0].onAccept?.(legacy);
  bridge = {
    restore: vi.fn(async () => { if (!authorized && localStorage.getItem('loop_connect')) { authorized = true; accept(); } }),
    account: vi.fn(async () => (authorized ? vendorAccount : null)),
    providerStatus: vi.fn(async () => ({ network_id: 'canton:devnet', signing_provider_id: 'loop', is_network_connected: true })),
    connect: vi.fn(async () => { authorized = true; localStorage.setItem('loop_connect', storedSession); accept(); }),
    disconnect: vi.fn(async () => { authorized = false; localStorage.removeItem('loop_connect'); }),
    submitTransaction: vi.fn(),
    ledgerApi: vi.fn(async () => ({ response: '{"offset":7}' })),
    signMessage: vi.fn(async () => 'sig'),
    onSessionChanged: vi.fn((listener: () => void) => { sessionChanged.push(listener); }),
  };
  vendor.logout.mockImplementation(() => { authorized = false; localStorage.removeItem('loop_connect'); });
  legacy = { party_id: 'alice::ns' };
  newPage();
});
afterEach(() => {
  vi.useRealTimers();
  clients.splice(0).forEach((c) => c.destroy());
  localStorage.clear();
});
let legacy: Record<string, unknown>;

describe('Loop through the hosted profile and the generic discovery path', () => {
  // ── Connect, restore, disconnect ──

  it('connects through the vendor provider, initializing Loop once with the registry host', async () => {
    const c = client();
    expect(await c.listWallets()).toContainEqual(expect.objectContaining({ walletId }));
    // Listing and warming the picker leave Loop alone; the click initializes it.
    expect(vendor.init).not.toHaveBeenCalled();
    const session = await c.connect({ walletId });
    // The session records the network Loop reports.
    expect(session).toMatchObject({ walletId, partyId: 'alice::ns', network: 'canton:devnet' });
    expect(vendor.init).toHaveBeenCalledTimes(1);
    expect(vendor.init.mock.calls[0][0]).toMatchObject({
      appName: 'Loop parity', network: 'devnet', walletUrl: LOOP_WALLET_HOSTS.devnet,
      options: { openMode: 'popup', requestSigningMode: 'popup' },
    });
    expect(bridge.connect).toHaveBeenCalledTimes(1);
    // Never faked: Loop's CIP-0103 account carries no preapproval report.
    expect(session.hasPreapproval).toBeUndefined();
    expect(session.utilityPreapprovalAdmins).toBeUndefined();
    expect(session.capabilitiesSnapshot).toEqual(expect.arrayContaining(['restore', 'ledgerApi', 'events', 'transfer']));
    expect(session.capabilitiesSnapshot).not.toContain('signTransaction');
  });

  it('refuses a connection Loop reports as not authorized', async () => {
    bridge.connect.mockImplementationOnce(async () => {});
    await expect(client().connect({ walletId })).rejects.toThrow();
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });

  it('closes an unapproved connect attempt and drops its ticket', async () => {
    bridge.connect.mockImplementationOnce(async () => {
      localStorage.setItem('loop_connect', JSON.stringify({ sessionId: 's-2', ticketId: 't-2', ticketAuthToken: 'x' }));
      throw Object.assign(new Error('Connection approval timed out'), { code: -32002 });
    });
    await expect(client().connect({ walletId })).rejects.toThrow();
    expect(vendor.logout).toHaveBeenCalled();
    expect(localStorage.getItem('loop_connect')).toBeNull();
  });

  it('never treats a closed Loop window as a refusal: Loop approves over its own socket', async () => {
    const popup = { closed: false, close() { this.closed = true; } };
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    let approve!: () => void;
    bridge.connect.mockImplementationOnce(() => {
      window.open(LOOP_WALLET_HOSTS.devnet, '_blank');
      return new Promise<void>((resolve) => { approve = () => { authorized = true; localStorage.setItem('loop_connect', storedSession); resolve(); }; });
    });
    const c = client();
    const connecting = c.connect({ walletId });
    await vi.waitFor(() => expect(window.open).toHaveBeenCalled());
    popup.close();
    await new Promise((resolve) => setTimeout(resolve, 600));
    approve();
    await expect(connecting).resolves.toMatchObject({ partyId: 'alice::ns' });
  });

  it('restores after a reload, silently and without a second connect', async () => {
    const { c, session } = await connected();
    c.destroy();
    expect(vendor.logout).not.toHaveBeenCalled();
    expect(bridge.disconnect).not.toHaveBeenCalled();
    newPage();
    authorized = false; // The new page's vendor restores from its storage.
    const reloaded = client();
    await vi.waitFor(async () => expect(await reloaded.getActiveSession()).toMatchObject({
      walletId, partyId: 'alice::ns', sessionId: session.sessionId,
    }));
    expect(bridge.connect).toHaveBeenCalledTimes(1);
    expect(bridge.restore).toHaveBeenCalled();
    expect(vendor.init).toHaveBeenCalledTimes(2);
  });

  it('restores on a recreated client on the same page without a second init', async () => {
    const { c, session } = await connected();
    c.destroy();
    const replacement = client();
    await vi.waitFor(async () => expect(await replacement.getActiveSession()).toMatchObject({ sessionId: session.sessionId }));
    await expect(replacement.asProvider().request({
      method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' },
    })).resolves.toBeDefined();
    expect(vendor.init).toHaveBeenCalledTimes(1);
    expect(vendor.logout).not.toHaveBeenCalled();
  });

  it('refuses to restore a session Loop no longer authorizes', async () => {
    const { c } = await connected();
    c.destroy();
    newPage();
    authorized = false;
    localStorage.removeItem('loop_connect');
    const reloaded = client();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await vi.waitFor(async () => expect(await reloaded.getActiveSession()).toBeNull());
  });

  it('keeps Loop\'s authorization when a restore fails transiently', async () => {
    const { c } = await connected();
    c.destroy();
    newPage();
    authorized = false;
    bridge.restore.mockRejectedValue(new TypeError('Failed to fetch'));
    const reloaded = client();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await reloaded.getActiveSession()).toBeNull();
    expect(vendor.logout).not.toHaveBeenCalled();
    expect(bridge.disconnect).not.toHaveBeenCalled();
    expect(localStorage.getItem('loop_connect')).toBe(storedSession);
  });

  it('disconnects through Loop and expires nothing', async () => {
    const { c } = await connected();
    const expired = vi.fn();
    c.on('session:expired', expired);
    await c.disconnect();
    expect(bridge.disconnect).toHaveBeenCalledTimes(1);
    expect(await c.getActiveSession()).toBeNull();
    expect(expired).not.toHaveBeenCalled();
    expect(localStorage.getItem('loop_connect')).toBeNull();
  });

  it('clears Loop\'s local authorization when revocation fails', async () => {
    const { c } = await connected();
    bridge.disconnect.mockRejectedValueOnce(new Error('ticket server unreachable'));
    await c.disconnect().catch(() => {});
    expect(await c.getActiveSession()).toBeNull();
    expect(vendor.logout).toHaveBeenCalled();
    expect(localStorage.getItem('loop_connect')).toBeNull();
  });

  it('refuses a second Loop network on the same page before initializing again', async () => {
    await connected();
    const other = client('mainnet');
    await expect(other.connect({ walletId })).rejects.toThrow();
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });

  // ── Status changes ──

  it('keeps the session when Loop reports the ledger unreachable (isNetworkConnected: false)', async () => {
    const { c } = await connected();
    const expired = vi.fn();
    c.on('session:expired', expired);
    bridge.providerStatus.mockResolvedValue({
      network_id: 'canton:devnet', signing_provider_id: 'loop', is_network_connected: false, network_reason: 'ledger down',
    });
    for (const listener of sessionChanged) listener();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(expired).not.toHaveBeenCalled();
    expect(await c.getActiveSession()).toMatchObject({ partyId: 'alice::ns' });
    await expect(c.signMessage({ message: 'still here' })).resolves.toMatchObject({ signature: 'sig' });
  });

  it('ends the session when Loop drops the account', async () => {
    const { c } = await connected();
    const ended = vi.fn();
    c.on('session:expired', ended);
    c.on('session:disconnected', ended);
    authorized = false;
    for (const listener of sessionChanged) listener();
    await vi.waitFor(() => expect(ended).toHaveBeenCalled());
    expect(await c.getActiveSession()).toBeNull();
  });

  // ── Signing and submission ──

  it('signs a message through the vendor provider', async () => {
    const { c } = await connected();
    await expect(c.signMessage({ message: 'hello' })).resolves.toMatchObject({ signature: 'sig', partyId: 'alice::ns', message: 'hello' });
    expect(bridge.signMessage).toHaveBeenCalledWith('hello');
  });

  it('refuses a message signature answer without a signature', async () => {
    const { c } = await connected();
    bridge.signMessage.mockResolvedValueOnce({ status: 'ok' });
    await expect(c.signMessage({ message: 'hello' })).rejects.toThrow();
  });

  it('submits once with prepareExecuteAndWait and reports the update id', async () => {
    const { c } = await connected();
    const statuses: TxStatusEvent[] = [];
    c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
    bridge.submitTransaction.mockImplementationOnce(async (payload: { commandId: string }, progress: (data: unknown) => boolean) => {
      progress({ status: 'signed', signature: 'sig', party: 'alice::ns', signed_by: 'ns' });
      return { status: 'succeeded', update_id: UPDATE_ID, update_data: { updateId: UPDATE_ID, offset: 9 }, command_id: payload.commandId };
    });
    const receipt = await c.submitTransaction({ signedTx: { commands: [command], commandId: 'cmd-ok' } });
    expect(receipt).toMatchObject({ updateId: UPDATE_ID, commandId: 'cmd-ok' });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
    expect(bridge.submitTransaction.mock.calls[0][0]).toMatchObject({ commands: [command], commandId: 'cmd-ok', actAs: ['alice::ns'] });
    // Loop's `signed` event is reported as submitted, its signature kept in raw.
    expect(statuses.find((event) => event.status === 'submitted')).toMatchObject({
      commandId: 'cmd-ok', raw: { event: { raw: { status: 'signed', payload: { signature: 'sig', signedBy: 'ns' } } } },
    });
    expect(statuses.filter((event) => event.status === 'committed')).toHaveLength(1);
  });

  it('keeps a closed signing window during a submission as an unknown outcome', async () => {
    const { c } = await connected();
    const statuses: TxStatusEvent[] = [];
    c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
    bridge.submitTransaction.mockRejectedValueOnce(new errors.PopupClosedError());
    expect(await submit(c, 'cmd-closed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-closed' } });
    expect(statuses.filter((event) => event.status === 'failed' || event.status === 'rejected')).toEqual([]);
  });

  it('keeps a submission whose Loop session ended after sending as an unknown outcome', async () => {
    const { c } = await connected();
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RejectRequestError('Wallet session ended' as never, 'SESSION_EXPIRED' as never));
    expect(await submit(c, 'cmd-ended')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });

  it('keeps any other failure after the request started as an unknown outcome', async () => {
    const { c } = await connected();
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RequestTimeoutError(300_000 as never));
    expect(await submit(c, 'cmd-timeout')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    bridge.submitTransaction.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await submit(c, 'cmd-other')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });

  it('reports the wallet\'s refusal as rejected once, although Loop also pushes failed', async () => {
    const { c } = await connected();
    const statuses: TxStatusEvent[] = [];
    c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RejectRequestError('User rejected' as never));
    expect(await submit(c, 'cmd-refused')).toMatchObject({ code: 'USER_REJECTED' });
    const terminal = statuses.filter((event) => ['failed', 'rejected', 'committed'].includes(event.status));
    expect(terminal).toEqual([expect.objectContaining({ status: 'rejected' })]);
  });

  it('reports a ledger rejection as failed once', async () => {
    const { c } = await connected();
    const statuses: TxStatusEvent[] = [];
    c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
    bridge.submitTransaction.mockImplementationOnce(async () => ({ status: 'failed' }));
    expect(await submit(c, 'cmd-ledger')).toMatchObject({ details: { transactionStatus: 'failed' } });
    expect(statuses.filter((event) => event.status === 'failed')).toHaveLength(1);
  });

  it('keeps a reused command id unknown when Loop refuses it as already used', async () => {
    const { c } = await connected();
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RequestTimeoutError(300_000 as never));
    expect(await submit(c, 'cmd-maybe')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    // Loop remembers the id and refuses it with -32602 "Command ID was already used".
    const retry = await submit(c, 'cmd-maybe');
    expect(retry).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-maybe' } });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps a retry after a signed-then-refused command unknown', async () => {
    const { c } = await connected();
    bridge.submitTransaction.mockImplementationOnce(async (_payload: unknown, progress: (data: unknown) => boolean) => {
      progress({ status: 'signed', signature: 'sig', party: 'alice::ns', signed_by: 'ns' });
      throw new errors.RejectRequestError('rejected after signing' as never);
    });
    expect(await submit(c, 'cmd-signed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(await submit(c, 'cmd-signed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });

  it('refuses a second submission of a command id still in flight, before Loop sees it, as unknown', async () => {
    const { c } = await connected();
    let finish!: (value: unknown) => void;
    bridge.submitTransaction.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = submit(c, 'cmd-dup');
    await vi.waitFor(() => expect(bridge.submitTransaction).toHaveBeenCalledTimes(1));
    const second = await submit(c, 'cmd-dup');
    // The first call may still commit, so the command's outcome is unknown.
    expect(second).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
    finish({ status: 'succeeded', update_id: UPDATE_ID, update_data: { updateId: UPDATE_ID, offset: 1 } });
    await expect(first).resolves.toMatchObject({ updateId: UPDATE_ID });
  });

  // ── Ledger API ──

  it('forwards ledgerApi body, query and path to Loop\'s proxy and unwraps the response once', async () => {
    const { c } = await connected();
    await expect(c.ledgerApi({
      requestMethod: 'POST', resource: '/v2/state/active-contracts?limit=5', body: { filter: {} }, path: { id: 'x' },
    })).resolves.toEqual({ response: '{"offset":7}' });
    expect(bridge.ledgerApi).toHaveBeenCalledTimes(1);
    expect(bridge.ledgerApi).toHaveBeenCalledWith({
      requestMethod: 'post', resource: '/v2/state/active-contracts', body: { filter: {} }, query: { limit: '5' }, path: { id: 'x' },
    });
  });

  it('reports Loop\'s ledger proxy HTTP 429 as RATE_LIMITED on every read path, keeps the session, and never retries', async () => {
    const { c } = await connected();
    // Loop's real Connection.ledgerApi answering a 429 from /api/v1/.connect/ledger-api.
    const { Connection } = await fromVendor('connection.js');
    const proxy = vi.fn(async () => new Response('{}', { status: 429 }));
    bridge.ledgerApi.mockImplementation(async (request: unknown) => {
      vi.stubGlobal('fetch', proxy);
      try { return await new Connection({ network: 'devnet' }).ledgerApi('auth', request); } finally { vi.unstubAllGlobals(); }
    });
    const expired = vi.fn();
    c.on('session:expired', expired);
    const read = { requestMethod: 'GET', resource: '/v2/state/ledger-end' } as const;

    await expect(c.ledgerApi(read)).rejects.toMatchObject({ code: 'RATE_LIMITED', details: { rpcCode: -32005, walletRpcCode: -32005 } });
    // The CIP-0103 surface keeps Loop's own code.
    await expect(c.asProvider().request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } }))
      .rejects.toMatchObject({ code: -32005 });
    const { createWalletLedgerReader } = await import('./wallet-ledger-reader');
    await expect(createWalletLedgerReader(c, { networkId: 'canton:devnet', holdingInterfaceId: 'abc123:Splice.Api.Token.HoldingV1:Holding' }).readHoldings())
      .rejects.toMatchObject({ code: 'RATE_LIMITED', details: { rpcCode: -32005 } });
    // One proxy request per read: nothing retried.
    expect(proxy).toHaveBeenCalledTimes(3);
    expect(expired).not.toHaveBeenCalled();
    expect(await c.getActiveSession()).toMatchObject({ walletId, partyId: 'alice::ns' });
  });

  it('asks Loop\'s proxy once for concurrent identical reads, on client.ledgerApi and on asProvider()', async () => {
    const { c } = await connected();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    bridge.ledgerApi.mockImplementation(async () => { await gate; return { response: '{"offset":7}' }; });
    const read = { requestMethod: 'GET', resource: '/v2/state/ledger-end' } as const;
    const viaClient = Array.from({ length: 3 }, () => c.ledgerApi(read));
    const viaProvider = Array.from({ length: 3 }, () => c.asProvider().request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } }));
    await vi.waitFor(() => expect(bridge.ledgerApi).toHaveBeenCalledTimes(2));
    release();
    await Promise.all([...viaClient, ...viaProvider]);
    // One for the three client.ledgerApi reads, one for the three asProvider() reads.
    expect(bridge.ledgerApi).toHaveBeenCalledTimes(2);
  });

  // ── A session Loop ends while a transaction is pending ──

  it.each([
    ['LOGGED_OUT', false], ['LOGGED_OUT', true],
    ['SESSION_EXPIRED', false], ['SESSION_EXPIRED', true],
    ['UNAUTHORIZED', false], ['UNAUTHORIZED', true],
  ] as const)('keeps a server-sent %s after sending (signed: %s) an unknown outcome', async (code, signed) => {
    const { c } = await connected();
    const statuses: TxStatusEvent[] = [];
    c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
    bridge.submitTransaction.mockImplementationOnce(async (_payload: unknown, progress: (data: unknown) => boolean) => {
      if (signed) progress({ status: 'signed', signature: 'sig', party: 'alice::ns', signed_by: 'ns' });
      // Loop's Provider rejects a request the server answers with an unauthorized code.
      throw new errors.UnauthorizedError(code as never);
    });
    expect(await submit(c, `cmd-${code}`)).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: `cmd-${code}` } });
    expect(statuses.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
    // Loop remembers the id: a retry stays unknown and is not sent again.
    expect(await submit(c, `cmd-${code}`)).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the account is not allocated', () => {
      bridge.account.mockResolvedValue({ ...vendorAccount, cip103: { ...vendorAccount.cip103, status: 'initialized' } });
    }, {}],
    ['the parties do not match the account', () => {}, { actAs: ['bob::ns'] }],
  ])('keeps a 4100 Loop raises before sending, when %s, definite', async (_name, arrange, extra) => {
    const { c } = await connected();
    arrange();
    const error = await c.submitTransaction({ signedTx: { commands: [command], commandId: 'cmd-pre', ...extra } }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: unknown }).code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(bridge.submitTransaction).not.toHaveBeenCalled();
  });

  it('reports "Another transaction is awaiting completion" as not sent, so its command id can still end', async () => {
    const { c } = await connected();
    const statuses: TxStatusEvent[] = [];
    c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
    let finish!: (value: unknown) => void;
    bridge.submitTransaction.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = submit(c, 'cmd-a');
    await vi.waitFor(() => expect(bridge.submitTransaction).toHaveBeenCalledTimes(1));
    const busy = await submit(c, 'cmd-b');
    expect(busy).toMatchObject({ details: { submitted: false } });
    expect((busy as { code?: unknown }).code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
    finish({ status: 'succeeded', update_id: UPDATE_ID, update_data: { updateId: UPDATE_ID, offset: 1 } });
    await expect(first).resolves.toMatchObject({ updateId: UPDATE_ID });
    // cmd-b never left the page: a ledger rejection of its first real send is definite.
    bridge.submitTransaction.mockImplementationOnce(async () => ({ status: 'failed' }));
    expect(await submit(c, 'cmd-b')).toMatchObject({ details: { transactionStatus: 'failed' } });
    expect(statuses.filter((event) => event.status === 'failed' && event.commandId === 'cmd-b')).toHaveLength(1);
  });

  // ── One Loop integration per page ──

  it('refuses the deprecated LoopAdapter after the generic path initialized Loop', async () => {
    await connected();
    const { LoopAdapter } = await import('@partylayer/adapter-loop');
    await expect(new LoopAdapter().connect(adapterContext())).rejects.toThrow(/generic Loop path/);
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });

  it('refuses the generic path after the deprecated LoopAdapter initialized Loop', async () => {
    const { LoopAdapter } = await import('@partylayer/adapter-loop');
    const legacyAdapter = new LoopAdapter();
    // LoopAdapter initializes Loop before it waits for the user.
    void legacyAdapter.connect(adapterContext()).catch(() => {});
    await vi.waitFor(() => expect(vendor.init).toHaveBeenCalledTimes(1));
    await expect(client().connect({ walletId })).rejects.toThrow(/deprecated LoopAdapter/);
    expect(vendor.init).toHaveBeenCalledTimes(1);
  });

  it('an app that passes the deprecated LoopAdapter keeps it: the loader is shadowed and Loop is initialized once', async () => {
    const { LoopAdapter } = await import('@partylayer/adapter-loop');
    const legacyAdapter = new LoopAdapter();
    const connect = vi.spyOn(legacyAdapter, 'connect').mockResolvedValue({
      partyId: 'alice::ns' as never, session: { network: 'devnet' }, capabilities: legacyAdapter.getCapabilities(),
    } as never);
    const c = client('devnet', { additionalAdapters: [legacyAdapter] });
    expect(await c.listWallets()).toContainEqual(expect.objectContaining({ walletId }));
    expect(c.getAdapter('loop')).toBe(legacyAdapter);
    await c.connect({ walletId });
    expect(connect).toHaveBeenCalledTimes(1);
    // The hosted profile never claimed the page, so it never initialized Loop.
    expect((globalThis as Record<symbol, WeakMap<object, unknown> | undefined>)[PAGE_KEY]?.has(vendor)).toBeFalsy();
    expect(vendor.init).not.toHaveBeenCalled();
    expect(bridge.connect).not.toHaveBeenCalled();
  });

  // ── Upgrading from the bundled LoopAdapter ──

  it('the registry entry published before this path (no transport, no hosts) connects on the vendor hosts', async () => {
    const published = readRegistry('stable').wallets.find((wallet) => wallet.id === 'loop')!;
    const entry = published.adapter?.transport === 'discovery-adapter'
      ? { ...published, adapter: { type: '@partylayer/adapter-loop' } } as RegistryWalletEntry
      : published;
    const c = client('devnet', { entry });
    expect(await c.listWallets()).toContainEqual(expect.objectContaining({ walletId }));
    await expect(c.connect({ walletId })).resolves.toMatchObject({ partyId: 'alice::ns' });
    expect(vendor.init.mock.calls[0][0]).toMatchObject({ walletUrl: LOOP_WALLET_HOSTS.devnet });
  });

  it('a session the bundled LoopAdapter saved signs out once, keeps Loop\'s authorization, and the reconnect shows no QR', async () => {
    const { session } = await connected();
    clients.splice(0).forEach((c) => c.destroy());
    // What LoopAdapter saved: the same session without the native-owner marker.
    const saved = JSON.parse((await storage.get('active_session'))!) as Record<string, unknown>;
    expect(saved.partylayerNativeConnection).toBe(true);
    delete saved.partylayerNativeConnection;
    await storage.set('active_session', JSON.stringify(saved));
    // Nor did LoopAdapter ever run the official discovery client, whose page hint names the wallet.
    expect(JSON.parse(localStorage.getItem('splice_discovery_client_session')!)).toMatchObject({ providerId: 'loop' });
    localStorage.removeItem('splice_discovery_client_session');
    const loopSession = localStorage.getItem('loop_connect');
    // Loop's own connect() runs its silent autoConnect first and shows a QR only
    // without an authorized stored session (@fivenorth/loop-sdk 0.18 dist/index.js:4632-4660).
    let qr = 0;
    bridge.connect.mockImplementation(async () => {
      await bridge.restore();
      if (!authorized) { qr++; authorized = true; localStorage.setItem('loop_connect', storedSession); }
      vendor.init.mock.calls.at(-1)?.[0].onAccept?.(legacy);
    });
    newPage();
    authorized = false;
    const reloaded = client();
    const expired = vi.fn();
    reloaded.on('session:expired', expired);
    await reloaded.listWallets();
    await vi.waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    expect(await reloaded.getActiveSession()).toBeNull();
    // PartyLayer's sign-out leaves Loop's own authorization in place.
    expect(vendor.logout).not.toHaveBeenCalled();
    expect(bridge.disconnect).not.toHaveBeenCalled();
    expect(localStorage.getItem('loop_connect')).toBe(loopSession);
    const reconnected = await reloaded.connect({ walletId });
    expect(reconnected).toMatchObject({ walletId, partyId: session.partyId });
    expect(qr).toBe(0);
    // Saved with the marker now: the next reload restores without a click.
    expect(JSON.parse((await storage.get('active_session'))!).partylayerNativeConnection).toBe(true);
  });

  // ── Typed transfer through the profile hook ──

  describe('typed transfer', () => {
    const PREPARED = {
      actAs: ['alice::ns'], readAs: ['alice::ns'], synchronizerId: 'sync::1',
      commands: [{ ExerciseCommand: { templateId: '#t:M:T', choice: 'TransferFactory_Transfer' } }],
      disclosedContracts: [], packageIdSelectionPreference: [],
    };
    const intent = { receiver: 'bob::ns', amount: '1', instrumentId: { id: 'Amulet', admin: 'dso::ns' } };
    let ws: { readyState: number; send: ReturnType<typeof vi.fn> };
    let connection: { ws: typeof ws | null; prepareTransfer: ReturnType<typeof vi.fn>; reconnect: ReturnType<typeof vi.fn> };
    let popup: { closed: boolean };
    let provider: { handleResponse: (message: unknown) => void };
    let quiet: Array<{ mockRestore: () => void }>;

    beforeEach(async () => {
      const { Provider } = await fromVendor('provider.js');
      ws = { readyState: WebSocket.OPEN, send: vi.fn() };
      connection = { ws, prepareTransfer: vi.fn().mockResolvedValue(PREPARED), reconnect: vi.fn() };
      popup = { closed: false };
      provider = new Provider({
        connection, party_id: 'alice::ns', public_key: 'pk', auth_token: 'token', hooks: { onRequestStart: () => popup },
      });
      legacy = provider as unknown as Record<string, unknown>;
      // Loop's Provider logs every frame and failure to the console.
      quiet = [vi.spyOn(console, 'log').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    });
    afterEach(() => { for (const spy of quiet) spy.mockRestore(); });

    /** Start a transfer and wait until Loop has written it to the WebSocket. */
    async function start(c: ReturnType<typeof createPartyLayer>) {
      const outcome = c.requestTransfer(intent as never).catch((error: unknown) => error);
      await vi.waitFor(() => expect(ws.send).toHaveBeenCalled());
      return { outcome, request: JSON.parse(ws.send.mock.calls[0][0]) };
    }

    it('reports a commit only with Loop\'s 1220 update id, once', async () => {
      const { c } = await connected();
      const statuses: TxStatusEvent[] = [];
      c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
      const { outcome, request } = await start(c);
      expect(request).toMatchObject({ type: 'run_transaction', payload: { ...PREPARED, execution_mode: 'wait', commandId: expect.any(String) } });
      const commandId = request.payload.commandId;
      provider.handleResponse({ request_id: request.request_id, type: 'transaction_completed', payload: {
        command_id: commandId, update_id: UPDATE_ID, update_data: { updateId: UPDATE_ID, offset: 9 }, status: 'succeeded',
      } });
      expect(await outcome).toEqual({ updateId: UPDATE_ID, commandId, completionOffset: 9, partyId: 'alice::ns' });
      expect(statuses).toEqual([expect.objectContaining({ status: 'committed', commandId, updateId: UPDATE_ID })]);
      expect(ws.send).toHaveBeenCalledTimes(1);
    });

    it('reports a completion without a 1220 update id as unknown, never committed', async () => {
      const { c } = await connected();
      const statuses: TxStatusEvent[] = [];
      c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
      const { outcome, request } = await start(c);
      provider.handleResponse({ request_id: request.request_id, type: 'transaction_completed', payload: {
        command_id: request.payload.commandId, update_id: 'submission-123', status: 'succeeded',
      } });
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      expect(statuses.some((event) => event.status === 'committed' || event.status === 'failed')).toBe(false);
    });

    it.each([
      ['the signing window is closed', () => { popup.closed = true; }],
      ['Loop ends the session', () => {
        (provider as unknown as { rejectPendingRequests(code: string, message: string): void })
          .rejectPendingRequests('SESSION_EXPIRED', 'Wallet session ended');
      }],
    ])('reports an unknown outcome when %s after sending', async (_name, end) => {
      const { c } = await connected();
      const statuses: TxStatusEvent[] = [];
      c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
      const { outcome, request } = await start(c);
      end();
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: request.payload.commandId } });
      expect(statuses.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
    });

    it('reports the wallet refusing before signing as USER_REJECTED, with one rejected status', async () => {
      const { c } = await connected();
      const statuses: TxStatusEvent[] = [];
      c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
      const { outcome, request } = await start(c);
      provider.handleResponse({ request_id: request.request_id, type: 'reject_request', payload: { message: 'User rejected the request' } });
      expect(await outcome).toMatchObject({ code: 'USER_REJECTED', details: { submitted: false, commandId: request.payload.commandId } });
      expect(statuses).toEqual([expect.objectContaining({ status: 'rejected', commandId: request.payload.commandId })]);
    });

    it('reports a refusal after a signed frame as an unknown outcome', async () => {
      const { c } = await connected();
      const { outcome, request } = await start(c);
      provider.handleResponse({ type: 'transaction_progress', payload: { request_id: request.request_id, status: 'signed' } });
      provider.handleResponse({ request_id: request.request_id, type: 'reject_request', payload: { message: 'Submission failed' } });
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: request.payload.commandId } });
    });

    it('reports Loop\'s failed result as a definite failure', async () => {
      const { c } = await connected();
      const statuses: TxStatusEvent[] = [];
      c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
      const { outcome, request } = await start(c);
      provider.handleResponse({ request_id: request.request_id, type: 'transaction_completed', payload: {
        command_id: request.payload.commandId, status: 'failed', error_message: 'insufficient funds',
      } });
      expect(await outcome).toMatchObject({ code: 'TRANSACTION_REJECTED', details: { transactionStatus: 'failed' } });
      expect(statuses.filter((event) => event.status === 'failed')).toHaveLength(1);
    });

    it('reports a failed preparation as not sent, without contacting the wallet', async () => {
      const { c } = await connected();
      connection.prepareTransfer.mockRejectedValueOnce(new Error('Insufficient balance'));
      const error = await c.requestTransfer(intent as never).catch((e: unknown) => e);
      expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false }, message: expect.stringMatching(/Insufficient balance/) });
      expect((error as { code?: unknown }).code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
      expect(ws.send).not.toHaveBeenCalled();
    });

    it.each([
      ['before', false], ['after', true],
    ])('reports a server-sent LOGGED_OUT %s a signed frame as an unknown outcome', async (_when, signed) => {
      const { c } = await connected();
      const statuses: TxStatusEvent[] = [];
      c.on('tx:status', (event) => statuses.push(event as TxStatusEvent));
      const { outcome, request } = await start(c);
      if (signed) provider.handleResponse({ type: 'transaction_progress', payload: { request_id: request.request_id, status: 'signed' } });
      provider.handleResponse({ request_id: request.request_id, type: 'error', error: { code: 'LOGGED_OUT' } });
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: request.payload.commandId } });
      expect(statuses.some((event) => event.status === 'failed' || event.status === 'rejected')).toBe(false);
    });

    it('reports a reject_request carrying a session-ended code as an unknown outcome, not a refusal', async () => {
      const { c } = await connected();
      const { outcome, request } = await start(c);
      provider.handleResponse({ request_id: request.request_id, type: 'reject_request', payload: { code: 'LOGGED_OUT', message: 'Logged out' } });
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    });

    it('reports a logout before the transfer reaches the wallet as not sent', async () => {
      const { c } = await connected();
      connection.prepareTransfer.mockRejectedValueOnce(new errors.UnauthorizedError('LOGGED_OUT' as never));
      const error = await c.requestTransfer(intent as never).catch((e: unknown) => e);
      expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false } });
      expect(ws.send).not.toHaveBeenCalled();
    });

    it('refuses metadata Loop cannot carry instead of dropping it', async () => {
      const { c } = await connected();
      const error = await c.requestTransfer({ ...intent, meta: { memo: 'a', other: 'b' } } as never).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'CAPABILITY_NOT_SUPPORTED' });
      expect(connection.prepareTransfer).not.toHaveBeenCalled();
    });
  });
});

describe('Loop wallet hosts', () => {
  it.each(['devnet', 'testnet', 'mainnet'] as const)('the %s host is the vendor\'s own default wallet origin', async (network) => {
    const { Connection } = await fromVendor('connection.js');
    expect(new Connection({ network }).walletUrl).toBe(LOOP_WALLET_HOSTS[network]);
  });

  it.each(['stable', 'beta'])('a %s registry entry for Loop names the vendor hosts, or none (the loader then uses them)', (channel) => {
    const registry = readRegistry(channel);
    const entry = registry.wallets.find((wallet) => wallet.id === 'loop')!;
    if (entry.adapter?.networkHosts === undefined) {
      expect(entry.adapter?.transport).toBeUndefined();
      return;
    }
    expect(entry.adapter.transport).toBe('discovery-adapter');
    expect(entry.adapter.networkHosts).toEqual(LOOP_WALLET_HOSTS);
  });

  it('the loader hands the vendor hosts to the bridge as its defaults', async () => {
    const { loadDefaultWallet } = await import('./default-wallets');
    const factory = await loadDefaultWallet('loop', {
      network: 'devnet', app: { name: 'Loop parity' },
    } as Parameters<typeof loadDefaultWallet>[1], 'https://dapp.example');
    expect(factory).toMatchObject({ providerId: 'loop', defaultNetworkHosts: LOOP_WALLET_HOSTS });
  });
});
