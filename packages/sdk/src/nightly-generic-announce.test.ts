// @vitest-environment jsdom
/**
 * Nightly on the generic CIP-0103 announce path, the default client's path.
 *
 * The default client registers no NightlyAdapter. These tests drive it with a
 * registry carrying the PROPOSED `nightly` announce entry and a fake extension
 * that reproduces what the Nightly Chrome extension 1.51.54 does on the page.
 *
 * What the fake reproduces (read from the extension's inject runtime, 1.51.54):
 *  - `window.nightly = <multichain object>` and `window.canton = nightly.canton`,
 *    assigned unconditionally (it replaces another wallet's `window.canton`).
 *  - Announces `{ id: 'nightly', name: 'Nightly', icon, target: 'nightly' }` on
 *    `canton:announceProvider` once at injection and on every
 *    `canton:requestProvider`.
 *  - Serves SPLICE_WALLET_REQUEST messages whose target is absent or 'nightly'
 *    and that carry a JSON-RPC id; ignores messages from another window. Answers
 *    with SPLICE_WALLET_RESPONSE `{ id, jsonrpc, result | error }` and NO target.
 *  - Errors: "Unsupported method" -> -32601, "Invalid params" -> -32602, a
 *    message matching /reject|denied|declin|cancel/i -> 4001, anything else
 *    -> -32603. It never answers -32002 or -32003 itself.
 *  - Pushes statusChanged, accountsChanged and txChanged as SPLICE_WALLET_REQUEST
 *    notifications (no id) with target 'nightly'.
 *  - `connect` resolves even when refused: `{ isConnected: false, reason, ... }`.
 *  - status/getActiveNetwork report `canton:mainnet` (only `canton:local` otherwise).
 *  - prepareExecute and prepareExecuteAndWait both run prepare -> sign the hash
 *    -> POST /executeSubmission, pushing txChanged pending, signed, executed, or
 *    `failed` from a catch-all on ANY error; prepareExecute then returns null
 *    and prepareExecuteAndWait returns `{ tx }`.
 *  - Connection state lives in the page: a reload starts disconnected, and the
 *    extension never auto-approves a Canton connect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  NetworkMismatchError,
  type StorageAdapter,
} from '@partylayer/core';
import { EXTENSION_APPROVAL_TIMEOUT_MS } from '@partylayer/provider';
import type { RegistryWalletEntry } from '@partylayer/registry-client';
import { NightlyAdapter } from '@partylayer/adapter-nightly';
import { PartyLayerClientBase } from './client-base';
import { createPartyLayer } from './client';
import { DefaultCrypto } from './adapters';
import { GenericAnnounceAdapter, announceConfigFromRegistry } from './announce-adapter';

const ORIGIN = 'https://nightly-generic.example.com';
const NIGHTLY_PARTY = 'nightly-user::1220' + 'ab'.repeat(32);
const OTHER_PARTY = 'nightly-other::1220' + 'cd'.repeat(32);
// Canton update ids are SHA-256 multihashes (1220 + 64 hex).
const UPDATE_ID = '1220' + '7e'.repeat(32);
const SEND_ID = 'ldmohiccoioolenadmogclhoklmanpgi';

/** The PROPOSED registry entry (stable and beta are identical; see the PR notes). */
const PROPOSED_NIGHTLY: RegistryWalletEntry = {
  id: 'nightly',
  name: 'Nightly',
  description: 'Nightly Multichain Wallet for Canton Network',
  homepage: 'https://nightly.app',
  icon: 'https://registry.partylayer.xyz/wallets/nightly.png',
  supportedNetworks: ['mainnet'],
  capabilities: {
    signMessage: true,
    signTransaction: false,
    submitTransaction: true,
    transactionStatus: true,
    switchNetwork: false,
    multiParty: false,
    ledgerApi: true,
    events: true,
  },
  adapter: {
    type: 'nightly-announce',
    transport: 'announce',
    config: { restore: true, metadata: true, ledgerApi: true, announceChannel: true, pushedFailureNotFinal: true },
  },
  installation: { windowProperty: 'nightly', extensionId: 'fiikommddbeccaoicoejoniammnalkfa' },
  sdkVersion: '>=0.1.0',
  providerDetection: {
    transport: 'window.canton',
    matchers: [{ field: 'provider.id', match: 'exact', values: ['nightly'] }],
  },
  cip0103: {
    native: true,
    evidence: 'https://github.com/nightly-labs/canton-web3-template',
    since: '2026-02-23',
  },
} as unknown as RegistryWalletEntry;

/** Send's entry exactly as the stable registry publishes it. */
function publishedEntry(id: string): RegistryWalletEntry {
  const file = resolve(__dirname, '../../../registry/v1/stable/registry.json');
  const registry = JSON.parse(readFileSync(file, 'utf8')) as { wallets: RegistryWalletEntry[] };
  const entry = registry.wallets.find((wallet) => wallet.id === id);
  if (!entry) throw new Error(`registry has no ${id}`);
  return entry;
}

