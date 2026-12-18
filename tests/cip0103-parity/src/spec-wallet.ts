/**
 * A spec-exact CIP-0103 browser-extension wallet.
 *
 * It answers the synchronous dApp API (openrpc-dapp-api.json, vendored) over
 * the splice-wallet postMessage protocol the reference SDK speaks
 * (@canton-network/core-types WalletEvent, core-rpc-transport WindowTransport):
 * - announces `{ id, name, icon, target }` on `canton:requestProvider`;
 * - answers `SPLICE_WALLET_EXT_READY` with `SPLICE_WALLET_EXT_ACK`;
 * - answers `SPLICE_WALLET_REQUEST` (with a JSON-RPC id) with
 *   `SPLICE_WALLET_RESPONSE`, posted as a content script does (source window,
 *   page origin);
 * - pushes events as `SPLICE_WALLET_REQUEST` notifications without an id.
 *
 * Params are validated against the OpenRPC param schemas (-32602 otherwise),
 * a method that needs a session answers 4100 before connect, and an unknown
 * method -32601. Every result it returns is itself checked by the parity test.
 */
import { paramErrors } from './openrpc';

export const PARTY = `alice::1220${'ab'.repeat(32)}`;
export const PARTY_2 = `bob::1220${'cd'.repeat(32)}`;
export const NETWORK = 'canton:da-devnet';
export const LEDGER_API = 'https://ledger.spec.example/';
export const updateIdFor = (n: number) => `1220${n.toString(16).padStart(2, '0').repeat(32)}`;
export const COMMAND = { CreateCommand: { templateId: '#pkg:Main:Asset', createArguments: { owner: PARTY } } };

type Outcome = 'ok' | 'userRejects' | 'ledgerRejects';
interface RpcError { code: number; message: string; data?: unknown }
const rpcError = (code: number, message: string): RpcError => ({ code, message });

const SESSION_METHODS = new Set(['getActiveNetwork', 'listAccounts', 'getPrimaryAccount', 'signMessage', 'prepareExecute', 'prepareExecuteAndWait', 'ledgerApi']);

export function account(partyId: string, primary = true) {
  return {
    primary, partyId, status: 'allocated' as const, hint: partyId.split('::')[0], publicKey: 'cHVibGljLWtleQ==',
    namespace: `1220${'ab'.repeat(32)}`, networkId: NETWORK, signingProviderId: 'participant',
  };
}

export class SpecWallet {
  /** Every request received, in order. */
  readonly received: Array<{ method: string; params?: unknown }> = [];
  readonly requestDetails: unknown[] = [];
  readonly readyMessages: unknown[] = [];
  connected = false;
  sign: Outcome = 'ok';
  execute: Outcome = 'ok';
  private sequence = 0;
  private accounts = [account(PARTY)];
  private cleanups: Array<() => void> = [];

  constructor(readonly id = 'specwallet', readonly name = 'Spec Wallet') {}

