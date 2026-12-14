/**
 * Generic bridge from an official `@canton-network/core-wallet-discovery`
 * `ProviderAdapter` (matched structurally as `OfficialProviderAdapter`) to our
 * `WalletAdapter` contract.
 *
 * This is the GENERIC host for popup/remote Canton wallets that neither inject
 * `window.canton` nor announce via `canton:announceProvider` (e.g. Walley): the
 * app supplies the wallet's OWN official adapter instance in `config.adapters`,
 * and the SDK auto-wraps it here. There is NO wallet-specific package in our
 * codebase — any standards-compliant wallet shipping the official ProviderAdapter
 * shape inherits this path. We deliberately do NOT import `@canton-network/*`
 * (mirroring `@partylayer/provider`'s extension-channel); the standard's SHAPE
 * is the contract.
 *
 * Sibling to `GenericAnnounceAdapter`: both delegate every call to a
 * `CIP0103Provider`. The difference is the source — here the provider comes from
 * the official adapter's `provider()` (obtained LAZILY so SDK init stays
 * SSR-safe; the wallet's `provider()` may touch `window`).
 *
 * Host/network are baked into the app-supplied official adapter at construction
 * (e.g. `new WalleyAdapter({ host: 'https://dev.walley.cc' })`), so the bridge
 * never sees or sets them.
 *
 * Session restore forwards to the official adapter's own `restore` (see {@link
 * GenericDiscoveryAdapter.restore}): on reload the wallet reinstates its session, typically
 * from its own storage, and the bridge adopts the returned live provider, so the first
 * request after reload works. A silent primary-account probe validates the persisted party;
 * an expired or unavailable provider requires reconnection.
 *
 * Events: the official provider exposes `on`/`emit`/`removeListener`. Its
 * CIP-0103 `txChanged` events become `txStatus` (see {@link GenericDiscoveryAdapter.on}),
 * but many popup/remote wallets never emit, so `getCapabilities()` returns
 * `'events'` only when the registry entry declares `events: true`.
 *
 * Typed transfer: CIP-0103 has no intent verb. An official adapter (or hosted
 * profile) that implements the optional `requestTransfer` hook is offered as
 * `client.requestTransfer` with the `transfer` capability; one without it is not.
 */
import type {
  AdapterConnectResult,
  AdapterContext,
  AdapterEventName,
  AdapterDetectResult,
  CapabilityKey,
  CIP0103Account,
  CIP0103Provider,
  LedgerApiParams,
  LedgerApiResult,
  NetworkHosts,
  NetworkId,
  OfficialAdapterFactory,
  OfficialProviderAdapter,
  PersistedSession,
  Session,
  SignMessageParams,
  SignedMessage,
  SubmitTransactionParams,
  TransferIntent,
  TransferResult,
  TxReceipt,
  WalletAdapter,
  WalletId,
} from '@partylayer/core';
import { toPartyId, toWalletId, detectNetworkMismatch, mapSubmitError, toTransferIntent } from '@partylayer/core';
import { canonicalLedgerApiParams } from './ledger-response';
import { submitViaPrepareExecute, type ExecuteVerbState } from './prepare-execute';
import { normalizeSignedMessage } from './sign-message';
import { assertConnectionAccepted, assertPrimaryParty, preapprovalOf } from './connection-result';
import { disconnectThroughOwner, nativeAdapterCopies, nativeOwnerBindings } from './native-owner-bindings';
import { readWalletNetwork, warnUnreportedNetwork } from './wallet-network';
import { hasOwnWindowRules, windowRulesOf, withWindowRules } from './hosted-window';
import { InflightCommands, bridgeInflight, submittedCommandId } from './inflight-tx';

/** Upper bound on a hosted wallet's silent session check during preparation. */
const PREPARE_SESSION_TIMEOUT_MS = 3_000;