// ─── Fake Nightly extension (1.51.54 behaviour) ───────────────────────────────

type SignAnswer = 'approve' | 'reject' | 'close';
type ExecuteAnswer =
  | { response: string }
  | { error: string }
  | 'never';

interface NightlyAccount { partyId: string; publicKey: string; authToken: string; rpc: string }

interface BackgroundScript {
  connect: 'approve' | 'reject';
  account: NightlyAccount;
  sign: SignAnswer;
  prepare: (request: Record<string, unknown>) => Record<string, unknown>;
  execute: () => ExecuteAnswer;
  ledger: (request: Record<string, unknown>) => unknown;
}

function defaultBackground(): BackgroundScript {
  return {
    connect: 'approve',
    account: { partyId: NIGHTLY_PARTY, publicKey: 'cHVibGlja2V5', authToken: 'jwt', rpc: 'https://rpc.nightly.example' },
    sign: 'approve',
    prepare: (request) => ({
      preparedTransaction: 'cHJlcGFyZWQ=',
      preparedTransactionHash: 'aGFzaA==',
      hashingSchemeVersion: 'HASHING_SCHEME_VERSION_V2',
      hashingDetails: null,
      commandId: typeof request.commandId === 'string' && request.commandId ? request.commandId : 'nightly-generated',
    }),
    execute: () => ({ response: JSON.stringify({ updateId: UPDATE_ID, completionOffset: 42 }) }),
    ledger: (request) => ({ response: JSON.stringify({ offset: 7, echo: request }) }),
  };
}

/** Real-browser `window.postMessage` semantics: async, source window, own origin. */
function post(data: unknown): void {
  setTimeout(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: window }));
  }, 0);
}

/** Nightly's error serializer (`Ne` in the inject runtime). */
function nightlyError(error: unknown): { code: number; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith('Unsupported method')) return { code: -32601, message };
  if (message === 'Invalid params') return { code: -32602, message };
  if (/reject|denied|declin|cancel/i.test(message)) return { code: 4001, message };
  return { code: -32603, message };
}

class FakeNightly {
  readonly background = defaultBackground();
  /** Methods received over the announce transport, with their target. */
  readonly received: Array<{ method: string; target?: string; params?: unknown }> = [];
  /** Calls made on `window.canton.request` directly (the shared slot). */
  readonly direct: string[] = [];
  /** Methods answered with a scripted JSON-RPC error instead of Nightly's own behaviour. */
  readonly errorFor = new Map<string, { code: number; message: string }>();
  readonly txEvents: Array<Record<string, unknown>> = [];

  private connected = false;
  private accounts: NightlyAccount[] = [];
  private active: NightlyAccount | null = null;
  private listeners: Record<string, Set<(payload: unknown) => void>> = {
    statusChanged: new Set(), accountsChanged: new Set(), txChanged: new Set(),
  };
  private readonly cleanups: Array<() => void> = [];
  readonly provider = {
    request: (args: { method: string; params?: unknown }) => {
      this.direct.push(args.method);
      return this.request(args);
    },
    on: (event: string, listener: (payload: unknown) => void) => { this.listeners[event]?.add(listener); return this.provider; },
    emit: (event: string, payload: unknown) => this.emit(event, payload),
    removeListener: (event: string, listener: (payload: unknown) => void) => {
      this.listeners[event]?.delete(listener); return this.provider;
    },
  };

  install(): this {
    const win = window as unknown as Record<string, unknown>;
    win.nightly = { canton: this.provider, solana: {}, ethereum: {} };
    win.canton = this.provider; // unconditional, as the extension does
    const announce = () => window.dispatchEvent(new CustomEvent('canton:announceProvider', {
      detail: { icon: 'data:image/svg+xml;base64,PHN2Zy8+', id: 'nightly', name: 'Nightly', target: 'nightly' },
    }));
    for (const event of ['statusChanged', 'accountsChanged', 'txChanged']) {
      this.listeners[event].add((payload) => post({
        request: { jsonrpc: '2.0', method: event, params: payload }, target: 'nightly', type: 'SPLICE_WALLET_REQUEST',
      }));
    }
    const onRequestProvider = () => announce();
    const onMessage = (event: MessageEvent) => {
      if (event.source !== null && event.source !== window) return;
      const data = event.data as { type?: string; target?: string; request?: { id?: unknown; method?: unknown; params?: unknown } } | undefined;
      if (!data || typeof data !== 'object' || data.type !== 'SPLICE_WALLET_REQUEST' || typeof data.request?.method !== 'string') return;
      if (data.target && data.target !== 'nightly') return;
      const { id, method, params } = data.request as { id?: unknown; method: string; params?: unknown };
      if (id === undefined || id === null) return;
      this.received.push({ method, target: data.target, params });
      const call = params === undefined ? { method } : { method, params };
      this.request(call).then(
        (result) => post({ response: { id, jsonrpc: '2.0', result }, type: 'SPLICE_WALLET_RESPONSE' }),
        (error: unknown) => post({ response: { error: this.serialize(error), id, jsonrpc: '2.0' }, type: 'SPLICE_WALLET_RESPONSE' }),
      );
    };
    window.addEventListener('canton:requestProvider', onRequestProvider);
    window.addEventListener('message', onMessage as EventListener);
    this.cleanups.push(
      () => window.removeEventListener('canton:requestProvider', onRequestProvider),
      () => window.removeEventListener('message', onMessage as EventListener),
    );
    announce();
    return this;
  }

