/**
 * TEST-ONLY spec-exact CIP-0103 wallet for the user-journey e2e, reachable two
 * ways, as real wallets are:
 *
 * - Path A, `installExtensionWallet`: a browser extension that announces on
 *   `canton:announceProvider`, answers `SPLICE_WALLET_EXT_READY` with
 *   `SPLICE_WALLET_EXT_ACK`, and serves the splice postMessage protocol.
 * - Path B, `officialProviderAdapter`: an official provider SDK object of the
 *   `@canton-network/core-wallet-discovery` ProviderAdapter shape (what Walley,
 *   Vala or Cauri ship), handed to the kit in `adapters`.
 *
 * Both share one wallet core whose answers follow openrpc-dapp-api.json 0.5.0.
 * Its authorization of this origin persists in localStorage, as an extension's
 * or a hosted wallet's does, so a reload can restore the session. The e2e
 * drives the user's choices through `window.__journeyWallet`.
 */

export type Outcome = 'ok' | 'userRejects' | 'ledgerRejects' | 'unknown';

interface RpcError { code: number; message: string }
type Listener = (...args: unknown[]) => void;

export interface WalletControls {
  sign: Outcome;
  execute: Outcome;
  networkId: string;
  /** Every request the wallet received, in order. */
  received: Array<{ method: string; params?: unknown }>;
}

export const PARTY = `journey-user::1220${'ab'.repeat(32)}`;

const fail = (code: number, message: string): RpcError => ({ code, message });
const SESSION_METHODS = new Set(['getActiveNetwork', 'listAccounts', 'getPrimaryAccount', 'signMessage', 'prepareExecute', 'prepareExecuteAndWait', 'ledgerApi']);
const NO_PARAMS = new Set(['status', 'connect', 'disconnect', 'isConnected', 'getActiveNetwork', 'listAccounts', 'getPrimaryAccount']);
const PREPARE_KEYS = new Set(['commandId', 'commands', 'actAs', 'readAs', 'disclosedContracts', 'synchronizerId', 'packageIdSelectionPreference']);

class WalletCore {
  private listeners = new Map<string, Set<Listener>>();
  private sequence = 0;

  constructor(readonly id: string, readonly controls: WalletControls, private readonly storageKey: string) {}

  get connected(): boolean {
    return localStorage.getItem(this.storageKey) === 'authorized';
  }

  private set connected(value: boolean) {
    if (value) localStorage.setItem(this.storageKey, 'authorized');
    else localStorage.removeItem(this.storageKey);
  }

  on(event: string, listener: Listener): void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
  }

  off(event: string, listener: Listener): void {
    this.listeners.get(event)?.delete(listener);
  }

  /**
   * Delivered in order, before the request that caused it answers: a wallet
   * reports each lifecycle step as it happens.
   */
  emit(event: string, payload: unknown): void {
    this.listeners.get(event)?.forEach((listener) => listener(payload));
  }

  account() {
    return {
      primary: true, partyId: PARTY, status: 'allocated', hint: 'journey-user', publicKey: 'cHVibGljLWtleQ==',
      namespace: `1220${'ab'.repeat(32)}`, networkId: this.controls.networkId, signingProviderId: 'participant',
    };
  }

  status(providerType: string) {
    return {
      provider: { id: this.id, version: '0.5.0', providerType },
      connection: this.connected
        ? { isConnected: true, isNetworkConnected: true }
        : { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated', networkReason: 'Unauthenticated' },
      ...(this.connected ? { network: { networkId: this.controls.networkId } } : {}),
    };
  }

  async handle(method: string, params: unknown, providerType: string): Promise<unknown> {
    this.controls.received.push({ method, ...(params !== undefined ? { params } : {}) });
    if (NO_PARAMS.has(method)) {
      const empty = params === undefined || (Array.isArray(params) && params.length === 0) ||
        (typeof params === 'object' && params !== null && Object.keys(params).length === 0);
      if (!empty) throw fail(-32602, `Invalid params: ${method} takes none`);
    }
    if (SESSION_METHODS.has(method) && !this.connected) throw fail(4100, 'Unauthorized');
    switch (method) {
      case 'status': return this.status(providerType);
      case 'isConnected': return this.status(providerType).connection;
      case 'connect':
        this.connected = true;
        this.emit('statusChanged', this.status(providerType));
        this.emit('accountsChanged', [this.account()]);
        return { isConnected: true, isNetworkConnected: true };
      case 'disconnect':
        this.connected = false;
        this.emit('statusChanged', this.status(providerType));
        return null;
      case 'getActiveNetwork': return { networkId: this.controls.networkId };
      case 'listAccounts': return [this.account()];
      case 'getPrimaryAccount': return this.account();
      case 'signMessage': {
        const p = params as { message?: unknown } | undefined;
        if (!p || typeof p.message !== 'string' || Object.keys(p).length !== 1) throw fail(-32602, 'Invalid params: { message }');
        if (this.controls.sign === 'userRejects') throw fail(4001, 'User rejected the request.');
        return { signature: `sig:${p.message}` };
      }
      case 'ledgerApi': return { offset: 42 };
      case 'prepareExecute':
      case 'prepareExecuteAndWait': {
        const p = params as Record<string, unknown> | undefined;
        if (!p || !Array.isArray(p.commands) || Object.keys(p).some((key) => !PREPARE_KEYS.has(key))) {
          throw fail(-32602, 'Invalid params: JsPrepareSubmissionRequest');
        }
        const n = ++this.sequence;
        const commandId = typeof p.commandId === 'string' ? p.commandId : `wallet-command-${n}`;
        this.emit('txChanged', { status: 'pending', commandId });
        if (this.controls.execute === 'userRejects') {
          const error = fail(4001, 'User rejected the request.');
          this.emit('txChanged', { status: 'failed', commandId, error });
          throw error;
        }
        this.emit('txChanged', { status: 'signed', commandId, payload: { signature: 'dHhzaWc=', signedBy: 'participant', party: PARTY } });
        if (this.controls.execute === 'ledgerRejects') {
          const error = fail(-32003, 'Transaction rejected by the ledger');
          this.emit('txChanged', { status: 'failed', commandId, error });
          throw error;
        }
        // The wallet signed and sent it, then lost the ledger's answer: CIP-0103
        // wallets report that unconfirmed outcome as -32002.
        if (this.controls.execute === 'unknown') throw fail(-32002, 'The ledger did not confirm the transaction in time');
        const executed = { status: 'executed', commandId, payload: { updateId: `1220${n.toString(16).padStart(2, '0').repeat(32)}`, completionOffset: 100 + n } };
        this.emit('txChanged', executed);
        return method === 'prepareExecute' ? null : { tx: executed };
      }
    }
    throw fail(-32601, `Method not found: ${method}`);
  }
}

