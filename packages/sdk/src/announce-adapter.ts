/**
 * Dynamic adapter for an announced CIP-0103 wallet that has no first-party
 * PartyLayer adapter.
 *
 * Canonical contract (provider.md): after `canton:requestProvider`, wallets
 * announce `{ id, name?, icon?, target? }`; "the SDK … registers one adapter
 * per id with providerId `browser:ext:<id>`". This adapter is that registration
 * for the UNKNOWN case — it delegates every call to a `CIP0103Provider` bound to
 * the wallet's own extension `target` channel (built by
 * `createExtensionChannelProvider({ target: announced.target ?? announced.id })`).
 * Because the channel is target-scoped, a click on this entry can ONLY ever
 * reach the wallet that announced it — never a shared `window.canton` slot or
 * another wallet (the A2 collision guarantee), and future announce-capable
 * Canton wallets light up with zero code changes.
 *
 * KNOWN wallets (Console, Send, …) never use this class — the SDK's identity
 * bridge maps their announce id to their existing adapter via `providerDetection`.
 *
 * CAPABILITIES: `restore`, `ledgerApi` and `events` build on `status`,
 * `getPrimaryAccount`, `ledgerApi` and `txChanged`, which CIP-0103 makes
 * mandatory for every wallet (core/src/cip0103-types.ts CIP0103_MANDATORY_METHODS
 * and CIP0103_EVENTS). So they are ON by default, for a wallet the catalog does
 * not know as much as for one it does. A registry announce entry
 * (`adapter.transport: 'announce'`) can only switch one OFF, via
 * {@link AnnounceAdapterConfig}, for a wallet that does not honor it. A method
 * switched off stays `undefined` (feature detection honest) and
 * `getCapabilities()` derives from what is actually present.
 */
import type {
  AdapterConnectResult,
  AdapterContext,
  AdapterDetectResult,
  AdapterEventName,
  CapabilityKey,
  CIP0103Account,
  CIP0103EventListener,
  CIP0103Provider,
  CIP0103TxChangedEvent,
  LedgerApiParams,
  LedgerApiResult,
  NetworkId,
  PersistedSession,
  Session,
  SignMessageParams,
  SignedMessage,
  SubmitTransactionParams,
  TxReceipt,
  WalletAdapter,
  WalletId,
} from '@partylayer/core';
import { toPartyId, toWalletId, detectNetworkMismatch, SubmissionOutcomeUnknownError, TimeoutError } from '@partylayer/core';
import { canonicalLedgerApiParams } from './ledger-response';
import { readWalletNetwork, warnUnreportedNetwork } from './wallet-network';
import { submitViaPrepareExecute, type ExecuteVerbState } from './prepare-execute';
import { normalizeSignedMessage } from './sign-message';
import { assertConnectionAccepted, assertPrimaryParty, preapprovalOf } from './connection-result';
import { disconnectThroughOwner, nativeAdapterCopies, nativeOwnerBindings } from './native-owner-bindings';
import { InflightCommands, bridgeInflight, submittedCommandId } from './inflight-tx';

/** Capabilities of the generic announce bridge, including before installation. */
export function getAnnounceCapabilities(config: AnnounceAdapterConfig = {}): CapabilityKey[] {
  const caps: CapabilityKey[] = ['connect'];
  if (config.signMessage !== false) caps.push('signMessage');
  caps.push('submitTransaction');
  if (config.restore !== false) caps.push('restore');
  if (config.ledgerApi !== false) caps.push('ledgerApi');
  if (config.events !== false) caps.push('events');
  return caps;
}

/**
 * Map a registry announce entry (`adapter.transport: 'announce'`) to the
 * adapter config. The CIP-0103 baseline (`restore`, `ledgerApi`, `events`,
 * `signMessage`) is on unless the entry sets the flag to `false`: registry data
 * can only switch a capability off, never be required to switch it on. `events`
 * and `signMessage` come from `capabilities`, the rest from `adapter.config`.
 * (The programmatic `mapError` hook is supplied at construction: JSON registry
 * data cannot carry a function.)
 */
