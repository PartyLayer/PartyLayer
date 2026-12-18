/**
 * Browser-test primitives.
 *
 * - {@link announceMockWallet}: an in-page mock wallet that announces itself
 *   over CIP-0103 discovery (`canton:requestProvider` →
 *   `canton:announceProvider`) and answers over the extension message channel,
 *   exactly as a browser-extension wallet does. `createPartyLayer()` and
 *   `PartyLayerKit` discover it with no adapter code; it appears in the picker
 *   as `browser:ext:<id>`, with `ledgerApi`.
 * - {@link mockWalletInjectionScript}: the same wallet as a self-contained
 *   STRING for `page.addInitScript(...)` in a real-browser (Playwright) smoke,
 *   so this package takes NO dependency on Playwright.
 */
import type { CIP0103Provider } from '@partylayer/core';
import { toProviderRpcError } from '@partylayer/provider';
import { createMockWallet, type MockWalletConfig } from './mock-wallet';
import { scenarioToError, type MockScenario } from './scenarios';

const REQUEST = 'SPLICE_WALLET_REQUEST';
const RESPONSE = 'SPLICE_WALLET_RESPONSE';
const WALLET_EVENTS = ['statusChanged', 'accountsChanged', 'txChanged', 'connected', 'messageSignature'] as const;
const EXT_READY = 'SPLICE_WALLET_EXT_READY';
const EXT_ACK = 'SPLICE_WALLET_EXT_ACK';

export interface AnnounceMockWalletOptions extends MockWalletConfig {
  /** Announce id and channel target. The SDK lists it as `browser:ext:<id>`. Default `mock`. */
  id?: string;
  /** Name shown in the picker. Default `Mock Wallet`. */
  name?: string;
  /** Icon (URL or data URI) shown in the picker. */
  icon?: string;
  /** Serve this provider instead of `createMockWallet(options)`. */
  provider?: CIP0103Provider;
}

export interface AnnouncedMockWallet {
  /** The walletId the SDK gives the announced wallet: `browser:ext:<id>`. */
  readonly walletId: string;
  /** The provider the page's requests reach. */
  readonly provider: CIP0103Provider;
  /** Stop answering and announcing. */
  dispose(): void;
}

function serializable(value: unknown): unknown {
  if (value === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(value)); } catch { return undefined; }
}

/**
 * Install an in-page mock wallet that CIP-0103 discovery finds.
 *
 * It announces at once and again on every `canton:requestProvider`, and
 * answers each `SPLICE_WALLET_REQUEST` addressed to its target with the
 * mock provider's own answer (failure scenarios included), forwarding the
 * provider's `statusChanged`, `accountsChanged`, `txChanged` and `connected`
 * events. Call it before or after creating the client: a late announce is
 * picked up as well. Needs a `window` (a browser, or jsdom in a test).
 *
 * @example
 *   const mock = announceMockWallet({ scenarios: { submitTransaction: 'ledgerRejected' } });
 *   const client = createPartyLayer({ network: 'devnet', app: { name: 'Test' } });
 *   await client.connect({ walletId: mock.walletId });
 */
export function announceMockWallet(options: AnnounceMockWalletOptions = {}): AnnouncedMockWallet {
  if (typeof window === 'undefined') {
    throw new Error('announceMockWallet needs a browser window (a real page, or a jsdom test environment)');
  }
  const id = options.id ?? 'mock';
  const provider = options.provider ?? createMockWallet(options);
  const detail = { providerId: id, id, name: options.name ?? 'Mock Wallet', target: id, ...(options.icon ? { icon: options.icon } : {}) };
  let disposed = false;

  // Reply as an extension's content script does: on the page window, with
  // source === window and the page origin.
  const post = (data: unknown): void => {
    if (disposed) return;
    const origin = window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '';
    window.dispatchEvent(new MessageEvent('message', { data, source: window, origin }));
  };
  const announce = (): void => {
    if (!disposed) window.dispatchEvent(new CustomEvent('canton:announceProvider', { detail }));
  };
  const onMessage = (event: MessageEvent): void => {
    // The mock answers only requests posted by this page itself: the page's
    // own origin, or the empty origin jsdom and same-window dispatch use.
    const own = window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '';
    if (event.origin !== '' && event.origin !== own) return;
    const data = event.data as { type?: unknown; target?: unknown; request?: { id?: unknown; method?: unknown; params?: unknown } } | null;
    // The reference dApp SDK lists an announced extension only after it
    // answers this check (@canton-network/dapp-sdk ExtensionAdapter.detect).
    if (data && data.type === EXT_READY && (data.target === undefined || data.target === id)) {
      post({ type: EXT_ACK, target: id });
      return;
    }
    if (!data || data.type !== REQUEST || data.target !== id) return;
    const request = data.request;
    if (!request || request.id == null || typeof request.method !== 'string') return;
    const rpcId = request.id;
    provider.request({ method: request.method, ...(request.params !== undefined ? { params: request.params } : {}) } as Parameters<CIP0103Provider['request']>[0])
      .then(
        (result) => post({ type: RESPONSE, response: { jsonrpc: '2.0', id: rpcId, result: serializable(result) ?? null } }),
        (reason: unknown) => {
          const error = toProviderRpcError(reason);
          const data = serializable(error.data);
          post({ type: RESPONSE, response: { jsonrpc: '2.0', id: rpcId, error: { code: error.code, message: error.message, ...(data !== undefined ? { data } : {}) } } });
        },
      );
  };
  const forwarders = WALLET_EVENTS.map((name) => {
    const listener = (params: unknown): void =>
      post({ type: REQUEST, target: id, request: { jsonrpc: '2.0', id: null, method: name, params: serializable(params) } });
    provider.on(name, listener as never);
    return [name, listener] as const;
  });

  window.addEventListener('message', onMessage as EventListener);
  window.addEventListener('canton:requestProvider', announce);
  announce();

  return {
    walletId: `browser:ext:${id}`,
    provider,
    dispose() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('message', onMessage as EventListener);
      window.removeEventListener('canton:requestProvider', announce);
      for (const [name, listener] of forwarders) provider.removeListener(name, listener as never);
    },
  };
}