function controls(): WalletControls {
  return { sign: 'ok', execute: 'ok', networkId: 'canton:da-devnet', received: [] };
}

/** Path A: an announcing browser extension speaking the splice postMessage protocol. */
export function installExtensionWallet(id = 'journeywallet', name = 'Journey Extension Wallet'): WalletControls {
  const state = controls();
  const core = new WalletCore(id, state, `journey-wallet:${id}`);
  const post = (data: unknown) => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: location.origin })), 0);
  for (const event of ['statusChanged', 'accountsChanged', 'txChanged', 'messageSignature']) {
    core.on(event, (payload) => post({ type: 'SPLICE_WALLET_REQUEST', target: id, request: { jsonrpc: '2.0', method: event, params: payload } }));
  }
  const announce = () => window.dispatchEvent(new CustomEvent('canton:announceProvider', {
    detail: { id, name, icon: 'data:image/svg+xml;base64,PHN2Zy8+', target: id },
  }));
  window.addEventListener('canton:requestProvider', announce);
  window.addEventListener('message', (event: MessageEvent) => {
    // An extension's content script serves only its own page.
    if (event.origin !== location.origin) return;
    const data = event.data as { type?: string; target?: string; request?: { id?: unknown; method?: unknown; params?: unknown } } | null;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'SPLICE_WALLET_EXT_READY') {
      if (!data.target || data.target === id) post({ type: 'SPLICE_WALLET_EXT_ACK', target: id });
      return;
    }
    if (data.type !== 'SPLICE_WALLET_REQUEST' || !data.request || data.request.id == null) return;
    if (data.target && data.target !== id) return;
    const { id: rpcId, method, params } = data.request;
    core.handle(String(method), params, 'browser').then(
      (result) => post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: rpcId, result: result ?? null } }),
      (error: RpcError) => post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: rpcId, error } }),
    );
  });
  announce();
  return state;
}

/** Path B: an official provider SDK object (core-wallet-discovery ProviderAdapter shape). */
export function officialProviderAdapter(providerId = 'journey-official', name = 'Journey Official Wallet'): { adapter: unknown; controls: WalletControls } {
  const state = controls();
  const core = new WalletCore(providerId, state, `journey-wallet:${providerId}`);
  const makeProvider = () => {
    const provider = {
      request: (args: { method: string; params?: unknown }) => core.handle(args.method, args.params, 'remote'),
      on: (event: string, listener: Listener) => { core.on(event, listener); return provider; },
      emit: () => true,
      removeListener: (event: string, listener: Listener) => { core.off(event, listener); return provider; },
    };
    return provider;
  };
  const icon = 'data:image/svg+xml;base64,PHN2Zy8+';
  const adapter = {
    providerId,
    name,
    type: 'remote',
    icon,
    getInfo: () => ({ providerId, name, type: 'remote', icon }),
    detect: async () => true,
    provider: makeProvider,
    teardown: () => {},
    // A hosted wallet restores its own session from its own storage.
    restore: async () => (core.connected ? makeProvider() : null),
  };
  return { adapter, controls: state };
}