export interface GenericDiscoveryAdapterArgs {
  /**
   * Pre-constructed official adapter (explicit-host form, e.g.
   * `new WalleyAdapter({ host })`). Its baked host is used as-is; `factory` /
   * `networkHosts` are ignored. Mutually exclusive with `factory`.
   */
  official?: OfficialProviderAdapter;
  /** Declared registry capabilities; only methods implemented by this bridge are exposed. */
  capabilities?: Partial<Record<CapabilityKey, boolean>>;
  /**
   * Factory form: `create(host)` constructs the official adapter with a host
   * resolved from `networkHosts[activeNetwork]` at connect time. Needed because
   * official adapters seal `host` at construction (no re-hosting a pre-built
   * instance). Mutually exclusive with `official`.
   */
  factory?: OfficialAdapterFactory;
  /**
   * Network→host map for the factory form (the registry entry's
   * `adapter.networkHosts`). Injected by the SDK once the registry is loaded
   * (see {@link GenericDiscoveryAdapter.setNetworkHosts}); resolved
   * SYNCHRONOUSLY at connect so the popup-safe gesture path holds.
   */
  networkHosts?: NetworkHosts;
  /**
   * Hosts the SDK's own profile ships for the factory form, used only while
   * the registry entry names no `networkHosts` at all (an entry published
   * before the wallet moved to this path). Any registry host map wins whole.
   */
  defaultNetworkHosts?: NetworkHosts;
  /**
   * SDK walletId for this wallet. Defaults to `toWalletId(providerId)` so it
   * aligns with the registry entry whose `id` equals the provider id (the
   * convention for `transport: 'discovery-adapter'` entries). Pass explicitly
   * to bind to a different registry id.
   */
  walletId?: WalletId;
  /** Display name override (falls back to the official adapter's / factory's name). */
  name?: string;
  /** Icon override (falls back to the official adapter's / factory's icon). */
  icon?: string;
}

/** A CIP-0103 `txChanged` status in PartyLayer's adapter `txStatus` vocabulary. */
function txStatusOf(status: unknown): 'pending' | 'submitted' | 'committed' | 'failed' | 'rejected' | undefined {
  switch (status) {
    case 'pending': return 'pending';
    case 'signed': return 'submitted';
    case 'executed': return 'committed';
    case 'failed': return 'failed';
    case 'rejected': return 'rejected';
    default: return undefined;
  }
}

/**
 * The generic bridge's implemented methods, constrained by registry
 * declarations. `restore` and `transfer` are listed only when the bridge can
 * actually perform them for this wallet (see `implemented`); `events` only
 * when the registry declares that the wallet emits `txChanged`.
 */
export function getDiscoveryCapabilities(
  declared?: Partial<Record<CapabilityKey, boolean>>,
  implemented?: { restore?: boolean; transfer?: boolean },
): CapabilityKey[] {
  const capabilities: CapabilityKey[] = ['connect', 'disconnect'];
  if (implemented?.restore && declared?.restore !== false) capabilities.push('restore');
  if (declared?.signMessage !== false) capabilities.push('signMessage');
  if (declared?.submitTransaction !== false) capabilities.push('submitTransaction');
  if (declared?.ledgerApi) capabilities.push('ledgerApi');
  if (declared?.events === true) capabilities.push('events');
  if (implemented?.transfer && declared?.transfer !== false) capabilities.push('transfer');
  return capabilities;
}

export class GenericDiscoveryAdapter implements WalletAdapter {
  readonly walletId: WalletId;
  readonly name: string;
  readonly icon?: string;
  /**
   * A fingerprint of the configuration that decides which wallet this adapter
   * reaches, when its wallet id alone does not (a remote wallet's URL and
   * networks). Two adapters with the same wallet id and a different
   * `configKey` reach different wallets, so a framework that keeps one client
   * per adapter list should build a new client when it changes.
   */
  readonly configKey?: string;
  /**
   * Resolved official adapter. Set at construction for the instance form; for
   * the factory form it stays null until {@link resolveOfficial} constructs it
   * with the network-resolved host.
   */
  private official: OfficialProviderAdapter | null;
  /** Factory form (null for the instance form). */
  private readonly factory: OfficialAdapterFactory | null;
  /** Network→host map for the factory form; injected by the SDK post-registry. */
  private networkHosts: NetworkHosts = {};
  private readonly defaultNetworkHosts?: NetworkHosts;
  /** Lazily resolved from `official.provider()` — NOT at construction (SSR-safe). */
  private providerInstance: CIP0103Provider | null = null;

  /**
   * Which execute verb this wallet turned out to support. Resolved on the first
   * submit and reused, so the wallet is asked at most once.
   */
  private readonly executeVerb: ExecuteVerbState = {};
  /** Commands this bridge is submitting; their pushed failures wait for the call's answer. */
  private readonly inflight = new InflightCommands();
  /** Registry-declared capabilities; the implemented set is derived per call. */
  private readonly declared?: Partial<Record<CapabilityKey, boolean>>;
  readonly ledgerApi?: NonNullable<WalletAdapter['ledgerApi']>;