export interface MockWalletInjectionOptions {
  /** Announce id and channel target. The SDK lists it as `browser:ext:<walletId>`. Default `mock`. */
  walletId?: string;
  /** Name shown in the picker. Default `Mock Wallet`. */
  name?: string;
  /** Primary party id the mock reports. Default `party::e2e-1`. */
  partyId?: string;
  /** CAIP-2 network id. Default `canton:da-devnet`. */
  networkId?: string;
  /** Whether the wallet is already connected when the page loads. Default false. */
  connected?: boolean;
  /**
   * Keep the connection across reloads and tabs of the origin (in
   * `localStorage`), as an extension wallet does, so a reload or second tab
   * can test session restore. Default false: every page load starts with the
   * `connected` value.
   */
  persist?: boolean;
  /**
   * Per-method failure scenarios, as in `announceMockWallet` (a preset name,
   * a `ProviderRpcError` or `{ code, message }`). `submitTransaction` covers
   * `prepareExecute` and `prepareExecuteAndWait`.
   */
  scenarios?: Partial<Record<'connect' | 'disconnect' | 'signMessage' | 'submitTransaction' | 'ledgerApi', MockScenario>>;
}

/**
 * An init script that installs a mock CIP-0103 wallet BEFORE the app loads.
 * The wallet announces itself (`canton:announceProvider`, also on every
 * `canton:requestProvider`) and answers over the extension message channel,
 * so the app's picker lists it as `browser:ext:<walletId>` and a real-browser
 * test can connect, sign, submit (committed with a Canton `1220…` update id)
 * and call `ledgerApi` with no extension or live wallet. Inject via
 * `page.addInitScript({ content: mockWalletInjectionScript() })`.
 */