export function announceConfigFromRegistry(entry: {
  capabilities?: { events?: boolean; signMessage?: boolean };
  adapter?: { config?: Record<string, unknown> };
}): AnnounceAdapterConfig {
  const cfg = entry.adapter?.config ?? {};
  const config: AnnounceAdapterConfig = {
    events: entry.capabilities?.events !== false && cfg.events !== false,
    signMessage: entry.capabilities?.signMessage !== false,
    restore: cfg.restore !== false,
    ledgerApi: cfg.ledgerApi !== false,
    metadata: cfg.metadata === true,
    signMessageBase64: cfg.signMessageBase64 === true,
    // Only present when set, so the derived config of every other entry is unchanged.
    ...(cfg.announceChannel === true && { announceChannel: true }),
    ...(cfg.pushedFailureNotFinal === true && { pushedFailureNotFinal: true }),
  };
  // staticMetadata: declarative string to string only. Non-string values are dropped.
  const sm = cfg.staticMetadata;
  if (sm && typeof sm === 'object') {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(sm as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    if (Object.keys(out).length > 0) config.staticMetadata = out;
  }
  return config;
}

/** Canonical providerId prefix for an announced extension (provider.md: `browser:ext:<id>`). */
export const ANNOUNCED_WALLET_ID_PREFIX = 'browser:ext:';

/** Build the canonical SDK walletId for an announced extension id. */
export function announcedWalletId(announceId: string): WalletId {
  return toWalletId(`${ANNOUNCED_WALLET_ID_PREFIX}${announceId}`);
}

/**
 * Configuration for an announced wallet. Sourced from its registry entry
 * (`adapter.transport: 'announce'`, see {@link announceConfigFromRegistry}).
 * `restore`, `ledgerApi`, `events` and `signMessage` are the CIP-0103 baseline
 * and default to on; set one to `false` to switch it off for a wallet that does
 * not honor it. `metadata` and `signMessageBase64` are opt-in.
 */
export interface AnnounceAdapterConfig {
  /**
   * `on()`: bridge the provider's CIP-0103 `txChanged` to adapter `txStatus`.
   * Defaults to true; false switches it off.
   */
  events?: boolean;
  /**
   * Whether the wallet supports signMessage. Defaults to true, the CIP-0103
   * baseline, so an entry that omits it is unchanged. Set false for a wallet that
   * answers signMessage with the unsupported code (4200), so the reported
   * capability set omits signMessage and a dApp never offers a sign action that
   * would fail. This can only make the reported set more accurate, never more
   * permissive.
   */
  signMessage?: boolean;
  /**
   * `restore()`: silent `status()`/`getPrimaryAccount()` probe and party match.
   * Defaults to true; false switches it off.
   */
  restore?: boolean;
  /**
   * `ledgerApi()`: proxy the standard CIP-0103 `ledgerApi` call. Defaults to
   * true; false switches it off.
   */
  ledgerApi?: boolean;
  /** Populate the richer `session.metadata` on connect when the provider returns it. */
  metadata?: boolean;
  /**
   * Base64-encode the `signMessage` payload. LIVE-VERIFIED: Console's
   * `window.canton` signMessage expects `{ message: <base64 string> }` (base64 of
   * the message's UTF-8 bytes, with NO `metaData`); raw text, `{ hex }`, and
   * `metaData` all crash inside Console. Absent/false keeps the raw string the
   * spec type declares (e.g. Send). Opt-in, like the other flags — no
   * wallet-specific code in the adapter; the registry `adapter.config` drives it.
   */
  signMessageBase64?: boolean;
  /**
   * Declarative wallet-specific STATIC metadata (e.g. `{ signingMethod:
   * 'webauthn-prf' }`) — the wagmi connector-property pattern (like rdns/iconUrl).
   * Merged into `session.metadata` ONLY when `metadata` is enabled, and FILLS
   * GAPS: runtime RPC values (from `status`/account) take precedence on a key
   * collision (EIP-6963: the wallet's runtime announce is authoritative).
   */
  staticMetadata?: Record<string, string>;
  /**
   * Reach the wallet only over the target channel it announced, even when it
   * also owns an injected global such as `window.canton`. Read by the client
   * when it builds the adapter; opt-in, so a wallet without it keeps the
   * provider discovery found.
   *
   * For a wallet whose injected object throws bare errors: its announce channel
   * carries JSON-RPC error codes, so a failure after the wallet had the command
   * is reported as an unknown outcome rather than as a plain transport error,
   * and a submit it never answers ends at the channel's approval ceiling
   * instead of waiting forever. The channel is also scoped to the wallet's own
   * target, so another extension that later takes over the injected global
   * cannot receive its requests.
   */
  announceChannel?: boolean;
  /**
   * This wallet's pushed `failed` / `rejected` (`txChanged`) is not proof that
   * a command did not commit, so it is never reported as a terminal status.
   *
   * For a wallet that pushes `failed` from a catch-all on any error, including
   * one after the user signed (a gateway timeout on execute, which the ledger
   * may still have, or a closed signing window). Reported, that push would end
   * the command as a definite failure and invite a resubmit under a new command
   * id. With the flag the call's own answer decides: a refusal, a -32003 or a
   * committed receipt stays definite, and anything else is an unknown outcome
   * to confirm on the ledger. Pushed `pending`, `signed` and `executed` are
   * forwarded as usual. Opt-in; registry data, never a wallet id check.
   */
  pushedFailureNotFinal?: boolean;
  /**
   * Optional error-translation hook. Given first crack at a thrown error: return
   * an `Error` to surface it, or `undefined` to fall through to the SDK's
   * built-in standard EIP-1193/-1474 mapping. A generic mechanism — not
   * wallet-specific code.
   */
  mapError?: (err: unknown) => Error | undefined;
}

export interface GenericAnnounceAdapterArgs {
  /** The announced extension id (== announce `detail.id`). */
  announceId: string;
  /** Display name from the announce detail (falls back to a derived label). */
  name?: string;
  /** Icon (data: URI or URL) from the announce detail. */
  icon?: string;
  /** Target-scoped CIP-0103 provider built from the announce (the discovery result). */
  provider: CIP0103Provider;
  /**
   * Override the adapter's walletId. Defaults to `browser:ext:<announceId>` (the
   * UNKNOWN-wallet case). For a KNOWN registry announce wallet, pass its registry
   * walletId so the adapter registers under the id its picker entry resolves by.
   */
  walletId?: WalletId;
  /** Registry-driven configuration. Absent means the full CIP-0103 baseline. */
  config?: AnnounceAdapterConfig;
}

/** Status shape we read opportunistically (all fields optional; wallet-dependent). */
interface AnnounceStatus {
  isConnected?: boolean;
  connection?: { isConnected?: boolean };
  /** CIP-0103 `StatusEvent.provider` (openrpc-dapp-api.json 0.5.0). */
  provider?: { id?: string };
  /** The earlier splice-wallet-kernel name for `provider`, read as a fallback. */
  kernel?: { id?: string };
  /** `ledgerApi` is a URL string in CIP-0103; `{ baseUrl }` is an earlier shape, read as a fallback. */
  network?: { networkId?: string; ledgerApi?: string | { baseUrl?: string } };
  session?: { userId?: string };
}

/** Translate a CIP-0103 `txChanged` status to PartyLayer's adapter `txStatus` taxonomy. */
function mapTxStatus(
  status: unknown,
): 'pending' | 'submitted' | 'committed' | 'rejected' | 'failed' | undefined {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'signed':
      return 'submitted';
    case 'executed':
      return 'committed';
    // A rejection stays a rejection: the dApp tells "the user declined" apart
    // from "the ledger failed it". Both are terminal; neither invites a resubmit.
    case 'rejected':
      return 'rejected';
    case 'failed':
      return 'failed';
    default:
      return undefined;
  }
}

