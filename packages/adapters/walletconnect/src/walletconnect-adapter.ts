/**
 * WalletConnect adapter for PartyLayer.
 *
 * WRAPS the official `WalletConnectAdapter` from `@canton-network/dapp-sdk` —
 * SIWX, the `canton_` method mapping, `session_event` handling, pairing-URI
 * delivery, and restore all come from the official adapter. This package only
 * adapts that surface to PartyLayer's `WalletAdapter` contract.
 *
 * BUILD CONSTRAINT (PR #18 landmine): `@canton-network/dapp-sdk`'s single barrel
 * entry statically does `import SignClient from '@walletconnect/sign-client'`
 * (an OPTIONAL peer). A static/top-level import of the barrel therefore eagerly
 * pulls `@walletconnect/sign-client` and breaks webpack/Next consumers that
 * haven't installed it. So the barrel is imported ONLY via dynamic `import()`
 * inside `connect()`/`restore()` — never statically — and this adapter is
 * OPT-IN (NOT in `getBuiltinAdapters()`): an app enables it by registering it
 * via `config.adapters` and installing the optional `@walletconnect/*` peers.
 */

import {
  CapabilityNotSupportedError,
  TransportError,
  WalletConnectSetupError,
  getWalletConnectSetup,
  detectNetworkMismatch,
  fromCAIP2Network,
  isRecognizedNetwork,
  mapSubmitError,
  mapUnknownErrorToPartyLayerError,
  resolveReportedNetwork,
  toPartyId,
  toCAIP2Network,
  toSignature,
  normalizeWalletReceipt,
  toWalletId,
  normalizeLedgerMethodLower,
  ledgerApiBodyToObject,
  type AdapterConnectResult,
  type AdapterContext,
  type AdapterDetectResult,
  type AdapterEventName,
  type CapabilityKey,
  type LedgerApiParams,
  type LedgerApiResult,
  type NetworkId,
  type PartyId,
  type PersistedSession,
  type Session,
  type SignedMessage,
  type SignedTransaction,
  type SignMessageParams,
  type SignTransactionParams,
  type SubmitTransactionParams,
  type TxReceipt,
  type WalletAdapter,
} from '@partylayer/core';

const WALLET_ID = 'walletconnect';

/** Inline WalletConnect mark so the picker has an icon without a network fetch. */
const WALLETCONNECT_ICON =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iOCIgZmlsbD0iIzM0OTZmZiIvPjxwYXRoIGQ9Ik05LjUgMTIuNWMzLjYtMy41IDkuNC0zLjUgMTMgMGwuNC40Yy4yLjIuMi41IDAgLjdsLTEuNSAxLjVjLS4xLjEtLjIuMS0uMyAwbC0uNi0uNmMtMi41LTIuNC02LjUtMi40LTkgMGwtLjcuNmMtLjEuMS0uMi4xLS4zIDBMOC41IDEzLjVjLS4yLS4yLS4yLS41IDAtLjd6IiBmaWxsPSIjZmZmIi8+PC9zdmc+';

/**
 * Capabilities exposed over WalletConnect. WC reaches hosted/mobile wallets, so
 * it is a remote signer; `signTransaction` is intentionally absent (Canton WC
 * fuses sign-and-submit via `prepareExecute`).
 */
const WC_CAPABILITIES: CapabilityKey[] = [
  'connect',
  'disconnect',
  'restore',
  'signMessage',
  'submitTransaction',
  'ledgerApi',
  'events',
  'remoteSigner',
  'deeplink',
];

/** SIWX (Sign-In-With-Canton) params, forwarded verbatim to the official adapter. */
export interface SignInWithCantonParams {
  domain: string;
  uri: string;
  version: string;
  statement?: string;
  nonce?: string;
  requestId?: string;
  notBefore?: string;
  issuedAt?: string;
  expirationTime?: string;
  resources?: string[];
}