  uninstall(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    const win = window as unknown as Record<string, unknown>;
    if (win.canton === this.provider) delete win.canton;
    delete win.nightly;
  }

  /** Nightly's serializer, except for an error a test scripted with its own code. */
  private serialize(error: unknown): { code: number; message: string } {
    const scripted = error as { code?: unknown; message?: string };
    return typeof scripted?.code === 'number' ? { code: scripted.code, message: scripted.message ?? '' } : nightlyError(error);
  }

  methods(): string[] {
    return this.received.map((entry) => entry.method);
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** The user picks another account in the Nightly UI. */
  switchAccount(account: NightlyAccount): void {
    this.accounts = [...this.accounts, account];
    this.setActive(account);
    this.emitIdentity();
  }

  /** The user disconnects the site in the Nightly UI (`onAccountChange(null)`). */
  walletSideDisconnect(): void {
    this.reset();
    this.emitIdentity();
  }

  private emit(event: string, payload: unknown): boolean {
    const set = this.listeners[event];
    if (!set?.size) return false;
    for (const listener of set) listener(payload);
    return true;
  }

  private emitTx(event: Record<string, unknown>): void {
    this.txEvents.push(event);
    this.emit('txChanged', event);
  }

  private emitIdentity(): void {
    this.emit('accountsChanged', this.authorizedAccounts());
    this.emit('statusChanged', this.status());
  }

  private reset(): void {
    this.connected = false;
    this.active = null;
    this.accounts = [];
  }

  private setActive(account: NightlyAccount): void {
    this.active = account;
    this.connected = true;
  }

  private authorizedAccounts() {
    if (!this.active || !this.accounts.length) return [];
    return this.accounts.map((account) => ({
      primary: account.partyId === this.active?.partyId,
      partyId: account.partyId,
      status: 'allocated',
      hint: account.partyId,
      publicKey: account.publicKey,
      namespace: account.partyId.split('::')[1] ?? '',
      networkId: 'canton:mainnet',
      signingProviderId: 'nightly',
    }));
  }

  private connection() {
    const isConnected = this.connected && !!this.active;
    const isNetworkConnected = !!this.active?.rpc;
    return {
      isConnected,
      ...(isConnected ? {} : { reason: 'Wallet not connected' }),
      isNetworkConnected,
      ...(isNetworkConnected ? {} : { networkReason: 'Ledger API endpoint not available' }),
    };
  }

  private status() {
    const connection = this.connection();
    const provider = { id: 'nightly', version: '1.0.0', providerType: 'browser', url: window.location.origin };
    return {
      provider,
      connection,
      kernel: { id: 'nightly', clientType: 'browser', url: window.location.origin },
      isConnected: connection.isConnected,
      isNetworkConnected: connection.isNetworkConnected,
      ...(connection.isNetworkConnected ? { networkId: 'canton:mainnet' } : {}),
      ...(this.active ? {
        network: { networkId: 'canton:mainnet', ledgerApi: this.active.rpc, accessToken: this.active.authToken },
        session: { accessToken: this.active.authToken, userId: this.active.partyId },
      } : {}),
    };
  }

  private connectResponse(override?: Record<string, unknown>) {
    const connection = { ...this.connection(), ...(override ?? {}) };
    return { ...connection, status: { ...this.status(), connection }, sessionToken: this.active?.authToken ?? '' };
  }

  private ensureConnected(): void {
    if (!this.connected || !this.active) throw new Error('Not connected');
  }

  private params(args: { params?: unknown }): Record<string, unknown> {
    if (!('params' in args)) throw new Error('Invalid params');
    return args.params as Record<string, unknown>;
  }

  /** The extension's sign popup for a message or a prepared-transaction hash. */
  private async sign(): Promise<string> {
    await Promise.resolve();
    if (this.background.sign === 'reject') throw new Error('User rejected');
    if (this.background.sign === 'close') throw new Error('Request failed');
    return 'c2lnbmF0dXJl';
  }

  private async prepareAndExecute(request: Record<string, unknown>) {
    this.ensureConnected();
    if (!Array.isArray(request.commands)) throw new Error('Invalid prepareExecute request payload');
    const prepared = this.background.prepare(request);
    const commandId = (prepared.commandId as string) || (request.commandId as string) || 'nightly-generated';
    this.emitTx({ status: 'pending', commandId });
    try {
      const signature = await this.sign();
      this.emitTx({ status: 'signed', commandId, payload: { signature, signedBy: this.active?.publicKey, party: this.active?.partyId } });
      const answer = this.background.execute();
      if (answer === 'never') await new Promise(() => {});
      if (typeof answer === 'object' && 'error' in answer) throw new Error(answer.error);
      const text = (answer as { response: string }).response;
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* keep the text */ }
      const result = typeof parsed === 'string'
        ? { status: 'executed', commandId, payload: { updateId: parsed, completionOffset: 0 } }
        : {
          status: 'executed', commandId,
          payload: {
            updateId: typeof (parsed as { updateId?: unknown }).updateId === 'string' && (parsed as { updateId: string }).updateId
              ? (parsed as { updateId: string }).updateId : JSON.stringify(parsed),
            completionOffset: typeof (parsed as { completionOffset?: unknown }).completionOffset === 'number'
              ? (parsed as { completionOffset: number }).completionOffset : 0,
          },
        };
      this.emitTx(result);
      return result;
    } catch (error) {
      this.emitTx({ status: 'failed', commandId });
      throw error;
    }
  }