  constructor(args: GenericDiscoveryAdapterArgs) {
    const configuration = { ...args, capabilities: args.capabilities && { ...args.capabilities } };
    nativeAdapterCopies.set(this, () => new GenericDiscoveryAdapter({
      ...configuration, networkHosts: { ...this.networkHosts },
    }));
    this.declared = args.capabilities && { ...args.capabilities };
    bridgeInflight.set(this, this.inflight);
    if (args.capabilities?.ledgerApi) {
      this.ledgerApi = async (_ctx, _session, params: LedgerApiParams): Promise<LedgerApiResult> => {
        const result = await this.provider.request<{ response?: string }>({
          // Only the factory form moves a resource query into `query`: an
          // application's own official adapter may predate `query` and drop it.
          method: 'ledgerApi', params: canonicalLedgerApiParams(params, this.factory !== null),
        });
        return { response: typeof result?.response === 'string' ? result.response : JSON.stringify(result ?? null) };
      };
    }
    if (args.official) {
      this.official = args.official;
      this.factory = null;
      this.networkHosts = {};
      this.walletId = args.walletId ?? toWalletId(args.official.providerId);
      this.name =
        args.name && args.name.length > 0 ? args.name : args.official.name;
      this.icon = args.icon ?? args.official.icon;
    } else if (args.factory) {
      this.official = null;
      this.factory = args.factory;
      this.defaultNetworkHosts = args.defaultNetworkHosts;
      this.setNetworkHosts(args.networkHosts);
      this.walletId = args.walletId ?? toWalletId(args.factory.providerId);
      this.name =
        args.name && args.name.length > 0
          ? args.name
          : args.factory.name ?? args.factory.providerId;
      this.icon = args.icon ?? args.factory.icon;
    } else {
      throw new Error(
        'GenericDiscoveryAdapter requires either `official` (instance) or `factory`.',
      );
    }
  }

  /** Whether this bridge resolves its host from `networkHosts` (factory form). */
  usesFactory(): boolean {
    return this.factory !== null;
  }

  /**
   * The registry host this factory-form wallet opens for `network`, if any.
   * A network named in another accepted form (`devnet`, `canton:da-devnet`)
   * finds the same host.
   */
  private hostFor(network: string): string | undefined {
    if (!this.factory) return undefined;
    const exact = this.networkHosts[network as keyof NetworkHosts];
    if (exact) return exact;
    for (const [served, host] of Object.entries(this.networkHosts)) {
      if (host && !detectNetworkMismatch(served, network)) return host;
    }
    return undefined;
  }

  /**
   * Factory form only: whether the registry names a host for `network`, so a
   * connect there can open the wallet. Absent for the instance form, whose
   * host is the application's choice.
   */
  get supportsNetwork(): ((network: NetworkId) => boolean) | undefined {
    return this.factory ? (network: NetworkId) => this.hostFor(network) !== undefined : undefined;
  }

  /**
   * Inject the registry's network→host map (factory form only). SYNCHRONOUS —
   * the SDK calls this during the async warm phase once the registry entry is
   * loaded, BEFORE the (possibly gesture-synchronous) connect.
   */
  setNetworkHosts(networkHosts: NetworkHosts | undefined): void {
    if (this.factory) {
      this.networkHosts = networkHosts && Object.keys(networkHosts).length ? networkHosts : { ...this.defaultNetworkHosts };
    }
  }

  /**
   * Resolve + construct the official adapter for `network` — SYNCHRONOUS, so the
   * popup-safe gesture path reaches `window.open` with NO awaits. Idempotent.
   * The SDK pre-calls it during warm-up; `connect()` also calls it as its first
   * statement so a cold (un-warmed) connect is still gesture-safe.
   *
   * Failure is CLEAR, never a silent wrong-network host: a factory wallet with
   * no host for `network` in `networkHosts` throws, naming the network.
   */
  resolveOfficial(network: NetworkId): void {
    if (this.official) return; // instance form, or already resolved
    if (!this.factory) return; // unreachable (constructor rejects neither)
    const host = this.hostFor(network);
    if (!host) {
      throw new Error(
        `Wallet "${String(this.walletId)}" has no host for network "${network}". ` +
          `Add it to the registry entry's adapter.networkHosts, or supply a ` +
          `pre-constructed official adapter with an explicit host.`,
      );
    }
    const created = this.factory.create(host);
    // A wallet with no hosted profile still gets the window rules every hosted
    // wallet has: a blocked window is POPUP_BLOCKED, and a login window closed
    // before approval ends the attempt. Approval counts only from the wallet's
    // own registry host. Profiles apply their own rules and are left alone.
    let origin: string | undefined;
    try { origin = new URL(host).origin; } catch { origin = undefined; }
    this.official = origin && origin !== 'null' && !hasOwnWindowRules(this.factory)
      ? withWindowRules(created, {
        walletId: String(this.walletId), origin, closedWindow: windowRulesOf(this.factory).closedWindow,
      })
      : created;
  }