/**
 * Base64-encode a message's UTF-8 bytes. LIVE-VERIFIED against the real Console
 * extension (provider lpnf…): Console's `window.canton` signMessage wants
 * `{ message: <base64 string> }` (a base64 STRING, not a `{ hex }` object, not
 * raw text). `btoa(btoa-of-utf8-bytes)` reproduces the verified-success call
 * (`btoa('hello canton')` for ASCII) and is correct for all UTF-8.
 */
function toBase64Message(message: string): string {
  const bytes = new TextEncoder().encode(message);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * @internal End the pending extension requests of an announce adapter's own
 * channel, for an explicit client disconnect. Each one rejects marked
 * `delivered`, so a pending submit is reported as outcome unknown, never as
 * failed. A provider without `abortPending` (not an extension channel) is left
 * alone.
 */
export function abortAnnounceRequests(adapter: unknown, reason: string): void {
  if (!(adapter instanceof GenericAnnounceAdapter)) return;
  const raw = adapter['rawProvider'] as { abortPending?: unknown };
  if (typeof raw.abortPending === 'function') (raw.abortPending as (reason?: string) => void).call(raw, reason);
}

export class GenericAnnounceAdapter implements WalletAdapter {
  readonly walletId: WalletId;
  readonly name: string;
  /** Icon surfaced to the picker (announce detail). */
  readonly icon?: string;
  private readonly rawProvider: CIP0103Provider;
  private readonly metadataEnabled: boolean;
  private readonly staticMetadata?: Record<string, string>;
  private readonly mapError?: (err: unknown) => Error | undefined;
  private readonly signMessageBase64: boolean;
  /** See {@link AnnounceAdapterConfig.pushedFailureNotFinal}. */
  private readonly pushedFailureNotFinal: boolean;

  /**
   * Which execute verb this wallet turned out to support. Resolved on the first
   * submit and reused, so the wallet is asked at most once.
   */
  private readonly executeVerb: ExecuteVerbState = {};
  /** Commands this bridge is submitting; their pushed failures wait for the call's answer. */
  private readonly inflight = new InflightCommands();

  // Optional WalletAdapter surface: assigned in the ctor unless switched off, so
  // `getCapabilities()` and `'x' in adapter` feature detection stay honest.
  restore?: NonNullable<WalletAdapter['restore']>;
  on?: NonNullable<WalletAdapter['on']>;
  ledgerApi?: NonNullable<WalletAdapter['ledgerApi']>;
  // signMessage is optional too: assigned in the ctor only when the wallet
  // declares support, so a wallet that cannot sign is not advertised as able to.
  signMessage?: NonNullable<WalletAdapter['signMessage']>;

  constructor(args: GenericAnnounceAdapterArgs) {
    const configuration = { ...args, config: args.config && {
      ...args.config, staticMetadata: args.config.staticMetadata && { ...args.config.staticMetadata },
    } };
    nativeAdapterCopies.set(this, () => new GenericAnnounceAdapter(configuration));
    this.walletId = args.walletId ?? announcedWalletId(args.announceId);
    this.name =
      args.name && args.name.length > 0
        ? args.name
        : `Canton Wallet (${args.announceId.slice(0, 6)}…)`;
    this.icon = args.icon;
    this.rawProvider = args.provider;
    bridgeInflight.set(this, this.inflight);

    const config = args.config;
    this.metadataEnabled = config?.metadata === true;
    this.staticMetadata = config?.staticMetadata;
    this.mapError = config?.mapError;
    this.signMessageBase64 = config?.signMessageBase64 === true;
    this.pushedFailureNotFinal = config?.pushedFailureNotFinal === true;
    // The CIP-0103 baseline defaults ON and is omitted only on an explicit false.
    if (config?.events !== false) this.on = this.makeOn();
    if (config?.restore !== false) this.restore = this.makeRestore();
    if (config?.ledgerApi !== false) this.ledgerApi = this.makeLedgerApi();
    if (config?.signMessage !== false) this.signMessage = this.signMessageImpl.bind(this);
  }

  private get provider(): CIP0103Provider {
    return nativeOwnerBindings.get(this)?.getProvider(String(this.walletId)) ?? this.rawProvider;
  }

  /** @internal Register the discovered transport with the one official owner. */
  async prepareNativeConnection(network: NetworkId): Promise<void> {
    const owner = nativeOwnerBindings.get(this);
    if (!owner) return;
    await owner.prepare(String(this.walletId), {
      providerId: String(this.walletId), name: this.name, type: 'browser', icon: this.icon,
      provider: () => this.rawProvider, detect: async () => true,
    }, network);
  }

  /**
   * Capabilities derived from actual presence: connect and submitTransaction are
   * always present; signMessage, restore, ledgerApi, and events are each included
   * only when the matching method was assigned, so the set is never advertised
   * beyond what the adapter can do.
   */
  getCapabilities(): CapabilityKey[] {
    return getAnnounceCapabilities({ signMessage: !!this.signMessage, restore: !!this.restore,
      ledgerApi: !!this.ledgerApi, events: !!this.on });
  }

  /**
   * The adapter is only ever constructed for a wallet that just announced, so
   * its presence is established by the announce handshake itself.
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    return {
      installed: true,
      // Presence by CONSTRUCTION: this adapter only exists because an announce
      // arrived on the wallet's own target channel. There is no probe to be
      // wrong about, which is why this is the one path that cannot report a
      // wallet that is not there.
      availability: { kind: 'installed' },
      reason: 'Announced via canton:announceProvider',
    };
  }

  async connect(ctx: AdapterContext, options?: { signal?: AbortSignal }): Promise<AdapterConnectResult> {
    return this.guarded(async () => {
      // CIP-0103 connect handshake over the target-scoped channel.
      const owner = nativeOwnerBindings.get(this);
      let native: Awaited<ReturnType<NonNullable<typeof owner>['connect']>> | undefined;
      try {
        native = owner ? await owner.connect(String(this.walletId), options?.signal) : undefined;
        if (!owner) assertConnectionAccepted(await this.provider.request({ method: 'connect' }));
      } catch (error) {
        // The extension announced on this page but did not answer in time:
        // disabled or updated under an open page, or only slow (a service
        // worker starting cold, a busy machine). It is installed, so this is
        // a timeout the user can retry, never "not installed".
        if (unresponsiveExtension(error)) throw extensionNotResponding(String(this.walletId));
        throw error;
      }
      const account = native?.account ?? await this.provider.request<CIP0103Account>({
        method: 'getPrimaryAccount',
      });
      assertPrimaryParty(account);

      // Wallet-reported network (truthful), per A1b — fall back to dApp config.
      let status: AnnounceStatus | undefined;
      try {
      status = native ? native.status : await this.provider.request<AnnounceStatus>({ method: 'status' });
      } catch {
        // status is optional for some wallets — fall through to account/config.
      }
      const reportedNetwork = status?.network?.networkId;

      const partyId = toPartyId(account.partyId);
      // The wallet's own network: status, then the account, then getActiveNetwork
      // (a mandatory CIP-0103 method). An unrecognized report is kept as is, so the
      // client reports the mismatch instead of the session silently claiming the
      // dApp's network. Only a wallet that reports nothing gets ctx.network.
      const reading = native
        ? { network: native.network, reported: native.networkReported !== false }
        : await readWalletNetwork(this.provider, [reportedNetwork, account.networkId], ctx.network);
      const unreported = !reading.reported;
      if (unreported) warnUnreportedNetwork(ctx, String(this.walletId));
      const network = reading.network;
      const session: Partial<Session> = {
        walletId: this.walletId,
        partyId,
        network: network as NetworkId,
        // The wallet's payout-preapproval report, only when it gives one.
        ...preapprovalOf(account),
        // The network is assumed, not verified: say so on the session.
        ...(unreported ? { networkReported: false } : {}),
      };
      // Additive: richer metadata only when opted in AND the provider returned it.
      // Static config fills gaps; runtime RPC wins on a key collision (static
      // FIRST, RPC LAST). No staticMetadata ⇒ identical to the kernelId step.
      if (this.metadataEnabled) {
        session.metadata = { ...(this.staticMetadata ?? {}), ...buildMetadata(status, account) };
      }
      return { partyId, session, capabilities: this.getCapabilities() };
    });
  }

  async disconnect(ctx?: AdapterContext): Promise<void> {
    const owner = nativeOwnerBindings.get(this);
    if (owner) { await disconnectThroughOwner(owner, String(this.walletId), ctx); return; }
    try {
      await this.provider.request({ method: 'disconnect' });
    } catch {
      // best-effort; a wallet that doesn't support disconnect is not fatal.
    }
  }

  // Real signMessage implementation. Exposed as `this.signMessage` from the ctor
  // only when the wallet declares support, so getCapabilities and feature
  // detection stay honest for a wallet that cannot sign.
  private async signMessageImpl(
    _ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    return this.guarded(async () => {
      // Param shape: spec-default is the bare string `{ message }` (Send). When
      // `signMessageBase64` is configured (Console), send `{ message: <base64> }`
      // and NOTHING else. LIVE-VERIFIED against Console (provider lpnf…): a base64
      // string SUCCEEDED; raw text, a `{ hex }` object, and any `metaData` field
      // all crashed inside Console — so we send only the base64 string.
      const rpcParams = this.signMessageBase64
        ? { message: toBase64Message(params.message) }
        : { message: params.message };

      const res = await this.provider.request<unknown>({ method: 'signMessage', params: rpcParams });

      return normalizeSignedMessage(res, session, params);
    });
  }

  async submitTransaction(
    ctx: AdapterContext,
    _session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    return this.guarded(() => this.inflight.run(submittedCommandId(params), () =>
      submitViaPrepareExecute(this.provider, params, {
        walletId: String(this.walletId),
        state: this.executeVerb,
        logger: ctx.logger,
      }),
    ));
  }

  // ── Optional-method factories (assigned only when configured) ──────────────

  /** events: bridge the provider's CIP-0103 `txChanged` push event → `txStatus`. */
  private makeOn(): WalletAdapter['on'] {
    return (event: AdapterEventName, handler: (payload: unknown) => void): (() => void) => {
      // Only txChanged maps to an existing AdapterEventName; others are no-ops.
      if (event !== 'txStatus') return () => {};
      const listener: CIP0103EventListener = (...args: unknown[]) => {
        const tx = args[0] as CIP0103TxChangedEvent | undefined;
        // A status without a command id cannot be tied to any submission: it
        // is dropped, as the discovery bridge does.
        if (!tx || typeof tx.commandId !== 'string' || !tx.commandId) return;
        const status = mapTxStatus(tx.status);
        if (!status) return;
        // A wallet whose pushed failure is not proof (see
        // pushedFailureNotFinal): the call's own answer decides the command.
        if (this.pushedFailureNotFinal && (status === 'failed' || status === 'rejected')) return;
        const deliver = () => handler({ status, commandId: tx.commandId, raw: tx });
        // A failure pushed for a command this bridge is still submitting waits
        // for the call's own answer (see InflightCommands).
        if (this.inflight.holds(tx.commandId, status)) this.inflight.hold(tx.commandId, status as string, deliver);
        else deliver();
      };
      // Resolve the provider once and remove the listener from that same object.
      // Resolving it again at unsubscribe time finds another wallet's projection
      // (or none) after a switch, and the listener leaked on this wallet.
      let provider: CIP0103Provider;
      try {
        provider = this.provider;
        provider.on('txChanged', listener);
      } catch {
        return () => {
          /* provider unavailable — nothing to unsubscribe */
        };
      }
      return () => provider.removeListener('txChanged', listener);
    };
  }

  /** restore: silent status()/getPrimaryAccount() probe + expiry + party-match. */
  private makeRestore(): WalletAdapter['restore'] {
    return (_ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> =>
      this.guarded(async () => {
        const owner = nativeOwnerBindings.get(this);
        if (owner) {
          await this.prepareNativeConnection(_ctx.network);
          const restored = await owner.restore({ id: String(this.walletId), partyId: persisted.partyId, network: persisted.network });
          return restored?.id === String(this.walletId) ? { ...persisted, capabilitiesSnapshot: this.getCapabilities() } as Session : null;
        }
        if (persisted.expiresAt && Date.now() >= persisted.expiresAt) return null;
        let status: AnnounceStatus | undefined;
        try {
          status = await this.provider.request<AnnounceStatus>({ method: 'status' });
        } catch {
          // status is a best-effort probe; rely on the account match below.
        }
        // Only reject on an EXPLICIT disconnected signal (lenient for wallets
        // whose status shape omits it).
        const connected = status?.isConnected ?? status?.connection?.isConnected;
        if (connected === false) return null;

        const account = await this.provider.request<CIP0103Account>({
          method: 'getPrimaryAccount',
        });
        if (account.partyId !== persisted.partyId) return null;

        const reading = await readWalletNetwork(
          this.provider, [status?.network?.networkId, account.networkId], persisted.network,
        );
        if (reading.reported && detectNetworkMismatch(persisted.network, reading.network)) return null;

        return {
          ...persisted,
          walletId: this.walletId,
          // persisted (lowest) → static config → runtime RPC (wins).
          metadata: {
            ...(persisted.metadata ?? {}),
            ...(this.staticMetadata ?? {}),
            ...buildMetadata(status, account),
          },
        };
      });
  }

  /** ledgerApi: proxy the standard CIP-0103 ledgerApi call; shape to {response:string}. */
  private makeLedgerApi(): WalletAdapter['ledgerApi'] {
    return (_ctx: AdapterContext, _session: Session, params: LedgerApiParams): Promise<LedgerApiResult> =>
      this.guarded(async () => {
        const result = await this.provider.request<{ response?: string }>({
          method: 'ledgerApi',
          params: canonicalLedgerApiParams(params, true),
        });
        if (result && typeof result.response === 'string') return { response: result.response };
        return { response: JSON.stringify(result ?? null) };
      });
  }

  /**
   * Run an operation, giving the optional `mapError` hook first crack at any
   * thrown error. With NO hook configured this is a direct pass-through (no
   * try/catch) — byte-identical to the baseline, and the SDK's built-in standard
   * error mapping still applies downstream.
   */
  private async guarded<T>(op: () => Promise<T>): Promise<T> {
    if (!this.mapError) return op();
    try {
      return await op();
    } catch (err) {
      // An unknown submission outcome is never remapped: a wallet-specific
      // mapper could otherwise turn "may have committed" into a failure.
      if (err instanceof SubmissionOutcomeUnknownError) throw err;
      const mapped = this.mapError(err);
      throw mapped ?? err;
    }
  }
}

/** An announced extension that did not answer the liveness read: TIMEOUT, retryable. */
function extensionNotResponding(walletId: string): TimeoutError {
  const error = new TimeoutError('connect');
  error.message = 'The wallet extension did not respond. Open the extension and try again.';
  (error as { details?: Record<string, unknown> }).details = { ...error.details, walletId, reason: 'extension_not_responding' };
  return error;
}

/** The extension channel's "no answer to the liveness read" refusal (see extension-channel). */
function unresponsiveExtension(error: unknown): boolean {
  for (let current = error, depth = 0; current && typeof current === 'object' && depth < 4; depth++) {
    const value = current as { data?: { reason?: unknown }; cause?: unknown };
    if (value.data?.reason === 'unresponsive') return true;
    current = value.cause;
  }
  return false;
}

/** Build the string-only session metadata from a status/account (omit missing). */
function buildMetadata(
  status: AnnounceStatus | undefined,
  account: CIP0103Account,
): Record<string, string> {
  const meta: Record<string, string> = {};
  const put = (k: string, v: unknown): void => {
    if (typeof v === 'string' && v.length > 0) meta[k] = v;
  };
  put('kernelId', status?.provider?.id ?? status?.kernel?.id);
  put('publicKey', account.publicKey);
  put('namespace', account.namespace);
  put('networkId', account.networkId);
  put('signingProviderId', account.signingProviderId);
  put('hint', account.hint);
  const ledgerApi = status?.network?.ledgerApi;
  put('ledgerApiBaseUrl', typeof ledgerApi === 'string' ? ledgerApi : ledgerApi?.baseUrl);
  put('userId', status?.session?.userId);
  return meta;
}