export interface WalletConnectAdapterConfig {
  /**
   * Your application's WalletConnect (Reown) project id, from https://dashboard.reown.com (required).
   * Empty or placeholder values throw `WalletConnectSetupError`.
   */
  projectId: string;
  /** dApp metadata shown to the wallet during pairing. */
  metadata?: {
    name: string;
    description: string;
    url: string;
    icons: string[];
  };
  /**
   * Called with the WalletConnect pairing URI. Wire this to the connect modal's
   * QR UI (mirrors how adapter-loop surfaces its pairing QR). The official
   * adapter fires it once the session proposal is created.
   */
  onUri?: (uri: string) => void;
  /** Optional SIWX request triggered after the session is established. */
  signInWithCanton?: SignInWithCantonParams;
  /** Callback for the SIWX result. */
  onSignInWithCanton?: (result: unknown) => void;
  /**
   * Optional explicit CAIP-2 chain override. If unset, the chain is derived
   * from the PartyLayer-configured network (`ctx.network`): 'devnet' →
   * 'canton:devnet', 'testnet' → 'canton:testnet', 'mainnet' →
   * 'canton:mainnet', the ids the official dApp SDK and Canton wallets register.
   * Canton WalletConnect chain ids are wallet-defined, so set this when your
   * wallet registers another id (for example 'canton:production'). A wallet that
   * reports exactly this chain is treated as being on the configured network.
   */
  chainId?: string;
}

/**
 * Structural view of the official adapter we drive. Declared locally (NOT
 * imported from `@canton-network/dapp-sdk`) so this module references no
 * dapp-sdk types and stays free of any static dapp-sdk import.
 */
interface OfficialWcAdapter {
  request<T = unknown>(args: { method: string; params?: unknown }): Promise<T>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener(event: string, listener: (...args: unknown[]) => void): unknown;
  teardown(): void;
  restore(): Promise<unknown>;
  detect(): Promise<boolean>;
}

type OfficialWcFactory = (
  config: Record<string, unknown>,
) => OfficialWcAdapter | Promise<OfficialWcAdapter>;

export interface WalletConnectAdapterOptions {
  /**
   * Test seam: supply the official adapter instead of dynamically importing
   * `@canton-network/dapp-sdk`. Defaults to the real dynamic import.
   */
  createOfficialAdapter?: OfficialWcFactory;
}

/**
 * Default factory: dynamically imports the dapp-sdk barrel (deferring
 * `@walletconnect/sign-client` to connect time) and builds the official adapter.
 */
async function defaultCreateOfficialAdapter(
  config: Record<string, unknown>,
): Promise<OfficialWcAdapter> {
  const mod = (await import('@canton-network/dapp-sdk')) as unknown as {
    WalletConnectAdapter: { create(c: Record<string, unknown>): OfficialWcAdapter };
  };
  return mod.WalletConnectAdapter.create(config);
}

/**
 * WalletConnect chain id for each PartyLayer network. Canton WalletConnect chain
 * ids are wallet-defined (`canton:<network-id>` from the wallet's configuration),
 * not PartyLayer's `canton:da-*` ids: no Canton wallet registers those. These are
 * the ids the official SDK proposes (@canton-network/dapp-sdk 1.8.0
 * dist/index.js:602 defaults to `canton:devnet`) and that Canton wallets report.
 */
const WALLETCONNECT_CHAINS: Record<string, string> = {
  devnet: 'canton:devnet',
  testnet: 'canton:testnet',
  mainnet: 'canton:mainnet',
};

/** The WalletConnect chain id for a PartyLayer network ('devnet', 'canton:da-devnet', …). */
function walletConnectChainId(network: string): string {
  const short = network.includes(':') ? fromCAIP2Network(network) : network;
  return WALLETCONNECT_CHAINS[short] ?? toCAIP2Network(network).networkId;
}

/** PartyLayer adapter event → CIP-0103 event emitted by the official adapter. */
const EVENT_MAP: Partial<Record<AdapterEventName, string>> = {
  txStatus: 'txChanged',
  connect: 'connected',
  disconnect: 'disconnected',
  // The official adapter reports a wallet-side disconnect (WalletConnect
  // session_delete, expiry) only as the standard CIP-0103 statusChanged with
  // connection.isConnected false; only that form ends the session.
  sessionExpired: 'statusChanged',
};