  /** @internal Prepare the official owner before a popup-opening click. */
  async prepareNativeConnection(network: NetworkId): Promise<void> {
    const owner = nativeOwnerBindings.get(this);
    if (!owner) return;
    this.resolveOfficial(network);
    await owner.prepare(String(this.walletId), this.official!, network);
    // Hosted wallets may check a stored session silently here, before the click,
    // so a token the wallet no longer accepts never costs the user a click.
    const prepareSession = (this.official as { prepareSession?: () => Promise<void> }).prepareSession;
    if (typeof prepareSession === 'function') {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        prepareSession.call(this.official).catch(() => {}),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, PREPARE_SESSION_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
    }
  }

  /** Lazily obtain (and cache) the official provider — deferred off the init/SSR path.
   *  `official.provider()` is typed `OfficialProvider` (loose `request` so real
   *  official adapters are assignable); it is call-compatible with CIP0103Provider
   *  (the bridge only ever calls `request({ method, params })`). */
  private get provider(): CIP0103Provider {
    const owner = nativeOwnerBindings.get(this);
    if (owner) return owner.getProvider(String(this.walletId));
    if (this.providerInstance === null) {
      if (!this.official) {
        throw new Error(
          `Wallet "${String(this.walletId)}" provider requested before host ` +
            `resolution — call resolveOfficial(network) first.`,
        );
      }
      this.providerInstance = this.official.provider() as unknown as CIP0103Provider;
    }
    return this.providerInstance;
  }

  /**
   * Implemented, registry-declared capabilities. `restore` is implemented for
   * the factory form and for an official adapter with its own `restore`;
   * `events` is claimed only when declared; `transfer` only when the official
   * adapter implements the `requestTransfer` hook (known once it is resolved).
   */
  getCapabilities(): CapabilityKey[] {
    return getDiscoveryCapabilities(this.declared, {
      restore: this.factory !== null || typeof this.official?.restore === 'function',
      transfer: this.transferHook() !== undefined,
    });
  }

  /** The official adapter's typed-transfer hook, when it has one. */
  private transferHook(): OfficialProviderAdapter['requestTransfer'] {
    const hook = this.official?.requestTransfer;
    return typeof hook === 'function' && this.declared?.transfer !== false ? hook : undefined;
  }

  /**
   * `client.requestTransfer`, present only when the official adapter
   * implements the `requestTransfer` hook. The client narrows the intent and
   * applies the outcome contract: committed only with a real Canton update
   * id, unknown after the wallet had the request, one terminal `tx:status`.
   */
  get requestTransfer(): WalletAdapter['requestTransfer'] {
    if (!this.transferHook()) return undefined;
    return (_ctx: AdapterContext, session: Session, intent: TransferIntent) => this.transfer(session, intent);
  }

  private async transfer(session: Session, intent: TransferIntent): Promise<TransferResult> {
    const hook = this.transferHook();
    const official = this.official;
    if (!hook || !official) throw new Error(`Wallet "${String(this.walletId)}" cannot request a transfer`);
    // Only the allowlisted fields reach the wallet, whoever called this.
    const safeIntent = toTransferIntent(intent);
    const walletId = String(this.walletId);
    // The command id is known only from the answer, so no pushed status is
    // held for it; the client decides which pushed failure may end a command.
    let answer: unknown;
    try {
      answer = await hook.call(official, safeIntent, { partyId: String(session.partyId), network: String(session.network) });
    } catch (err) {
      // -32003 is a definite failure; an ambiguous answer after the wallet had
      // the request is an unknown outcome. Never retried.
      // The wallet's error may name the command it built (`data.commandId`):
      // keep it, so the failure or unknown outcome stays tied to that command.
      throw mapSubmitError(err, { commandId: errorCommandId(err) }, walletId);
    }
    const result = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>;
    const offset = result.completionOffset;
    return {
      // The wallet's report as given; the client accepts only a Canton update id.
      ...(typeof result.updateId === 'string' ? { updateId: result.updateId } : {}),
      ...(typeof result.commandId === 'string' && result.commandId ? { commandId: result.commandId } : {}),
      ...(typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 ? { completionOffset: offset } : {}),
      partyId: session.partyId,
    } as TransferResult;
  }