  async request(args: { method: string; params?: unknown }): Promise<unknown> {
    const custom = this.errorFor.get(args.method);
    if (custom) throw Object.assign(new Error(custom.message), { code: custom.code });
    switch (args.method) {
      case 'status':
        return this.status();
      case 'connect': {
        if (this.connected) return this.connectResponse();
        await Promise.resolve();
        if (this.background.connect === 'reject') {
          return this.connectResponse({ isConnected: false, reason: 'Connection rejected', isNetworkConnected: false, networkReason: 'Connection rejected' });
        }
        this.accounts = [this.background.account];
        this.setActive(this.background.account);
        this.emitIdentity();
        return this.connectResponse();
      }
      case 'disconnect':
        this.reset();
        this.emitIdentity();
        return null;
      case 'darsAvailable':
        return { dars: [] };
      case 'getActiveNetwork':
        this.ensureConnected();
        return { networkId: 'canton:mainnet', ledgerApi: this.active!.rpc, accessToken: this.active!.authToken };
      case 'prepareExecute':
        await this.prepareAndExecute(this.params(args));
        return null;
      case 'prepareExecuteAndWait':
        return { tx: await this.prepareAndExecute(this.params(args)) };
      case 'signMessage':
        this.params(args);
        this.ensureConnected();
        return { signature: await this.sign() };
      case 'ledgerApi':
        this.ensureConnected();
        return this.background.ledger(this.params(args));
      case 'accountsChanged':
      case 'requestAccounts':
      case 'listAccounts':
        return this.authorizedAccounts();
      case 'getPrimaryAccount': {
        const primary = this.authorizedAccounts().find((account) => account.primary);
        if (!primary) throw new Error('No authorized account');
        return primary;
      }
      case 'txChanged':
        throw new Error('No transaction updates available');
      default:
        throw new Error(`Unsupported method: ${args.method}`);
    }
  }
}

// ─── A second announce wallet (Send-shaped) on the same page ─────────────────

function installSend() {
  const received: string[] = [];
  const provider = { request: async () => { throw new Error('Send slot must not be used'); }, on() { return provider; }, emit() { return false; }, removeListener() { return provider; } };
  (window as unknown as Record<string, unknown>).canton = provider;
  const account = { primary: true, partyId: 'send-user::1220' + 'ee'.repeat(32), publicKey: 'PK', networkId: 'canton:mainnet' };
  const answers: Record<string, unknown> = {
    connect: { isConnected: true },
    status: { isConnected: true, kernel: { id: SEND_ID }, network: { networkId: 'canton:mainnet' } },
    getPrimaryAccount: account,
  };
  const announce = () => window.dispatchEvent(new CustomEvent('canton:announceProvider', {
    detail: { id: SEND_ID, name: 'Send Connect', target: SEND_ID, rdns: 'it.send.connect' },
  }));
  const onMessage = (event: MessageEvent) => {
    // Only this page's own window.postMessage (jsdom delivers it with an empty origin).
    if (event.origin !== '' && event.origin !== window.location.origin) return;
    const data = event.data as { type?: string; target?: string; request?: { id?: unknown; method: string } } | undefined;
    if (!data || data.type !== 'SPLICE_WALLET_REQUEST' || !data.request || data.request.id == null) return;
    if (data.target !== SEND_ID) return;
    received.push(data.request.method);
    post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: data.request.id, result: answers[data.request.method] ?? null } });
  };
  window.addEventListener('canton:requestProvider', announce);
  window.addEventListener('message', onMessage as EventListener);
  announce();
  return {
    received,
    account,
    uninstall() {
      window.removeEventListener('canton:requestProvider', announce);
      window.removeEventListener('message', onMessage as EventListener);
    },
  };
}

function memStorage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    async get(key) { return values.get(key) ?? null; },
    async set(key, value) { values.set(key, value); },
    async remove(key) { values.delete(key); },
    async clear() { values.clear(); },
  };
}

function stubRegistry(client: PartyLayerClientBase, wallets: RegistryWalletEntry[]): void {
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({
    version: '1.0.0', metadata: { channel: 'stable' }, wallets,
  } as never);
}