/** A CIP-0103 status that explicitly says the wallet connection has ended. */
function statusEndsSession(status: unknown): boolean {
  const value = status as { isConnected?: unknown; connection?: { isConnected?: unknown } } | null | undefined;
  return value?.isConnected === false || value?.connection?.isConnected === false;
}

export class WalletConnectAdapter implements WalletAdapter {
  readonly walletId = toWalletId(WALLET_ID);
  readonly name = 'WalletConnect';

  private readonly config: WalletConnectAdapterConfig;
  private readonly createOfficial: OfficialWcFactory;
  private official: OfficialWcAdapter | null = null;
  /** CAIP-2 chain the memoized `official` adapter was built with (for rebuild-on-change). */
  private officialChain?: string;
  /** Per-connect display-URI callback (e.g. from the connect modal). */
  private activeDisplayUri?: (uri: string) => void;
  /**
   * Set while our own disconnect runs. The official adapter's `disconnect`
   * emits `statusChanged` with `isConnected: false` synchronously, before it
   * contacts the wallet; that is the user's own disconnect, not an expiry.
   */
  private disconnecting = false;

  constructor(config: WalletConnectAdapterConfig, options?: WalletConnectAdapterOptions) {
    // Empty, whitespace and example ids ("YOUR_PROJECT_ID") can never pair:
    // fail here with the fix, not later at the relay.
    const setup = getWalletConnectSetup(config);
    if (setup.status !== 'ready') throw new WalletConnectSetupError(setup);
    this.config = { ...config, projectId: setup.projectId };
    this.createOfficial = options?.createOfficialAdapter ?? defaultCreateOfficialAdapter;
  }

  getCapabilities(): CapabilityKey[] {
    return WC_CAPABILITIES;
  }

  /**
   * WalletConnect is an always-available connection METHOD (not extension-gated)
   * when a `projectId` is configured. Pure (no dynamic import) so rendering the
   * picker never pulls dapp-sdk.
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    // WalletConnect is a relay: nothing is installed locally, configured or not.
    // `installed: true` for "the app set a projectId" answered a different
    // question from the one asked. There is no unconfigured branch here because
    // the constructor throws without a projectId, so this adapter cannot exist
    // in that state.
    return {
      installed: false,
      availability: { kind: 'no-local-install' },
      reason: 'Scan the QR with a Canton wallet — nothing is installed locally',
    };
  }

  /** WalletInfo-ish metadata for pickers that surface adapters directly. */
  getInfo(): { id: string; name: string; icon: string } {
    return { id: WALLET_ID, name: this.name, icon: WALLETCONNECT_ICON };
  }

  /** Resolve the CAIP-2 chain: explicit config.chainId wins, else derive from the network. */
  private resolveChainId(network?: NetworkId): string | undefined {
    let chain = this.config.chainId;
    if (!chain && network) {
      try {
        chain = walletConnectChainId(network);
      } catch {
        /* invalid custom network → leave unset (dapp-sdk picks its own default) */
      }
    }
    return chain;
  }

  private buildOfficialConfig(network?: NetworkId): Record<string, unknown> {
    const cfg: Record<string, unknown> = { projectId: this.config.projectId };
    if (this.config.metadata) cfg.metadata = this.config.metadata;
    // Always wrap `onUri` so the pairing URI reaches BOTH the integrator's
    // config callback AND the per-connect `onDisplayUri` (e.g. the connect
    // modal's QR), without the integrator having to hand-wire anything.
    cfg.onUri = (uri: string) => this.deliverDisplayUri(uri);
    if (this.config.signInWithCanton) cfg.signInWithCanton = this.config.signInWithCanton;
    if (this.config.onSignInWithCanton) cfg.onSignInWithCanton = this.config.onSignInWithCanton;
    // Chain precedence: explicit config.chainId > CAIP-2 derived from ctx.network
    // > unset. Unset only when neither is available (invalid custom network).
    const chain = this.resolveChainId(network);
    if (chain) cfg.chainId = chain;
    return cfg;
  }