  /**
   * THE SINGLE PLACE THE discovery-adapter RULE IS APPLIED.
   *
   * **A `discovery-adapter` transport implies there is no local install.** Every
   * wallet on that transport is a hosted popup or remote gateway reached with
   * `window.open` — Walley, Cauri and OneSwap today. There is no extension, no
   * injected global, nothing on the machine to probe. The honest answer is
   * `no-local-install`, and it follows from the registry entry alone.
   *
   * SO THE VENDOR'S `detect()` IS NOT CALLED, and reinstating that call would be
   * a regression however much it looks like rigour. Read from their shipped
   * source, all three are constants:
   *
   *     walley:   typeof window < "u" && typeof window.open == "function"
   *     cauri:    Promise.resolve(true)
   *     oneswap:  typeof window !== 'undefined'
   *
   * Each returns true in any browser. Awaiting them bought a value carrying no
   * information, at the cost of an async hop on the picker's render path and a
   * dependency on three third parties independently choosing to answer
   * honestly. The registry already knows, it is signed, and it cannot drift.
   *
   * `installed: false` is deliberate and is NOT "not available": there is no
   * local install, so the only truthful value for a field that asks about one
   * is false. A picker must read `availability`, which says why.
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    return {
      installed: false,
      availability: { kind: 'no-local-install' },
      reason: 'Hosted popup wallet — opens in a window; nothing is installed locally',
    };
  }

  async connect(ctx: AdapterContext, options?: { signal?: AbortSignal }): Promise<AdapterConnectResult> {
    // Resolve the official adapter for the active network FIRST and
    // SYNCHRONOUSLY (no await precedes it) — for the factory form this builds
    // the official with the network-resolved host; for the instance form it is a
    // no-op. Keeps the popup-safe invariant: the next line's window.open is the
    // first awaited op, so it survives the user gesture. Idempotent with warm-up.
    this.resolveOfficial(ctx.network);
    // CIP-0103 connect handshake over the official provider. For popup wallets
    // this opens the wallet's popup; it must be reached SYNCHRONOUSLY from the
    // user gesture (see the SDK's popup-safe connect fast-path).
    const owner = nativeOwnerBindings.get(this);
    const native = owner ? await owner.connect(String(this.walletId), options?.signal) : undefined;
    if (!owner) assertConnectionAccepted(await this.provider.request({ method: 'connect' }));
    const account = native?.account ?? await this.provider.request<CIP0103Account>({
      method: 'getPrimaryAccount',
    });
    assertPrimaryParty(account);

    // Wallet-reported network (truthful) → fall back to account, then dApp config.
    let reportedNetwork: string | undefined;
    try {
      const status = native ? native.status : await this.provider.request<{ network?: { networkId?: string } }>({
        method: 'status',
      });
      reportedNetwork = status?.network?.networkId;
    } catch {
      // status is optional for some wallets — fall through.
    }

    // The wallet's own network: status, then the account, then getActiveNetwork
    // (a mandatory CIP-0103 method). A recognized report wins. An unrecognized one
    // (e.g. `canton:splice-mainnet`) is kept as is, so the client reports the
    // mismatch instead of the session silently claiming the dApp's network. Only
    // a wallet that reports nothing usable (Walley's `canton:unknown`) records
    // ctx.network, with a warning.
    const partyId = toPartyId(account.partyId);
    const reading = native
      ? { network: native.network, reported: native.networkReported !== false }
      : await readWalletNetwork(this.provider, [reportedNetwork, account.networkId], ctx.network);
    // A factory-form wallet was opened on the registry host for ctx.network, so the
    // host already fixes the network; only a wallet with nothing tying it to a
    // network is unverified. Walley reports `canton:unknown` on every host
    // (dev.walley.cc, staging.walley.cc, walley.cc), so this is its normal path.
    const unreported = !reading.reported && !this.hostFor(ctx.network);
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
    return { partyId, session, capabilities: this.getCapabilities() };
  }

  /** Restore silently and validate the live party before exposing a connected session. */
  async restore(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    if (persisted.expiresAt && Date.now() >= persisted.expiresAt) return null;
    const owner = nativeOwnerBindings.get(this);
    if (owner) {
      // Not caught: a wallet host not known yet (the registry was unreachable),
      // a discovery client that did not load, or a wallet that did not answer
      // leaves the saved session in place to be checked again. Only the
      // wallet's own "no session" (null) ends it.
      this.resolveOfficial(ctx.network);
      await this.prepareNativeConnection(ctx.network);
      const restored = await owner.restore({
        id: String(this.walletId), partyId: persisted.partyId, network: persisted.network,
      });
      return restored?.id === String(this.walletId)
        ? { ...persisted, walletId: this.walletId, capabilitiesSnapshot: this.getCapabilities() } as Session : null;
    }
    try {
      this.resolveOfficial(ctx.network);
      if (this.official?.restore) {
        const restored = await this.official.restore();
        if (!restored) return null;
        this.providerInstance = restored as unknown as CIP0103Provider;
      }
      // Some providers persist authentication themselves without an adapter restore().
      // A silent account probe distinguishes that case from an expired session.
      const account = await this.provider.request<CIP0103Account>({ method: 'getPrimaryAccount' });
      if (account.partyId !== persisted.partyId) return null;
      let status: { connection?: { isConnected?: boolean }; network?: { networkId?: string } } | undefined;
      try { status = await this.provider.request({ method: 'status' }); } catch { /* Use the account network if status is unavailable. */ }
      if (status?.connection?.isConnected === false) return null;
      const reading = await readWalletNetwork(
        this.provider, [status?.network?.networkId, account.networkId], persisted.network,
      );
      if (reading.reported && detectNetworkMismatch(persisted.network, reading.network)) return null;
      return { ...persisted, walletId: this.walletId, capabilitiesSnapshot: this.getCapabilities() } as Session;
    } catch {
      return null;
    }
  }