function makeClient(options: { network?: 'mainnet' | 'devnet' | 'testnet'; storage?: StorageAdapter; wallets?: RegistryWalletEntry[] } = {}) {
  const client = createPartyLayer({
    network: options.network ?? 'mainnet',
    app: { name: 'nightly-generic', origin: ORIGIN },
    discovery: { announceTimeoutMs: 0 },
    storage: options.storage ?? memStorage(),
  });
  stubRegistry(client, options.wallets ?? [PROPOSED_NIGHTLY]);
  return client;
}

async function connectedClient(nightly: FakeNightly, storage?: StorageAdapter) {
  const client = makeClient({ storage });
  await client.listWallets({ includeExperimental: true });
  const session = await client.connect({ walletId: 'nightly' as never });
  return { client, session };
}

function txStatuses(client: PartyLayerClientBase): Array<{ status: string; commandId?: string; updateId?: string }> {
  const statuses: Array<{ status: string; commandId?: string; updateId?: string }> = [];
  client.on('tx:status', (event) => {
    const e = event as { status: string; commandId?: string; updateId?: string };
    statuses.push({ status: e.status, ...(e.commandId ? { commandId: e.commandId } : {}), ...(e.updateId ? { updateId: e.updateId } : {}) });
  });
  return statuses;
}

/** Let posted messages and pushed events land. */
const settle = () => new Promise((resolveSettle) => setTimeout(resolveSettle, 30));

let nightly: FakeNightly;

beforeEach(() => {
  localStorage.clear();
  nightly = new FakeNightly().install();
});