  status() {
    return {
      provider: { id: this.id, version: '0.5.0', providerType: 'browser' as const },
      connection: this.connected
        ? { isConnected: true, isNetworkConnected: true }
        : { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated', networkReason: 'Unauthenticated' },
      ...(this.connected ? { network: { networkId: NETWORK, ledgerApi: LEDGER_API } } : {}),
    };
  }

  private post(data: unknown): void {
    setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: window.location.origin })), 0);
  }

  notify(method: string, params: unknown): void {
    this.post({ type: 'SPLICE_WALLET_REQUEST', target: this.id, request: { jsonrpc: '2.0', method, params } });
  }

  install(): this {
    const announce = () => window.dispatchEvent(new CustomEvent('canton:announceProvider', {
      detail: { id: this.id, name: this.name, icon: 'data:image/svg+xml;base64,PHN2Zy8+', target: this.id },
    }));
    const onRequest = (event: Event) => { this.requestDetails.push((event as CustomEvent).detail); announce(); };
    const onMessage = (event: MessageEvent) => {
      // An extension's content script serves only its own page: same-window
      // messages carry the page origin (jsdom's same-document dispatch, an
      // empty one).
      if (event.origin !== window.location.origin && event.origin !== '') return;
      const data = event.data as { type?: string; target?: string; request?: { id?: unknown; method?: unknown; params?: unknown } } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'SPLICE_WALLET_EXT_READY') {
        this.readyMessages.push(data);
        if (!data.target || data.target === this.id) this.post({ type: 'SPLICE_WALLET_EXT_ACK', target: this.id });
        return;
      }
      if (data.type !== 'SPLICE_WALLET_REQUEST' || !data.request || data.request.id == null) return;
      if (data.target && data.target !== this.id) return;
      const { id, method, params } = data.request;
      this.received.push({ method: String(method), ...(params !== undefined ? { params } : {}) });
      this.handle(String(method), params).then(
        (result) => this.post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id, result: result ?? null } }),
        (error: RpcError) => this.post({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id, error } }),
      );
    };
    window.addEventListener('canton:requestProvider', onRequest);
    window.addEventListener('message', onMessage as EventListener);
    this.cleanups.push(
      () => window.removeEventListener('canton:requestProvider', onRequest),
      () => window.removeEventListener('message', onMessage as EventListener),
    );
    announce();
    return this;
  }

  uninstall(): void {
    this.cleanups.splice(0).forEach((cleanup) => cleanup());
  }

  /** The user picks another account in the wallet. */
  switchAccount(): void {
    this.accounts = [account(PARTY, false), account(PARTY_2, true)];
    this.notify('accountsChanged', this.accounts);
  }

  /** The user disconnects the site in the wallet. */
  walletSideDisconnect(): void {
    this.connected = false;
    this.notify('statusChanged', this.status());
  }

  async handle(method: string, params: unknown): Promise<unknown> {
    const invalid = paramErrors(method, params);
    if (invalid && invalid[0]?.startsWith('Method not found')) throw rpcError(-32601, `Method not found: ${method}`);
    // Methods without params accept none, `[]` or `{}`.
    if (invalid === undefined) {
      const empty = params === undefined || (Array.isArray(params) && params.length === 0) ||
        (typeof params === 'object' && params !== null && Object.keys(params).length === 0);
      if (!empty) throw rpcError(-32602, `Invalid params: ${method} takes none`);
    } else if (invalid.length) {
      throw rpcError(-32602, `Invalid params: ${invalid.join('; ')}`);
    }
    if (SESSION_METHODS.has(method) && !this.connected) throw rpcError(4100, 'Unauthorized');
    switch (method) {
      case 'status': return this.status();
      case 'isConnected': return this.status().connection;
      case 'connect':
        this.connected = true;
        this.notify('statusChanged', this.status());
        this.notify('accountsChanged', this.accounts);
        return { isConnected: true, isNetworkConnected: true };
      case 'disconnect':
        this.connected = false;
        this.notify('statusChanged', this.status());
        return null;
      case 'getActiveNetwork': return { networkId: NETWORK, ledgerApi: LEDGER_API };
      case 'listAccounts': return this.accounts;
      case 'getPrimaryAccount': return this.accounts.find((a) => a.primary);
      case 'signMessage': {
        if (this.sign === 'userRejects') throw rpcError(4001, 'User rejected the request.');
        if (this.sign === 'ledgerRejects') throw rpcError(-32003, 'The signing provider rejected the request.');
        return { signature: `sig:${(params as { message: string }).message}` };
      }
      case 'ledgerApi': {
        const p = params as { resource: string };
        if (p.resource === '/v2/state/ledger-end') return { offset: 42 };
        return { echo: params };
      }
      case 'prepareExecute':
      case 'prepareExecuteAndWait': {
        const p = params as { commandId?: string };
        const n = ++this.sequence;
        const commandId = typeof p.commandId === 'string' ? p.commandId : `spec-command-${n}`;
        this.notify('txChanged', { status: 'pending', commandId });
        if (this.execute === 'userRejects') {
          const error = rpcError(4001, 'User rejected the request.');
          this.notify('txChanged', { status: 'failed', commandId, error });
          throw error;
        }
        this.notify('txChanged', { status: 'signed', commandId, payload: { signature: 'dHhzaWc=', signedBy: 'participant', party: PARTY } });
        if (this.execute === 'ledgerRejects') {
          const error = rpcError(-32003, 'Transaction rejected by the ledger');
          this.notify('txChanged', { status: 'failed', commandId, error });
          if (method === 'prepareExecuteAndWait') throw error;
          return null;
        }
        const executed = { status: 'executed' as const, commandId, payload: { updateId: updateIdFor(n), completionOffset: 100 + n } };
        this.notify('txChanged', executed);
        return method === 'prepareExecute' ? null : { tx: executed };
      }
    }
    throw rpcError(-32603, `unhandled ${method}`);
  }
}