  /**
   * Forward the wallet's CIP-0103 `txChanged` events as `txStatus`, like the
   * announce bridge. `txChanged` is session-wide, so only an event that names a
   * command is forwarded: one without a command id cannot be attributed to any
   * submission and would let another command's outcome look like this one's.
   * The client then reports each command at most once per terminal status.
   * A `failed` / `rejected` pushed for a command this bridge is still
   * submitting is held until that call answers: a call with a verdict of its
   * own (a refusal, a definite failure, a committed receipt) reports the
   * command itself, and the held status is delivered only when the call ends
   * without one. Hosted providers that assign their own command id report the
   * application's id once it is proven to be the same command.
   */
  on(event: AdapterEventName, handler: (payload: unknown) => void): () => void {
    if (event !== 'txStatus') return () => {};
    let provider: CIP0103Provider;
    try {
      provider = this.provider;
    } catch {
      return () => {};
    }
    const listener = (...args: unknown[]) => {
      const tx = args[0];
      if (!tx || typeof tx !== 'object' || Array.isArray(tx)) return;
      const { status, commandId } = tx as { status?: unknown; commandId?: unknown };
      const mapped = txStatusOf(status);
      if (!mapped || typeof commandId !== 'string' || !commandId) return;
      const deliver = () => handler({ status: mapped, commandId, raw: tx });
      // A failure pushed for a command this bridge is still submitting waits
      // for the call's own answer (see InflightCommands).
      if (this.inflight.holds(commandId, mapped)) this.inflight.hold(commandId, mapped, deliver);
      else deliver();
    };
    try {
      provider.on('txChanged', listener);
    } catch {
      return () => {};
    }
    return () => {
      try { provider.removeListener('txChanged', listener); } catch { /* The provider is gone. */ }
    };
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

  async signMessage(
    _ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    const response = await this.provider.request<unknown>({
      method: 'signMessage',
      params: { message: params.message },
    });
    return normalizeSignedMessage(response, session, params);
  }

  async submitTransaction(
    ctx: AdapterContext,
    _session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    return this.inflight.run(submittedCommandId(params), () => submitViaPrepareExecute(this.provider, params, {
      walletId: String(this.walletId),
      state: this.executeVerb,
      logger: ctx.logger,
    }));
  }
}

/** The command id a wallet error names (`data.commandId`, or `error.data.commandId`). */
function errorCommandId(err: unknown): string | undefined {
  const source = err && typeof err === 'object' ? err as { data?: unknown; error?: { data?: unknown } } : undefined;
  for (const data of [source?.data, source?.error?.data]) {
    const value = data && typeof data === 'object' ? (data as { commandId?: unknown }).commandId : undefined;
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
}