export function mockWalletInjectionScript(options: MockWalletInjectionOptions = {}): string {
  const walletId = options.walletId ?? 'mock';
  const name = options.name ?? 'Mock Wallet';
  const partyId = options.partyId ?? 'party::e2e-1';
  const networkId = options.networkId ?? 'canton:da-devnet';
  const failures: Record<string, { code: number; message: string; data?: unknown }> = {};
  for (const [method, scenario] of Object.entries(options.scenarios ?? {})) {
    if (scenario === undefined) continue;
    const error = scenarioToError(scenario);
    const failure = { code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) };
    for (const rpc of method === 'submitTransaction' ? ['prepareExecute', 'prepareExecuteAndWait'] : [method]) failures[rpc] = failure;
  }
  return `
(() => {
  const id = ${JSON.stringify(walletId)};
  const partyId = ${JSON.stringify(partyId)};
  const networkId = ${JSON.stringify(networkId)};
  const failures = ${JSON.stringify(failures)};
  const persistKey = ${options.persist ? JSON.stringify(`partylayer-mock-wallet:${walletId}:connected`) : 'null'};
  const stored = () => { try { return persistKey ? localStorage.getItem(persistKey) : null; } catch { return null; } };
  let connected = stored() !== null ? stored() === '1' : ${options.connected === true};
  const setConnected = (value) => {
    connected = value;
    try { if (persistKey) localStorage.setItem(persistKey, value ? '1' : '0'); } catch { /* storage unavailable */ }
  };
  let seq = 0;
  const account = {
    primary: true, partyId, status: 'allocated', hint: 'e2e',
    publicKey: 'pk', namespace: 'ns', networkId, signingProviderId: 'webauthn-prf',
  };
  const origin = location.origin && location.origin !== 'null' ? location.origin : '';
  const post = (data) => window.dispatchEvent(new MessageEvent('message', { data, source: window, origin }));
  const emit = (method, params) => post({ type: 'SPLICE_WALLET_REQUEST', target: id, request: { jsonrpc: '2.0', id: null, method, params } });
  const connection = () => (connected ? { isConnected: true, isNetworkConnected: true }
    : { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated', networkReason: 'Unauthenticated' });
  const status = () => ({ connection: connection(), ...(connected ? { network: { networkId } } : {}), provider: { id, providerType: 'browser' } });
  const needsSession = new Set(['getActiveNetwork', 'listAccounts', 'getPrimaryAccount', 'signMessage', 'prepareExecute', 'prepareExecuteAndWait', 'ledgerApi']);
  const updateId = () => '1220' + (Date.now().toString(16) + (++seq).toString(16)).padStart(64, '0').slice(-64);
  const handle = async (method, params) => {
    if (failures[method]) throw failures[method];
    if (needsSession.has(method) && !connected) throw { code: 4100, message: 'Unauthorized' };
    switch (method) {
      case 'connect': setConnected(true); emit('statusChanged', status()); emit('accountsChanged', [account]); return connection();
      case 'disconnect': setConnected(false); emit('statusChanged', status()); return null;
      case 'isConnected': return connection();
      case 'status': return status();
      case 'getActiveNetwork': return { networkId };
      case 'listAccounts': return [account];
      case 'getPrimaryAccount': return account;
      case 'signMessage':
        if (!params || typeof params.message !== 'string') throw { code: -32602, message: 'Invalid params: { message }' };
        return { signature: 'mock-signature' };
      case 'prepareExecute':
      case 'prepareExecuteAndWait': {
        if (!params || !Array.isArray(params.commands)) throw { code: -32602, message: 'Invalid params: commands' };
        const commandId = (params && params.commandId) || 'mock-cmd-' + (++seq);
        const tx = { status: 'executed', commandId, payload: { updateId: updateId(), completionOffset: seq } };
        emit('txChanged', { status: 'pending', commandId });
        emit('txChanged', tx);
        return method === 'prepareExecute' ? null : { tx };
      }
      case 'ledgerApi': return { requestMethod: params && params.requestMethod, resource: params && params.resource };
      default: throw { code: -32601, message: 'Method not found: ' + method };
    }
  };
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (data && data.type === 'SPLICE_WALLET_EXT_READY' && (data.target === undefined || data.target === id)) {
      post({ type: 'SPLICE_WALLET_EXT_ACK', target: id });
      return;
    }
    if (!data || data.type !== 'SPLICE_WALLET_REQUEST' || data.target !== id) return;
    const request = data.request;
    if (!request || request.id == null) return;
    handle(request.method, request.params).then(
      (result) => post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: request.id, result: result === undefined ? null : result } }),
      (error) => post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: request.id, error: { code: error.code || -32603, message: error.message || 'Mock wallet error', ...(error.data !== undefined ? { data: error.data } : {}) } } }),
    );
  });
  const announce = () => window.dispatchEvent(new CustomEvent('canton:announceProvider', {
    detail: { providerId: id, id, name: ${JSON.stringify(name)}, target: id },
  }));
  window.addEventListener('canton:requestProvider', announce);
  announce();
})();
`.trim();
}

/**
 * A script returning the number of object stores' total entries for an IndexedDB
 * database (or -1 if the DB does not exist) — used to assert encrypted-session
 * persistence engaged after a connect. Run via `page.evaluate(idbEntryCountScript(db))`.
 */
export function idbEntryCountScript(dbName: string): string {
  return `
(async () => {
  const name = ${JSON.stringify(dbName)};
  const exists = (await indexedDB.databases?.() || []).some((d) => d.name === name);
  if (!exists) return -1;
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open(name);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  let total = 0;
  for (const store of Array.from(db.objectStoreNames)) {
    const count = await new Promise((res) => {
      const c = db.transaction(store, 'readonly').objectStore(store).count();
      c.onsuccess = () => res(c.result); c.onerror = () => res(0);
    });
    total += count;
  }
  db.close();
  return total;
})()
`.trim();
}

/** The origin-bound IndexedDB name the session key store uses for a given origin. */
export function sessionKeyDbName(origin: string): string {
  return `partylayer-session-key::${origin}`;
}

/**
 * The origin-bound IndexedDB name the encrypted session DATA (ciphertext
 * envelope) store uses for a given origin — counterpart to
 * {@link sessionKeyDbName}. Lets an E2E assert BOTH encrypted stores
 * materialized after a connect (the AES key AND the encrypted snapshot).
 */
export function sessionDataDbName(origin: string): string {
  return `partylayer-session-data::${origin}`;
}