afterEach(() => {
  nightly.uninstall();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('Nightly 1.51.54 on the generic announce path (NightlyAdapter not registered)', () => {
  it('the default client registers no NightlyAdapter', () => {
    const client = createPartyLayer({ network: 'mainnet', app: { name: 'default', origin: ORIGIN }, deferInitialization: true });
    expect(client.getAdapter('nightly')).toBeUndefined();
    client.destroy();
  });

  it.each(['devnet', 'testnet'] as const)('a %s session the bundled NightlyAdapter saved ends once: the entry no longer lists that network', async (network) => {
    const storage = memStorage();
    const saved = {
      sessionId: `legacy-${network}`, walletId: 'nightly', partyId: NIGHTLY_PARTY, network,
      createdAt: Date.now(), origin: ORIGIN, capabilitiesSnapshot: ['connect', 'signMessage'],
    };
    await storage.set('active_session', await new DefaultCrypto().encrypt(JSON.stringify(saved), ORIGIN));
    const client = makeClient({ network: network as never, storage });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await client.listWallets({ includeExperimental: true });
    await vi.waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    expect(expired.mock.calls[0][0]).toMatchObject({ sessionId: `legacy-${network}` });
    expect(await storage.get('active_session')).toBeNull();
    expect(await client.getActiveSession()).toBeNull();
    // Later wake-ups have nothing left to retry.
    window.dispatchEvent(new Event('online'));
    await client.listWallets({ includeExperimental: true });
    await settle();
    expect(expired).toHaveBeenCalledTimes(1);
    expect(nightly.methods()).not.toContain('connect');
    client.destroy();
  });

  it('an app that passes the deprecated NightlyAdapter keeps it: it shadows the announce entry', async () => {
    const legacy = new NightlyAdapter();
    const client = createPartyLayer({
      network: 'mainnet', app: { name: 'nightly-generic', origin: ORIGIN },
      discovery: { announceTimeoutMs: 0 }, storage: memStorage(), additionalAdapters: [legacy],
    });
    stubRegistry(client, [PROPOSED_NIGHTLY]);
    const wallets = await client.listWallets({ includeExperimental: true });
    expect(wallets.filter((wallet) => String(wallet.walletId) === 'nightly')).toHaveLength(1);
    expect(client.getAdapter('nightly')).toBe(legacy);
    client.destroy();
  });

  it('a session the bundled NightlyAdapter saved signs out once, without a connect popup', async () => {
    const storage = memStorage();
    const first = await connectedClient(nightly, storage);
    first.client.destroy();
    const raw = await storage.get('active_session');
    const saved = JSON.parse(await new DefaultCrypto().decrypt(raw!, ORIGIN)) as Record<string, unknown>;
    expect(saved.partylayerNativeConnection).toBe(true);
    delete saved.partylayerNativeConnection;
    await storage.set('active_session', await new DefaultCrypto().encrypt(JSON.stringify(saved), ORIGIN));
    // NightlyAdapter never ran the official discovery client, whose page hint names the wallet.
    localStorage.removeItem('splice_discovery_client_session');
    const before = nightly.methods().length;
    const client = makeClient({ storage });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await client.listWallets({ includeExperimental: true });
    await vi.waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    expect(await client.getActiveSession()).toBeNull();
    expect(nightly.methods().slice(before)).not.toContain('connect');
    client.destroy();
  });

  it('matches the announce id "nightly" to the registry entry: one row, served by a configured generic adapter', async () => {
    const client = makeClient();
    const wallets = await client.listWallets({ includeExperimental: true });
    const ids = wallets.map((wallet) => String(wallet.walletId));
    expect(ids.filter((id) => id === 'nightly')).toHaveLength(1);
    expect(ids.some((id) => id.startsWith('browser:ext:'))).toBe(false);
    const adapter = client.getAdapter('nightly');
    expect(adapter).toBeInstanceOf(GenericAnnounceAdapter);
    expect(adapter).not.toBeInstanceOf(NightlyAdapter);
    expect(adapter!.getCapabilities()).toEqual(
      expect.arrayContaining(['connect', 'signMessage', 'submitTransaction', 'restore', 'ledgerApi', 'events']),
    );
    expect(wallets.find((wallet) => String(wallet.walletId) === 'nightly')!.capabilities)
      .toEqual(expect.arrayContaining(['ledgerApi', 'events']));
    client.destroy();
  });

  it('announceConfigFromRegistry carries announceChannel only when the entry sets it to true', () => {
    expect(announceConfigFromRegistry(PROPOSED_NIGHTLY as never).announceChannel).toBe(true);
    for (const value of [undefined, false, 'true']) {
      const entry = { adapter: { transport: 'announce', config: { restore: true, announceChannel: value } } };
      expect(announceConfigFromRegistry(entry)).not.toHaveProperty('announceChannel');
    }
  });

  it('an announce entry without announceChannel keeps the provider discovery found (the injected slot)', async () => {
    const entry = { ...PROPOSED_NIGHTLY, adapter: { ...PROPOSED_NIGHTLY.adapter, config: { restore: true } } } as RegistryWalletEntry;
    const client = makeClient({ wallets: [entry] });
    await client.listWallets({ includeExperimental: true });
    await client.connect({ walletId: 'nightly' as never });
    expect(nightly.direct).toContain('connect');
    expect(nightly.methods()).not.toContain('connect');
    client.destroy();
  });

  it('connects over the announce target and records the network Nightly reports (canton:mainnet)', async () => {
    const mismatch = vi.fn();
    const { client, session } = await connectedClient(nightly);
    client.on('session:networkMismatch', mismatch);
    expect(String(session.walletId)).toBe('nightly');
    expect(String(session.partyId)).toBe(NIGHTLY_PARTY);
    expect(session.network).toBe('canton:mainnet');
    expect(mismatch).not.toHaveBeenCalled();
    expect(nightly.methods().filter((method) => method === 'connect')).toHaveLength(1);
    expect(nightly.received.every((entry) => entry.target === 'nightly')).toBe(true);
    // The shared window.canton slot only saw discovery's read-only identity probe.
    expect(nightly.direct.every((method) => method === 'status')).toBe(true);
    client.destroy();
  });

  it('a refused connect (Nightly resolves isConnected:false) creates no session', async () => {
    nightly.background.connect = 'reject';
    const client = makeClient();
    await client.listWallets({ includeExperimental: true });
    await expect(client.connect({ walletId: 'nightly' as never })).rejects.toBeTruthy();
    expect(await client.getActiveSession()).toBeNull();
    expect(nightly.methods()).not.toContain('getPrimaryAccount');
    client.destroy();
  });

  it('signMessage sends the raw message and returns the signature', async () => {
    const { client } = await connectedClient(nightly);
    const signed = await client.signMessage({ message: 'hello nightly' });
    expect(signed.signature).toBe('c2lnbmF0dXJl');
    expect(nightly.received.find((entry) => entry.method === 'signMessage')!.params).toEqual({ message: 'hello nightly' });
    client.destroy();
  });

  describe('submitTransaction', () => {
    const signedTx = (commandId: string) => ({ commandId, commands: [{ ExerciseCommand: {} }], actAs: [NIGHTLY_PARTY] });

    it('commits: prepareExecuteAndWait returns { tx } with a 1220 update id; one terminal committed status', async () => {
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      const receipt = await client.submitTransaction({ signedTx: signedTx('cmd-commit') });
      await settle();
      expect(receipt.updateId).toBe(UPDATE_ID);
      expect(receipt.commandId).toBe('cmd-commit');
      expect(nightly.methods().filter((method) => method.startsWith('prepareExecute'))).toEqual(['prepareExecuteAndWait']);
      const terminal = statuses.filter((entry) => ['committed', 'failed', 'rejected'].includes(entry.status));
      expect(terminal).toEqual([{ status: 'committed', commandId: 'cmd-commit', updateId: UPDATE_ID }]);
      client.destroy();
    });

    it('refusal: the user rejects the signature -> USER_REJECTED and one terminal rejected, never failed', async () => {
      nightly.background.sign = 'reject';
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      await expect(client.submitTransaction({ signedTx: signedTx('cmd-refused') }))
        .rejects.toMatchObject({ code: 'USER_REJECTED' });
      await settle();
      // Nightly pushed `failed` for the command before answering 4001.
      expect(nightly.txEvents.map((event) => event.status)).toEqual(['pending', 'failed']);
      const terminal = statuses.filter((entry) => ['committed', 'failed', 'rejected'].includes(entry.status));
      expect(terminal).toEqual([{ status: 'rejected', commandId: 'cmd-refused' }]);
      client.destroy();
    });

    it('-32003 (not raised by 1.51.54 itself) is a definite failure: one terminal failed', async () => {
      nightly.errorFor.set('prepareExecuteAndWait', { code: -32003, message: 'Transaction rejected' });
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      const error = await client.submitTransaction({ signedTx: signedTx('cmd-32003') }).catch((e: unknown) => e);
      await settle();
      expect(error).toMatchObject({ details: expect.objectContaining({ transactionStatus: 'failed' }) });
      expect((error as { code?: string }).code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
      expect(statuses.filter((entry) => entry.status === 'failed')).toEqual([{ status: 'failed', commandId: 'cmd-32003' }]);
      client.destroy();
    });

    it('a submit Nightly never answers settles as SUBMISSION_OUTCOME_UNKNOWN at the approval ceiling', async () => {
      nightly.background.execute = () => 'never';
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let outcome: unknown = 'pending';
      client.submitTransaction({ signedTx: signedTx('cmd-silent') }).then(
        () => { outcome = 'resolved'; },
        (error: { code?: string }) => { outcome = { code: error.code }; },
      );
      await vi.advanceTimersByTimeAsync(EXTENSION_APPROVAL_TIMEOUT_MS - 1_000);
      expect(outcome).toBe('pending');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(outcome).toEqual({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      expect(statuses.map((entry) => entry.status)).not.toContain('failed');
      expect(statuses.map((entry) => entry.status)).not.toContain('committed');
      client.destroy();
    });

    // Nightly answers any error after signing as -32603 (here a failed
    // /executeSubmission, which the ledger may still have) and also pushes
    // txChanged `failed` from a catch-all. That push is not proof
    // (`pushedFailureNotFinal`): the call stays unknown, no terminal status is
    // reported, and the command id is still recorded as possibly committed.
    it('an ambiguous error after signing (-32603): SUBMISSION_OUTCOME_UNKNOWN, never a terminal failed', async () => {
      nightly.background.execute = () => ({ error: 'Ledger API request failed (504)' });
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      await expect(client.submitTransaction({ signedTx: signedTx('cmd-ambiguous') }))
        .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      await settle();
      expect(nightly.txEvents.map((event) => event.status)).toEqual(['pending', 'signed', 'failed']);
      const terminal = statuses.filter((entry) => ['committed', 'failed', 'rejected'].includes(entry.status));
      expect(terminal).toEqual([]);
      // The same command id again, refused by the user: the first dispatch may
      // have committed, so the refusal is not a definite answer either.
      nightly.background.sign = 'reject';
      await expect(client.submitTransaction({ signedTx: signedTx('cmd-ambiguous') }))
        .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      client.destroy();
    });

    it('a closed signing window (-32603 "Request failed"): SUBMISSION_OUTCOME_UNKNOWN, never a terminal failed', async () => {
      nightly.background.sign = 'close';
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      await expect(client.submitTransaction({ signedTx: signedTx('cmd-closed') }))
        .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      await settle();
      expect(nightly.txEvents.map((event) => event.status)).toContain('failed');
      const terminal = statuses.filter((entry) => ['committed', 'failed', 'rejected'].includes(entry.status));
      expect(terminal).toEqual([]);
      client.destroy();
    });

    it('an /executeSubmission answer without an update id never reports a commit', async () => {
      nightly.background.execute = () => ({ response: '{}' });
      const { client } = await connectedClient(nightly);
      const statuses = txStatuses(client);
      const receipt = await client.submitTransaction({ signedTx: signedTx('cmd-no-update') });
      await settle();
      expect(receipt.updateId).toBeUndefined();
      expect(statuses.map((entry) => entry.status)).not.toContain('committed');
      client.destroy();
    });
  });

  it('ledgerApi goes through the CIP-0103 ledgerApi request and returns the response text', async () => {
    const { client } = await connectedClient(nightly);
    const result = await client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    expect(JSON.parse(result.response)).toMatchObject({ offset: 7 });
    expect(nightly.received.find((entry) => entry.method === 'ledgerApi')!.params)
      .toMatchObject({ resource: '/v2/state/ledger-end' });
    client.destroy();
  });

  it('events: a wallet-side disconnect ends the session', async () => {
    const { client } = await connectedClient(nightly);
    const ended = vi.fn();
    client.on('session:disconnected', ended);
    client.on('session:expired', ended);
    nightly.walletSideDisconnect();
    await vi.waitFor(async () => expect(await client.getActiveSession()).toBeNull());
    expect(ended).toHaveBeenCalled();
    client.destroy();
  });

  it('events: switching account in Nightly moves the session to the new party', async () => {
    const { client, session: before } = await connectedClient(nightly);
    const connected = vi.fn();
    client.on('session:connected', connected);
    nightly.switchAccount({ partyId: OTHER_PARTY, publicKey: 'b3RoZXI=', authToken: 'jwt2', rpc: 'https://rpc.nightly.example' });
    await vi.waitFor(async () => expect(String((await client.getActiveSession())?.partyId)).toBe(OTHER_PARTY));
    expect((await client.getActiveSession())!.sessionId).toBe(before.sessionId);
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({
      session: expect.objectContaining({ partyId: OTHER_PARTY }),
    }));
    client.destroy();
  });

  it('restore after a reload: Nightly starts disconnected, so the saved session expires without a connect popup', async () => {
    const storage = memStorage();
    const first = await connectedClient(nightly, storage);
    first.client.destroy();
    // Reload: the inject runtime starts over, disconnected.
    nightly.uninstall();
    nightly = new FakeNightly().install();
    const client = makeClient({ storage });
    const expired = vi.fn();
    client.on('session:expired', expired);
    await client.listWallets({ includeExperimental: true });
    await vi.waitFor(async () => expect(await client.getActiveSession()).toBeNull());
    await vi.waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    expect(nightly.methods()).not.toContain('connect');
    expect(await storage.get('active_session')).toBeNull();
    client.destroy();
  });

  it('restore within the same page: a live Nightly connection is restored silently', async () => {
    const storage = memStorage();
    const first = await connectedClient(nightly, storage);
    first.client.destroy();
    const before = nightly.methods().length;
    const client = makeClient({ storage });
    await client.listWallets({ includeExperimental: true });
    await vi.waitFor(async () => expect(String((await client.getActiveSession())?.partyId)).toBe(NIGHTLY_PARTY));
    expect((await client.getActiveSession())?.sessionId).toBe(first.session.sessionId);
    expect(nightly.methods().slice(before)).not.toContain('connect');
    client.destroy();
  });

  it('disconnect sends disconnect to Nightly and clears the session', async () => {
    const { client } = await connectedClient(nightly);
    await client.disconnect();
    expect(nightly.methods()).toContain('disconnect');
    expect(nightly.isConnected()).toBe(false);
    expect(await client.getActiveSession()).toBeNull();
    client.destroy();
  });

  it('an app on devnet: the mainnet-only entry is not listed, the live extension is, and the mismatch blocks writes', async () => {
    const client = makeClient({ network: 'devnet' });
    const mismatch = vi.fn();
    client.on('session:networkMismatch', mismatch);
    const ids = (await client.listWallets({ includeExperimental: true })).map((wallet) => String(wallet.walletId));
    expect(ids).not.toContain('nightly');
    expect(ids).toContain('browser:ext:nightly');
    const session = await client.connect({ walletId: 'browser:ext:nightly' as never });
    expect(session.network).toBe('canton:mainnet');
    expect(mismatch).toHaveBeenCalledWith(expect.objectContaining({
      expected: 'canton:da-devnet', actual: 'canton:da-mainnet',
    }));
    await expect(client.signMessage({ message: 'x' })).rejects.toBeInstanceOf(NetworkMismatchError);
    await expect(client.submitTransaction({ signedTx: { commandId: 'cmd-devnet', commands: [] } }))
      .rejects.toBeInstanceOf(NetworkMismatchError);
    expect(nightly.methods()).not.toContain('signMessage');
    expect(nightly.methods().some((method) => method.startsWith('prepareExecute'))).toBe(false);
    client.destroy();
  });

  it('Nightly overwrites window.canton while Send is installed: announce targeting still reaches each wallet', async () => {
    nightly.uninstall();
    const send = installSend();
    nightly = new FakeNightly().install(); // replaces window.canton, as 1.51.54 does
    expect((window as unknown as { canton: unknown }).canton).toBe(nightly.provider);
    try {
      const client = makeClient({ wallets: [PROPOSED_NIGHTLY, publishedEntry('send')] });
      const ids = (await client.listWallets({ includeExperimental: true })).map((wallet) => String(wallet.walletId));
      expect(ids.filter((id) => id === 'nightly')).toHaveLength(1);
      expect(ids.filter((id) => id === 'send')).toHaveLength(1);
      expect(ids.some((id) => id.startsWith('browser:ext:'))).toBe(false);

      const sendSession = await client.connect({ walletId: 'send' as never });
      expect(String(sendSession.partyId)).toBe(send.account.partyId);
      expect(send.received).toContain('connect');
      expect(nightly.methods()).not.toContain('connect');

      const nightlySession = await client.connect({ walletId: 'nightly' as never });
      expect(String(nightlySession.partyId)).toBe(NIGHTLY_PARTY);
      expect(nightly.methods()).toContain('connect');
      expect(nightly.received.every((entry) => entry.target === 'nightly')).toBe(true);
      expect(send.received.filter((method) => method === 'connect')).toHaveLength(1);
      expect(nightly.direct.every((method) => method === 'status')).toBe(true);
      client.destroy();
    } finally {
      send.uninstall();
    }
  });
});