  /** Fan the pairing URI out to the integrator callback + the active connect's handler. */
  private deliverDisplayUri(uri: string): void {
    try {
      this.config.onUri?.(uri);
    } catch {
      /* integrator callback must not break connect */
    }
    this.activeDisplayUri?.(uri);
  }

  private async ensureOfficial(network?: NetworkId): Promise<OfficialWcAdapter> {
    if (!this.official) {
      this.official = await this.createOfficial(this.buildOfficialConfig(network));
      this.officialChain = this.resolveChainId(network);
      return this.official;
    }
    // Already built. Rebuild only when a network is explicitly provided (connect/
    // restore) AND its resolved chain differs — a live network switch picks up
    // the new chain. Callers without a network (signMessage, ledgerApi, …) reuse
    // the existing adapter so an active session is never torn down.
    if (network !== undefined) {
      const chain = this.resolveChainId(network);
      if (chain !== this.officialChain) {
        this.official = await this.createOfficial(this.buildOfficialConfig(network));
        this.officialChain = chain;
      }
    }
    return this.official;
  }

  async connect(
    ctx: AdapterContext,
    opts?: {
      timeoutMs?: number;
      partyId?: PartyId;
      preferInstalled?: boolean;
      onDisplayUri?: (uri: string) => void;
      signal?: AbortSignal;
    },
  ): Promise<AdapterConnectResult> {
    const signal = opts?.signal ?? ctx.abortSignal;
    const canceled = () => new TransportError('WalletConnect connection was canceled', undefined, { reason: 'aborted' });
    this.activeDisplayUri = opts?.onDisplayUri;
    const restorePopup = suppressBlankWalletPopup();
    let onAbort: (() => void) | undefined;
    try {
      // A connect the caller already gave up on opens no pairing.
      if (signal?.aborted) throw canceled();
      const wc = await this.ensureOfficial(ctx.network);
      if (signal?.aborted) throw canceled();

      // Establishes the WC session: fires `onUri` (→ display URI / modal QR),
      // then awaits wallet approval. When the caller gives up, stop waiting and
      // tear the pairing and its modal down; an approval that still arrives is
      // disconnected rather than left behind.
      const connecting = wc.request<{ isConnected?: boolean } | boolean>({ method: 'connect' });
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          reject(canceled());
          connecting.then(() => wc.request({ method: 'disconnect' }), () => {}).catch(() => {});
          try { wc.teardown(); } catch { /* best-effort cleanup */ }
          if (this.official === wc) {
            this.official = null;
            this.officialChain = undefined;
          }
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      aborted.catch(() => {});
      const connected = await Promise.race([connecting, aborted]);
      if (connected === false || (connected && typeof connected === 'object' && connected.isConnected === false)) {
        throw new TransportError('WalletConnect did not establish a connection');
      }

      const account = await wc.request<{
        partyId: string;
        publicKey?: string;
        namespace?: string;
        networkId?: string;
        signingProviderId?: string;
        hint?: string;
      }>({ method: 'getPrimaryAccount' });
      assertPrimaryAccount(account);

      let status: {
        network?: { networkId?: string; ledgerApi?: { baseUrl?: string } };
        session?: { userId?: string; expiresAt?: number };
      } = {};
      try {
        status = await wc.request({ method: 'status' });
      } catch {
        // status is best-effort enrichment
      }

      const partyId = toPartyId(account.partyId);
      const network = await this.walletNetwork(
        wc, [status.network?.networkId, account.networkId], ctx.network,
      );
      if (!network.reported) {
        ctx.logger.warn('WalletConnect wallet reported no network; recording the configured network unverified', {
          network: ctx.network,
        });
      }

      ctx.logger.info('Connected to WalletConnect', { partyId: account.partyId });

      return {
        partyId,
        session: {
          walletId: this.walletId,
          // The wallet's own network, so the client reports a real mismatch.
          // ctx.network only when the wallet reports none.
          network: network.network as NetworkId,
          createdAt: Date.now(),
          ...(typeof status.session?.expiresAt === 'number'
            ? { expiresAt: status.session.expiresAt }
            : {}),
          metadata: buildSessionMetadata(account, status),
        },
        capabilities: this.getCapabilities(),
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'connect',
        transport: 'remote',
        details: { origin: ctx.origin, network: ctx.network },
      });
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      restorePopup();
      this.activeDisplayUri = undefined;
    }
  }

  /**
   * The wallet's network from its reports, asking `getActiveNetwork` only when
   * they name no recognized network. An unrecognized network is kept, never
   * replaced by `configured`, except the app's own `config.chainId`: a wallet
   * reporting that chain is on the configured network by the app's declaration.
   */
  private async walletNetwork(
    wc: OfficialWcAdapter,
    reports: unknown[],
    configured: string,
  ): Promise<{ network: string; reported: boolean }> {
    const overridden = (value: unknown): unknown =>
      this.config.chainId !== undefined && value === this.config.chainId ? configured : value;
    let reading = resolveReportedNetwork(reports.map(overridden), configured);
    if (!reading.reported || !isRecognizedNetwork(reading.network)) {
      let active: unknown;
      try {
        const result = await wc.request<unknown>({ method: 'getActiveNetwork' });
        active = typeof result === 'string' ? result : (result as { networkId?: unknown } | null)?.networkId;
      } catch {
        /* getActiveNetwork is optional enrichment here. */
      }
      reading = resolveReportedNetwork([...reports, active].map(overridden), configured);
    }
    return reading;
  }

  async disconnect(ctx: AdapterContext, _session: Session): Promise<void> {
    const wc = this.official;
    if (!wc) return;
    this.disconnecting = true;
    try {
      await wc.request({ method: 'disconnect' });
    } catch (err) {
      ctx.logger.warn('Error during WalletConnect disconnect request', err);
    } finally {
      this.disconnecting = false;
    }
    try {
      wc.teardown();
    } catch (err) {
      ctx.logger.warn('Error during WalletConnect teardown', err);
    }
    this.official = null;
  }

  async restore(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    try {
      if (persisted.expiresAt && Date.now() >= persisted.expiresAt) return null;
      const wc = await this.ensureOfficial(ctx.network);
      const restored = await wc.restore();
      if (!restored) {
        this.official = null;
        return null;
      }
      const account = await wc.request<{ partyId?: string; networkId?: string }>({ method: 'getPrimaryAccount' });
      assertPrimaryAccount(account);
      if (account.partyId !== persisted.partyId) return null;
      let status: {
        isConnected?: boolean;
        connection?: { isConnected?: boolean };
        network?: { networkId?: string };
        session?: { expiresAt?: number };
      } = {};
      try { status = await wc.request({ method: 'status' }); } catch { /* Some paired wallets do not implement status. */ }
      if (status?.connection?.isConnected === false || status?.isConnected === false) return null;
      const reportedNetworks = [status?.network?.networkId, account.networkId];
      // Any recognized report on another network refuses, even if another agrees.
      if (reportedNetworks.some(network => typeof network === 'string' && isRecognizedNetwork(network) &&
          detectNetworkMismatch(persisted.network, network))) return null;
      const network = await this.walletNetwork(wc, reportedNetworks, persisted.network);
      if (network.reported && detectNetworkMismatch(persisted.network, network.network)) return null;
      const expiresAt = status?.session?.expiresAt;
      if (typeof expiresAt === 'number' && Date.now() >= expiresAt) return null;
      ctx.logger.debug('Restored WalletConnect session', { partyId: persisted.partyId });
      return { ...persisted, walletId: this.walletId, ...(typeof expiresAt === 'number' ? { expiresAt } : {}) };
    } catch (err) {
      ctx.logger.warn('Failed to restore WalletConnect session', err);
      return null;
    }
  }

  async signMessage(
    _ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    try {
      const wc = await this.ensureOfficial();
      // The official adapter prefixes `canton_`, so this issues a
      // `canton_signMessage` request over the WalletConnect session.
      const result = await wc.request<{ signature?: string; partyId?: string; message?: string }>({
        method: 'signMessage',
        params: { message: params.message },
      });
      if (typeof result?.signature !== 'string' || !result.signature.trim()) {
        throw new TransportError('WalletConnect returned an invalid message signature');
      }
      if ((result.partyId !== undefined && result.partyId !== session.partyId) ||
        (result.message !== undefined && result.message !== params.message)) {
        throw new TransportError('WalletConnect signed for an unexpected message or party');
      }
      return {
        signature: toSignature(result?.signature ?? ''),
        partyId: session.partyId,
        message: params.message,
        nonce: params.nonce,
        domain: params.domain,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'signMessage',
        transport: 'remote',
        details: { sessionId: session.sessionId },
      });
    }
  }

  async signTransaction(
    _ctx: AdapterContext,
    _session: Session,
    _params: SignTransactionParams,
  ): Promise<SignedTransaction> {
    throw new CapabilityNotSupportedError(
      this.walletId,
      'signTransaction — Canton WalletConnect fuses sign-and-submit. Use submitTransaction instead.',
    );
  }

  async submitTransaction(
    _ctx: AdapterContext,
    session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    const context = {
      walletId: this.walletId,
      phase: 'submitTransaction',
      transport: 'remote',
      details: { sessionId: session.sessionId },
    } as const;
    let wc: OfficialWcAdapter;
    try {
      wc = await this.ensureOfficial();
    } catch (err) {
      // Nothing was sent yet.
      throw mapUnknownErrorToPartyLayerError(err, context);
    }
    let result: unknown;
    try {
      result = await wc.request<unknown>({ method: 'prepareExecuteAndWait', params: params.signedTx });
    } catch (err) {
      // CIP-0103 over WalletConnect: the same submit-error mapping as the
      // generic CIP-0103 path. -32003 is a definite failure, an ambiguous error
      // after dispatch is an unknown outcome, and a definite wallet answer
      // (4001, 4100, -32602) keeps its own meaning.
      throw mapUnknownErrorToPartyLayerError(mapSubmitError(err, params.signedTx, this.walletId), context);
    }
    // The wallet has accepted the command, so the result is read through the
    // shared receipt contract: no invented id (never "pending"), an explicit
    // failed/rejected status is terminal, and a contradiction is an unknown
    // outcome. Absent an updateId it is an acknowledgement, never a failure
    // that would invite a resubmit.
    const request = params.signedTx as { commandId?: unknown } | null | undefined;
    return normalizeWalletReceipt(result, {
      commandId: typeof request?.commandId === 'string' ? request.commandId : undefined,
      walletId: this.walletId,
    });
  }

  async ledgerApi(
    _ctx: AdapterContext,
    session: Session,
    params: LedgerApiParams,
  ): Promise<LedgerApiResult> {
    try {
      const wc = await this.ensureOfficial();
      // Proxies a JSON Ledger API request through the wallet via
      // `canton_ledgerApi`.
      // The relayed Canton wallet expects the canonical CIP-0103 shape:
      // lower-case verb + an OBJECT body. Normalize the friendly boundary params.
      const body = ledgerApiBodyToObject(params.body);
      const result = await wc.request<unknown>({
        method: 'ledgerApi',
        params: {
          requestMethod: normalizeLedgerMethodLower(params.requestMethod),
          resource: params.resource,
          ...(body !== undefined ? { body } : {}),
          ...(params.query === undefined ? {} : { query: params.query }),
          ...(params.path === undefined ? {} : { path: params.path }),
        },
      });
      const maybeResponse = (result as { response?: unknown } | null)?.response;
      const response =
        typeof result === 'string'
          ? result
          : typeof maybeResponse === 'string'
            ? maybeResponse
            : JSON.stringify(result ?? null);
      return { response };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'ledgerApi',
        transport: 'remote',
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Subscribe to adapter events by delegating to the official adapter's event
   * bus (events arrive via `session_event` and are buffered until a listener
   * attaches, so a late subscriber still receives them). Returns an unsubscribe.
   */
  on(event: AdapterEventName, handler: (payload: unknown) => void): () => void {
    const wc = this.official;
    const mapped = EVENT_MAP[event];
    if (!wc || !mapped) {
      return () => {
        /* not connected yet, or no mapped wallet event */
      };
    }

    const listener =
      event === 'txStatus'
        ? (...args: unknown[]) => {
            const tx = args[0] as { status?: string; commandId?: string } | undefined;
            // A status without a command id cannot be tied to any submission.
            if (!tx || typeof tx.commandId !== 'string' || !tx.commandId) return;
            const status = mapTxStatus(tx.status);
            if (!status) return;
            handler({ status, commandId: tx.commandId, raw: tx });
          }
        : event === 'sessionExpired'
          ? (...args: unknown[]) => {
              // Our own disconnect reports the same status; only a wallet-side
              // end (session_delete, expiry) is an expired session.
              if (this.disconnecting || !statusEndsSession(args[0])) return;
              const connection = (args[0] as { connection?: { reason?: unknown } }).connection;
              handler({ reason: typeof connection?.reason === 'string' ? connection.reason : undefined, raw: args[0] });
            }
          : (...args: unknown[]) => handler(args[0]);

    wc.on(mapped, listener);
    return () => {
      try {
        wc.removeListener(mapped, listener);
      } catch {
        /* provider torn down */
      }
    };
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────

function assertPrimaryAccount<T extends { partyId?: unknown } | null | undefined>(account: T): asserts account is T & { partyId: string } {
  if (typeof account?.partyId !== 'string' || !account.partyId.trim()) {
    throw new TransportError('WalletConnect did not return a primary party');
  }
}

/**
 * The official dapp-sdk adapter unconditionally opens a blank popup via
 * `window.open('', 'wallet-popup')` (its own QR popup) during WC connect, even
 * when we render the QR ourselves. There is no config flag to disable it, so we
 * narrowly intercept ONLY that specific `window.open` (target `wallet-popup`)
 * for the duration of connect and return null — which makes `showUriInPopup`
 * early-return without creating a window. Returns a restore function; all other
 * `window.open` calls pass through untouched.
 */
function suppressBlankWalletPopup(): () => void {
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    return () => {};
  }
  const original = window.open;
  window.open = ((
    url?: string | URL,
    target?: string,
    features?: string,
  ): Window | null => {
    if (target === 'wallet-popup') return null;
    return original.call(window, url as string, target as string, features as string);
  }) as typeof window.open;
  return () => {
    window.open = original;
  };
}

/**
 * Translate Canton `txChanged` statuses to PartyLayer's TransactionStatus. A
 * rejection stays a rejection. A status this SDK does not know is dropped, not
 * reported as a failure: "failed" tells the app the command did not commit,
 * which nothing here proves.
 */
function mapTxStatus(
  status: string | undefined,
): 'pending' | 'submitted' | 'committed' | 'rejected' | 'failed' | undefined {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'signed':
      return 'submitted';
    case 'executed':
      return 'committed';
    case 'rejected':
      return 'rejected';
    case 'failed':
      return 'failed';
    default:
      return undefined;
  }
}

/** String-only Session metadata (Session.metadata is Record<string,string>). */
function buildSessionMetadata(
  account: {
    publicKey?: string;
    namespace?: string;
    networkId?: string;
    signingProviderId?: string;
    hint?: string;
  },
  status: {
    network?: { networkId?: string; ledgerApi?: { baseUrl?: string } };
    session?: { userId?: string };
  },
): Record<string, string> {
  const meta: Record<string, string> = { transport: 'walletconnect' };
  if (account.publicKey) meta.publicKey = account.publicKey;
  if (account.namespace) meta.namespace = account.namespace;
  if (account.networkId) meta.networkId = account.networkId;
  if (account.signingProviderId) meta.signingProviderId = account.signingProviderId;
  if (account.hint) meta.hint = account.hint;
  if (status.network?.networkId) meta.networkId = status.network.networkId;
  if (status.network?.ledgerApi?.baseUrl) meta.ledgerApiBaseUrl = status.network.ledgerApi.baseUrl;
  if (status.session?.userId) meta.userId = status.session.userId;
  return meta;
}
