/**
 * PartyLayer Client - Public API Implementation
 *
 * This is the main public API for PartyLayer SDK.
 * All dApps should use this API exclusively.
 *
 * References:
 * - Wallet Integration Guide: https://docs.digitalasset.com/integrate/devnet/index.html
 * - Signing transactions from dApps: https://docs.digitalasset.com/integrate/devnet/signing-transactions-from-dapps/index.html
 * - OpenRPC dApp API spec: https://github.com/hyperledger-labs/splice-wallet-kernel/blob/main/api-specs/openrpc-dapp-api.json
 */

import type {
  AdapterConnectResult,
  WalletId,
  SessionId,
  CapabilityKey,
  WalletInfo,
  Session,
  SignedMessage,
  SignedTransaction,
  TxReceipt,
  WalletAdapter,
  OfficialAdapterFactory,
  AdapterContext,
  NetworkId,
  NetworkHosts,
} from '@partylayer/core';
import {
  toWalletId,
  WalletNotFoundError,
  WalletNotInstalledError,
  AdapterNotRegisteredError,
  CapabilityNotSupportedError,
  NetworkMismatchError,
  OriginNotAllowedError,
  UserRejectedError,
  SessionExpiredError,
  TransportError,
  SubmissionOutcomeUnknownError,
  PartyLayerError,
  jsonRpcError,
  RateLimitedError,
  rateLimitSignal,
  RegistryVerificationFailedError,
  RegistrySignatureMissingError,
  detectNetworkMismatch,
  toCAIP2Network,
  mapUnknownErrorToPartyLayerError,
  capabilityGuard,
  installGuard,
  isOfficialProviderAdapter,
  isOfficialAdapterFactory,
  isCantonUpdateId,
  normalizeWalletReceipt,
  transactionRejected,
} from '@partylayer/core';
import { RegistryClient } from '@partylayer/registry-client';
import type { RegistryStatus, RegistryWalletEntry, WalletRegistryV1 } from '@partylayer/registry-client';
import {
  createProviderBridge,
  createExtensionChannelProvider,
  discoverProviders,
  subscribeAnnouncedProviders,
  type DiscoveredProvider,
} from '@partylayer/provider';
import { findMatchingWalletInfo } from '@partylayer/core';
import { GenericAnnounceAdapter, abortAnnounceRequests, announceConfigFromRegistry, getAnnounceCapabilities } from './announce-adapter';
import { normalizeSignedMessage } from './sign-message';
import { GenericDiscoveryAdapter } from './discovery-adapter';
import type { NativeConnectionOwner, NativeIdentity } from './native-owner';
import { nativeAdapterCopies, nativeOwnerBindings, restoreFailureEndsSession } from './native-owner-bindings';
import { createSessionProvider, type NativeSubmissionReport } from './session-provider';
import { readWalletNetwork } from './wallet-network';
import { DispatchedCommands, UnboundCalls, unknownAfterDispatch, type CommandDispatch } from './dispatched-commands';
import { HeldStatuses, bridgeInflight, errorIsVerdict, resultIsVerdict } from './inflight-tx';
import { isTransactionRejected } from './prepare-execute';
import { parseLedgerApiResponse } from './ledger-response';
import { InflightLedgerReads, ledgerReadKey, type LedgerReadRequest } from './ledger-read-coalescing';
import {
  DEFAULT_REGISTRY_URL,
  type PartyLayerBaseConfig as PartyLayerConfig,
  type ConnectOptions as PublicConnectOptions,
  type ResolvedConnectOptions as ConnectOptions,
  type SessionCallOptions,
  type WalletFilter,
} from './config-base';
import type {
  PartyLayerEvent,
  PartyLayerEventType,
  PartyLayerEventListener,
  EventHandler,
  TxStatusEvent,
} from './events';
import {
  DefaultLogger,
  DefaultCrypto,
  DefaultStorage,
  DefaultTelemetry,
} from './adapters';
import { createTelemetryAdapter } from './metrics-telemetry';
import { eventTelemetryProperties } from './event-telemetry';
import {
  shouldLog,
  newCorrelationId,
  eventLogLevel,
  type LogLevel,
  type EmittableLevel,
} from './logging';
import { METRICS, errorMetricName } from '@partylayer/core';
import type {
  SignMessageParams,
  SignTransactionParams,
  SubmitTransactionParams,
  LedgerApiParams,
  LedgerApiResult,
  TransferIntent,
  TransferResult,
} from '@partylayer/core';
import { toTransferIntent } from '@partylayer/core';
import { createSecureSessionId } from './session-id';

/**
 * Storage key used for the active session.
 *
 * SDK tracks a single active session at a time, so persist/restore/remove
 * all target the same key. Prior to this fix, persist wrote to
 * `session_<sessionId>` while restore read from `active_session`, which
 * meant sessions never survived a page reload.
 */
const SESSION_STORAGE_KEY = 'active_session';

/** Persisted-only flag: the session was connected through the native owner. */
const NATIVE_SESSION_MARKER = 'partylayerNativeConnection';

// Debounce window for the `wallets:changed` emit. Real extension injects land
// across a few ticks (a microtask only coalesces same-tick), so a short timer
// collapses a near-simultaneous burst — and the construction-time announce reply
// storm — into ONE emit, bounding the consumer's re-list (and its discovery
// handshake) to once per burst.
const WALLETS_CHANGED_DEBOUNCE_MS = 50;
/** At most one deferred-restore retry per this many ms from re-reading the wallet list. */
const DEFERRED_RETRY_INTERVAL_MS = 5_000;

/**
 * Registry fields that only change how a wallet is displayed. A registry
 * publish that changes nothing else keeps prepared connections valid, so a
 * click after a background refresh still opens the wallet synchronously.
 */
const DISPLAY_ONLY_FIELDS = new Set(['name', 'description', 'homepage', 'icon']);

function connectionRelevantEntry(entry: RegistryWalletEntry): string {
  const relevant = Object.fromEntries(
    Object.entries(entry).filter(([key]) => !DISPLAY_ONLY_FIELDS.has(key)),
  );
  return JSON.stringify(relevant);
}

/** A plan prepared before the click no longer matches the wallet configuration. */
class ConnectPlanChangedError extends TransportError {
  constructor() {
    super('Wallet configuration changed. Refresh the wallet list before connecting.');
    this.name = 'ConnectPlanChangedError';
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

/** Any adapter form the `adapters` option and `registerAdapter` accept. */
type AdapterInput = NonNullable<PartyLayerConfig['adapters']>[number];

/** Known Canton networks by their short name, the form the catalog uses. */
const SHORT_NETWORKS = ['devnet', 'testnet', 'mainnet', 'local'] as const;

/**
 * A known Canton network in any accepted form (`devnet`, `canton:da-devnet`,
 * `canton:devnet`) as its short name. Anything else is returned unchanged.
 */
function shortNetworkId(network: NetworkId): NetworkId {
  if (typeof network !== 'string' || !network.includes(':')) return network;
  const short = SHORT_NETWORKS.find((name) => detectNetworkMismatch(name, network) === null);
  return (short ?? network) as NetworkId;
}

/**
 * The command id a submission carries: the CIP-0103 payload's `commandId`,
 * read from `signedTx` (or from the params themselves for legacy untyped
 * callers, as `submitViaPrepareExecute` accepts).
 */
function submittedCommandIdOf(params: unknown): string | undefined {
  const outer = record(params);
  const payload = outer && Object.prototype.hasOwnProperty.call(outer, 'signedTx') ? record(outer.signedTx) : outer;
  return text(payload?.commandId);
}

/**
 * A sign, submit, transfer or ledger call with no connected wallet. Typed
 * (SESSION_EXPIRED, `details.reason: 'no_active_session'`) so an app can ask the
 * user to connect; nothing was sent.
 */
function noActiveSession(): SessionExpiredError {
  return new SessionExpiredError(undefined, {
    message: 'No active session',
    details: { reason: 'no_active_session', submitted: false },
  });
}

/**
 * A stable key for a request's content (object keys sorted), or undefined when
 * it cannot be serialized. Two identical requests get the same key.
 */
function contentKey(scope: string, value: unknown): string | undefined {
  const seen = new WeakSet<object>();
  const stable = (item: unknown): unknown => {
    if (!item || typeof item !== 'object') return item;
    if (seen.has(item)) throw new Error('circular');
    seen.add(item);
    const result = Array.isArray(item) ? item.map(stable)
      : Object.fromEntries(Object.keys(item).sort().map((key) => [key, stable((item as Record<string, unknown>)[key])]));
    seen.delete(item);
    return result;
  };
  try {
    return `${scope}:${JSON.stringify(stable(value)) ?? ''}`;
  } catch {
    return undefined;
  }
}

/** A Canton update id (`1220` multihash), never a command id, UUID or other value. */
function ledgerUpdateId(value: unknown, commandId?: string): string | undefined {
  const id = text(value);
  return id !== undefined && id !== commandId && isCantonUpdateId(id) ? id : undefined;
}

/**
 * Apply the shared receipt contract to whatever an adapter returned, so the
 * legacy paths (Console, Nightly, Loop and others) follow the same rule:
 * `updateId` is only ever a Canton update id, and `completionOffset` only
 * accompanies one. Any other value the wallet called an update id stays
 * available as `reportedUpdateId`. Every other field is kept as returned.
 * An explicit failure or contradictory ids throw as `normalizeWalletReceipt`
 * defines. With the submitted command id, a receipt naming another command is
 * SUBMISSION_OUTCOME_UNKNOWN, and a receipt naming none is reported under the
 * submitted one.
 */
function enforceReceipt(result: TxReceipt, walletId: string, commandId?: string): TxReceipt & { reportedUpdateId?: string } {
  const normalized = normalizeWalletReceipt(result, { walletId, ...(commandId ? { commandId } : {}) });
  const receipt: TxReceipt & { reportedUpdateId?: string } = { ...result };
  delete receipt.updateId;
  delete receipt.completionOffset;
  if (normalized.updateId) {
    receipt.updateId = normalized.updateId;
    if (normalized.completionOffset !== undefined) receipt.completionOffset = normalized.completionOffset;
  }
  if (normalized.reportedUpdateId) receipt.reportedUpdateId = normalized.reportedUpdateId;
  if (receipt.commandId === undefined && normalized.commandId) receipt.commandId = normalized.commandId;
  if (receipt.transactionHash === undefined && normalized.transactionHash) receipt.transactionHash = normalized.transactionHash;
  return receipt;
}

/**
 * Normalize an adapter `txStatus` payload. Adapters report either PartyLayer
 * statuses (Loop, Send, WalletConnect, announce wallets) or the wallet's
 * CIP-0103 `txChanged` event as-is (Console, Cantor8), so both vocabularies
 * are accepted. An update id is taken only from fields that name one; a
 * command id or UUID is never reported as a ledger update.
 */
function normalizeAdapterTxStatus(payload: unknown): Omit<TxStatusEvent, 'type' | 'sessionId'> | null {
  const event = record(payload);
  if (!event) return null;
  const inner = record(event.raw);
  const statusValue = text(event.status) ?? text(inner?.status);
  let status: TxStatusEvent['status'];
  switch (statusValue?.toLowerCase()) {
    case 'pending': status = 'pending'; break;
    case 'signed':
    case 'submitted': status = 'submitted'; break;
    case 'executed':
    case 'committed':
    case 'succeeded': status = 'committed'; break;
    case 'rejected': status = 'rejected'; break;
    case 'failed': status = 'failed'; break;
    default: return null;
  }
  const commandId = text(event.commandId) ?? text(inner?.commandId) ?? text(inner?.command_id);
  const details = record(event.payload) ?? record(inner?.payload);
  const isUpdateId = (value: string | undefined): value is string =>
    value !== undefined && ledgerUpdateId(value, commandId) !== undefined;
  const candidates = [
    text(event.updateId), text(details?.updateId), text(inner?.updateId), text(inner?.update_id),
    status === 'committed' ? text(event.txId) : undefined,
  ];
  const updateId = candidates.find(isUpdateId);
  const offset = [event.completionOffset, details?.completionOffset, inner?.completionOffset]
    .find((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  const txId = updateId ?? [text(event.txId)].find(isUpdateId);
  // Executed without a Canton update id is not proof of a commit.
  if (status === 'committed' && !updateId) status = 'submitted';
  return {
    status,
    source: 'wallet',
    ...(txId ? { txId: txId as TxReceipt['transactionHash'] } : {}),
    ...(commandId ? { commandId } : {}),
    ...(updateId ? { updateId } : {}),
    raw: {
      tx: {
        ...(commandId ? { commandId } : {}),
        status: statusValue,
        ...(updateId && offset !== undefined ? { payload: { updateId, completionOffset: offset } } : {}),
      },
      event: payload,
    },
  };
}

/**
 * Pre-resolved inputs for `adapter.connect()`, produced by `resolveConnectPlan`.
 * When pre-warmed (see `warmPlans`), the popup-safe fast-path can reach
 * `adapter.connect()` with ZERO awaits so a popup/remote wallet's `window.open`
 * survives the user gesture (no Safari popup-block).
 */
interface ConnectPlan {
  selectedWallet: WalletInfo;
  adapter: WalletAdapter;
  ctx: AdapterContext;
  registryRevision: number;
}

/**
 * PartyLayer Client
 *
 * Main client interface for dApps to interact with Canton wallets.
 */
/**
 * The ONE connect deadline.
 *
 * There used to be two independent defaults: 120000 at the race that actually
 * timed the connect, and 30000 in the catch block that formatted the error. The
 * message therefore reported a budget four times smaller than the one enforced —
 * a connect that ran the full two minutes was described as "timed out after
 * 30000ms". Both sites now read this.
 *
 * Two minutes because QR-code and popup wallets need the user to pick up a
 * phone, unlock it and scan.
 */
/**
 * Second pass of the identity bridge: match a RESOLVED provider id against the
 * identity fields a wallet already carries.
 *
 * `findMatchingWalletInfo` consults only `providerDetection`, and most wallets
 * have none — 8 of 10 registry entries lack it, and a registered adapter never
 * has one at all. So a provider whose identity resolved perfectly well would
 * fail to match the wallet already in the list, and the caller would mint a
 * SECOND row for it. Observed twice: Nightly against the real extension, and
 * the demo's own test wallet, whose twin connected to the same provider when
 * clicked.
 *
 * IDENTITY FIELDS ONLY — the wallet id and the declared injection global.
 *
 * NOT the display name, deliberately, however tempting it looks when a fixture
 * happens to need it: names are localisable, vendor-changeable and collidable,
 * and two wallets both calling themselves "Canton Wallet" would silently bridge
 * to each other. Matching identities by their prose is the same mistake that
 * made every wallet-side refusal look like a user cancelling, removed from the
 * error classifier in #326; it does not get to come back in here.
 */
function matchKnownByIdentity(
  providerId: string,
  base: WalletInfo[],
): WalletInfo | undefined {
  // `window.nightly` resolves as `nightly`; `window.nightly.canton` as
  // `nightly.canton` — accept the global and providers nested under it.
  return base.find((w) => {
    const k = w.installHints?.injectedKey;
    return (
      providerId === String(w.walletId) ||
      (!!k && (providerId === k || providerId.startsWith(`${k}.`)))
    );
  });
}

function matchDiscoveredWallet(id: string, wallets: WalletInfo[]): WalletInfo | undefined {
  return findMatchingWalletInfo(
    { provider: { id } } as unknown as Parameters<typeof findMatchingWalletInfo>[0],
    wallets,
  ) ?? matchKnownByIdentity(id, wallets);
}

export const DEFAULT_CONNECT_TIMEOUT_MS = 120_000;

export interface DefaultWalletFactory extends OfficialAdapterFactory {
  defaultCapabilities?: Partial<Record<CapabilityKey, boolean>>;
  /** Hosts used while the registry entry names no `networkHosts`; a registry host map wins whole. */
  defaultNetworkHosts?: NetworkHosts;
}

/** Platform-specific integrations are supplied by the browser/native entrypoint. */
export interface ClientRuntime {
  getBuiltinAdapters?: () => WalletAdapter[];
  loadDefaultWallet?: (id: string, config: PartyLayerConfig, origin: string) => Promise<DefaultWalletFactory | WalletAdapter | undefined>;
  createOwner?: (
    onIdentityChanged: (id: string, identity: NativeIdentity | null, reason?: 'switched') => void,
  ) => NativeConnectionOwner;
  browserDiscovery?: boolean;
  noWalletsMessage?: string;
}

/**
 * A connect that a newer connect or a disconnect replaced. The user moved on,
 * so it is a cancellation (`USER_REJECTED`, `reason: 'superseded'`), not a
 * transport failure, and no `error` event is emitted for it.
 */
function connectionSuperseded(): UserRejectedError {
  const error = new UserRejectedError('connection', { reason: 'superseded' });
  error.message = 'Wallet connection was superseded';
  return error;
}

function isSuperseded(error: unknown): boolean {
  return error instanceof UserRejectedError && error.details?.reason === 'superseded';
}

/**
 * Generic codes a wallet integration may have given a ledger read the wallet
 * actually refused for too many requests. A specific code (a session, a
 * capability, a user's refusal) is never rewritten.
 */
const RATE_LIMIT_REWRITABLE: ReadonlySet<string> = new Set(['TRANSPORT_ERROR', 'INTERNAL_ERROR', 'WALLET_REFUSED', 'TIMEOUT', 'INSUFFICIENT_TRAFFIC']);

export class PartyLayerClientBase {
  private config: PartyLayerConfig;
  private adapters = new Map<WalletId, WalletAdapter>();
  private readonly builtinAdapters: WalletAdapter[];
  private destroyed = false;
  private initialized = false;
  private readonly defaultLoads = new Map<string, Promise<void>>();
  private readonly registryManagedIds = new Set<WalletId>();
  private readonly staleRegistryAdapters = new Set<WalletId>();
  /** Adapters whose switch disconnect is queued; resolves once the call was made. */
  private readonly queuedDisconnects = new Map<WalletAdapter, Promise<void>>();
  private readonly walletRegistryRevisions = new Map<WalletId, number>();
  private registryRevision = 0;
  private readonly connectingAdapters = new Map<WalletAdapter, number>();
  /**
   * Pre-resolved connect plans for popup/remote (GenericDiscoveryAdapter and
   * native announce) wallets, warmed by `listWallets()` / `prewarm()` so a
   * click can connect gesture-synchronously. A plan is deleted only when it is
   * used or invalidated, and plans are warmed again in the background after
   * every connect, failure, disconnect and wallet switch. A stale or missing
   * plan falls back to the normal path.
   */
  private readonly warmPlans = new Map<WalletId, ConnectPlan>();
  /** The wallet list the last warm-up used, reused by background re-warming. */
  private lastListedWallets: WalletInfo[] | null = null;
  private rewarmTask: Promise<void> | null = null;
  private rewarmAgain = false;
  private rewarmRelist = false;
  /** Adapters this client constructed and therefore disposes. */
  private readonly ownedAdapters = new Set<WalletAdapter>();
  /** Abort handles of every in-flight adapter connect. */
  private readonly connectAborts = new Set<AbortController>();
  /** The adapter each in-flight connect abort belongs to. */
  private readonly connectAbortAdapters = new WeakMap<AbortController, WalletAdapter>();
  private readonly disconnecting = new WeakSet<Session>();
  /** One ending per expired session, shared by every reader that noticed it. */
  private readonly expiries = new WeakMap<Session, Promise<void>>();
  /** A native session the owner ended for a switch that is not decided yet. */
  private switchedEnd: Session | null = null;
  /** Subscriptions to the active session's adapter events. */
  private boundAdapter: { sessionId: SessionId; adapter: WalletAdapter; off: (() => void)[] } | null = null;
  /** Dynamic `browser:ext:*` adapters, reused while their announcement is unchanged. */
  private readonly dynamicAnnounce = new Map<string, { provider: unknown; name?: string; icon?: string; adapter: GenericAnnounceAdapter }>();
  private eventHandlers = new Map<string, Set<EventHandler>>();
  private activeSession: Session | null = null;
  private sessionRevision = 0;
  private connectionAttempt = 0;
  private restoreTask: Promise<Session | null> | null = null;
  /** Running release of a native connection the client no longer uses. */
  private nativeReconcile: Promise<void> | null = null;
  private nativeReconcileAgain = false;
  private restorationBlocked = false;
  private sessionStorageQueue: Promise<void> = Promise.resolve();
  /**
   * True when `activeSession` was revived AS-IS (no live `status()` probe) because
   * its adapter wasn't registered yet at restore time (the lazy configured-announce
   * case). Cleared once a live probe validates it (or on fresh connect). When set,
   * `aggregateAnnouncedWallets` re-probes the session the moment that adapter is born.
   */
  private activeSessionNeedsProbe = false;
  /** Wallet of a saved session kept for a later restore (see {@link deferRestore}). */
  private deferredRestore: WalletId | null = null;
  /** Calls to `connect()`, to tell a cancellation followed by a newer connect. */
  private connectCalls = 0;
  /** When `listWallets` last retried a deferred restore. */
  private lastListRetry = 0;
  /** Removes the online / visibility listeners that retry a deferred restore. */
  private wakeUnsubscribe: (() => void) | null = null;
  /** The queue of syncs with the session another tab saved (see syncWithOtherTab). */
  private tabSync: Promise<unknown> = Promise.resolve();
  public readonly registryClient: RegistryClient; // Expose for React hooks
  private logger: import('@partylayer/core').LoggerAdapter;
  /** Configured log verbosity; filtering happens centrally in {@link log}. */
  private readonly logLevel: LogLevel;
  private crypto: import('@partylayer/core').CryptoAdapter;
  private storage: import('@partylayer/core').StorageAdapter;
  private telemetry?: import('@partylayer/core').TelemetryAdapter;
  /** Cached announce-discovery picker entries (one-shot; cleared by refreshDiscovery). */
  private announceEntriesCache: WalletInfo[] | null = null;
  /** Catalog wallets that announced themselves on this page (computed with the cache above). */
  private announcedCatalogIds = new Set<string>();
  // Persistent announce accumulator (option 1): one window subscription mounted
  // at construction so LATE / inject-time `canton:announceProvider` replies are
  // captured (not just a one-shot window). Read by aggregateAnnouncedWallets;
  // torn down in destroy(). Empty → listWallets() output is byte-identical.
  private readonly announceRegistry = new Map<string, DiscoveredProvider>();
  private readonly announceChannels = new Map<string, ReturnType<typeof createExtensionChannelProvider>>();
  private announceUnsubscribe: (() => void) | null = null;
  /** Pending debounced `wallets:changed` emit (coalesces an announce burst). */
  private walletsChangedTimer: ReturnType<typeof setTimeout> | null = null;
  private origin: string;
  private readonly nativeOwner?: NativeConnectionOwner;
  /** Identical `client.ledgerApi` reads in flight, shared (see ledger-read-coalescing.ts). */
  private readonly ledgerReads = new InflightLedgerReads();
  /** The same for `asProvider()` ledgerApi reads a native wallet answers; its answers keep the wallet's own shape. */
  private readonly nativeLedgerReads = new InflightLedgerReads();
  private sessionProvider?: ReturnType<typeof createSessionProvider>;

  constructor(config: PartyLayerConfig, private readonly runtime: ClientRuntime = {}) {
    // The catalog, its network hosts and every adapter use short names
    // (`devnet`). A CAIP-2 id for a known Canton network (`canton:da-devnet`,
    // `canton:devnet`) used to match nothing and empty the wallet list.
    this.config = { ...config, network: shortNetworkId(config.network) };

    // Determine origin
    if (config.app.origin) {
      this.origin = config.app.origin;
    } else if (typeof window !== 'undefined') {
      this.origin = window.location.origin;
    } else {
      this.origin = 'unknown';
    }

    // Initialize service adapters
    this.logger = config.logger || new DefaultLogger();
    this.logLevel = config.logLevel ?? 'info';
    this.crypto = config.crypto || new DefaultCrypto();
    this.storage = config.storage || new DefaultStorage();
    // Browser-only lifecycle: importing or constructing during SSR neither
    // creates the official client nor reads its browser storage.
    if (typeof window !== 'undefined' && runtime.createOwner) {
      this.nativeOwner = runtime.createOwner((id, identity, reason) => this.onNativeIdentityChanged(id, identity, reason));
    }

    // Initialize telemetry - supports both TelemetryAdapter and TelemetryConfig
    const telemetryAdapter = createTelemetryAdapter(config.telemetry);
    this.telemetry = telemetryAdapter || new DefaultTelemetry();

    // Register wallet adapters. Without `adapters`, the runtime's built-ins
    // (none for the browser client: Loop, Cantor8 and the hosted wallets load
    // on demand in ensureDefaultWallets; Console, Send and Nightly arrive via
    // announce).
    this.builtinAdapters = config.adapters ? [] : runtime.getBuiltinAdapters?.() ?? [];
    for (const adapter of this.builtinAdapters) this.ownedAdapters.add(adapter);
    const defaults = config.adapters ?? this.builtinAdapters;
    const adaptersToRegister = [...defaults, ...(config.additionalAdapters ?? [])];

    for (const adapterOrClass of adaptersToRegister) this.addAdapter(adapterOrClass);

    // Initialize registry client with signature verification
    this.registryClient = new RegistryClient({
      registryUrl: config.registryUrl || DEFAULT_REGISTRY_URL,
      channel: config.channel || 'stable',
      registryPublicKeys: config.registryPublicKeys,
      storage: this.storage,
      onUpdate: (previous, current) => this.onRegistryUpdate(previous, current),
    });

    // Emit initial registry status
    this.updateRegistryStatus();

    if (!config.deferInitialization) this.initialize();
  }

  /** Start browser discovery/restoration once; safe for framework effect replay. */
  initialize(): void {
    if (this.initialized || this.destroyed) return;
    this.initialized = true;
    // Mount the persistent announce accumulator (no-op under SSR; the subscribe
    // primitive guards on `window`). Captures announces that arrive at any time
    // since construction — including late/slow extension injection.
    if (this.announceEnabled) {
      this.announceUnsubscribe = subscribeAnnouncedProviders(
        (p) => this.onAnnounceAccumulated(p),
        { createProvider: (a) => this.announceChannel(a.target ?? a.id) },
      );
    }

    // A saved session kept because its wallet was unreachable is checked again
    // when the page comes back online or becomes visible.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const wake = () => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') this.retryDeferredRestore();
      };
      // Another tab of this origin saved or cleared the session (`storage`
      // fires only in the OTHER tabs): follow it (see syncWithOtherTab).
      const tabChanged = (event: StorageEvent) => {
        if (event.key === null || event.key.endsWith(SESSION_STORAGE_KEY)) this.syncWithOtherTab();
      };
      window.addEventListener('online', wake);
      window.addEventListener('storage', tabChanged);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake);
      this.wakeUnsubscribe = () => {
        window.removeEventListener('online', wake);
        window.removeEventListener('storage', tabChanged);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake);
      };
    }

    // Restore session on init
    this.restoreSession().catch((err) => {
      this.emit('error', {
        type: 'error',
        error: mapUnknownErrorToPartyLayerError(err, {
          phase: 'restore',
        }),
      });
    });
  }

  private announceChannel(target: string): ReturnType<typeof createExtensionChannelProvider> {
    if (this.destroyed) throw new Error('PartyLayer client was destroyed');
    let provider = this.announceChannels.get(target);
    if (!provider) {
      provider = createExtensionChannelProvider({ target });
      this.announceChannels.set(target, provider);
    }
    return provider;
  }

  /** Turn any accepted adapter form into a registered WalletAdapter. */
  private addAdapter(adapterOrClass: AdapterInput): WalletAdapter {
    let adapter: import('@partylayer/core').WalletAdapter;

    // Check if it's a class (function), an official ProviderAdapter, or a
    // WalletAdapter instance.
    if (typeof adapterOrClass === 'function') {
      // It's a class - instantiate it
      adapter = new (adapterOrClass as new () => import('@partylayer/core').WalletAdapter)();
      this.ownedAdapters.add(adapter);
    } else if (isOfficialAdapterFactory(adapterOrClass)) {
      // Generic bridge, FACTORY form: the app supplies `create(host)` instead
      // of a pre-built instance, so the bridge constructs the official adapter
      // with a host resolved from the registry's `adapter.networkHosts` for
      // the active network (no wallet URL in app/SDK code). networkHosts is
      // injected during the warm phase (see resolveConnectPlan). Checked
      // before the instance form: a factory has `create` (no `provider`).
      adapter = new GenericDiscoveryAdapter({ factory: adapterOrClass });
    } else if (isOfficialProviderAdapter(adapterOrClass)) {
      // Generic bridge, INSTANCE form: an app-supplied official @canton-network
      // core-wallet-discovery ProviderAdapter (e.g. `new WalleyAdapter()`).
      // Wrapped into our WalletAdapter contract with NO wallet-specific
      // package. Disjoint from WalletAdapter (which has no providerId/detect/
      // provider), so this never misclassifies an existing adapter.
      adapter = new GenericDiscoveryAdapter({ official: adapterOrClass });
    } else {
      // It's already a WalletAdapter instance
      adapter = adapterOrClass;
    }

    this.installAdapter(adapter);
    this.log('debug', 'adapter:registered', 'Registered wallet adapter', {
      walletId: adapter.walletId,
      name: adapter.name,
      capabilities: adapter.getCapabilities(),
    });
    return adapter;
  }

  /**
   * Add a wallet adapter at runtime, for example a remote wallet created with
   * `createRemoteWalletAdapter` for a URL the user saved during the session.
   * Accepts the same forms as the `adapters` option. An adapter with the id of
   * one already registered replaces it. Emits `wallets:changed`
   * (`reason: 'registered'`), so a picker that re-lists on that event (the
   * React provider does) shows the wallet without rebuilding the client.
   * Adapters known at startup can still be passed as `additionalAdapters`.
   */
  registerAdapter(adapter: AdapterInput): void {
    if (this.destroyed) throw new Error('PartyLayer client was destroyed');
    const added = this.addAdapter(adapter);
    this.announceEntriesCache = null;
    this.emit('wallets:changed', { type: 'wallets:changed', reason: 'registered' });
    this.retryDeferredRestore(added.walletId);
  }

  /** Register an adapter instance without announcing it (construction, catalog, announce). */
  private installAdapter(adapter: WalletAdapter): void {
    // A shared app configuration must not move another client's live wrapper
    // to this owner (including a discarded framework render).
    const boundOwner = nativeOwnerBindings.get(adapter);
    if (this.nativeOwner && boundOwner && boundOwner !== this.nativeOwner) {
      adapter = nativeAdapterCopies.get(adapter)!();
      this.ownedAdapters.add(adapter);
    }
    const replaced = this.adapters.get(adapter.walletId);
    if (replaced && replaced !== adapter) {
      // A plan prepared for the replaced instance can never be used.
      this.warmPlans.delete(adapter.walletId);
      this.scheduleRewarm();
    }
    this.adapters.set(adapter.walletId, adapter);
    this.registryManagedIds.delete(adapter.walletId);
    this.staleRegistryAdapters.delete(adapter.walletId);
    if (this.nativeOwner && (adapter instanceof GenericDiscoveryAdapter || adapter instanceof GenericAnnounceAdapter)) {
      nativeOwnerBindings.set(adapter, this.nativeOwner);
    }
  }

  private onRegistryUpdate(previous: WalletRegistryV1, current: WalletRegistryV1): void {
    if (this.destroyed) return;
    // Only a change to how a wallet connects invalidates anything. Catalog
    // metadata (sequence, publishedAt) and display fields (name, icon) change on
    // every publish; treating them as configuration changes cost the next click
    // its prepared, gesture-synchronous connection.
    const previousEntries = new Map(previous.wallets.map((entry) => [entry.id, connectionRelevantEntry(entry)]));
    const changed: string[] = [];
    for (const entry of current.wallets) {
      if (previousEntries.get(entry.id) !== connectionRelevantEntry(entry)) changed.push(entry.id);
      previousEntries.delete(entry.id);
    }
    changed.push(...previousEntries.keys());
    if (changed.length > 0) {
      const revision = ++this.registryRevision;
      for (const id of changed) this.invalidateRegistryWallet(toWalletId(id), revision);
      this.announceEntriesCache = null;
      this.retireStaleRegistryAdapters();
      // Rebuild changed wallets and their plans now, not on the next click.
      this.scheduleRewarm(true);
    }
    this.updateRegistryStatus();
    this.emit('registry:updated', {
      type: 'registry:updated',
      channel: current.metadata.channel,
      version: current.metadata.registryVersion,
    });
  }

  private invalidateRegistryWallet(walletId: WalletId, revision: number): void {
    this.walletRegistryRevisions.set(walletId, revision);
    this.warmPlans.delete(walletId);
    this.defaultLoads.delete(walletId);
    if (this.registryManagedIds.has(walletId)) this.staleRegistryAdapters.add(walletId);
  }

  private retireStaleRegistryAdapters(): void {
    if (this.restoreTask || this.nativeOwner?.busy) return;
    for (const id of this.staleRegistryAdapters) {
      const adapter = this.adapters.get(id);
      // In-progress operations and live sessions still use the provider they started with.
      if (this.activeSession?.walletId === id || (adapter && this.connectingAdapters.has(adapter))) continue;
      this.adapters.delete(id);
      this.registryManagedIds.delete(id);
      this.staleRegistryAdapters.delete(id);
      this.defaultLoads.delete(id);
      this.announceEntriesCache = null;
      if (adapter) this.disposeOwned(adapter);
    }
  }

  /** Release a client-constructed adapter. Application-supplied instances are left alone. */
  private disposeOwned(adapter: WalletAdapter): void {
    if (!this.ownedAdapters.delete(adapter)) return;
    // A wallet switch queued this adapter's disconnect: dispose only once the
    // disconnect has been sent, or the wallet keeps the old session.
    const queued = this.queuedDisconnects.get(adapter);
    if (queued) {
      void queued.then(() => this.disposeNow(adapter));
      return;
    }
    this.disposeNow(adapter);
  }

  private disposeNow(adapter: WalletAdapter): void {
    try {
      adapter.dispose?.();
    } catch (error) {
      this.log('warn', 'wallet:dispose_failed', 'Unable to release wallet resources', {
        walletId: adapter.walletId,
        error: String(error),
      });
    }
  }

  private walletRegistryRevision(walletId: WalletId): number {
    return this.walletRegistryRevisions.get(walletId) ?? 0;
  }

  private isCurrentPlan(plan: ConnectPlan): boolean {
    const id = plan.selectedWallet.walletId;
    if (this.adapters.get(id) !== plan.adapter || this.staleRegistryAdapters.has(id)) return false;
    // The registry revision matters only for adapters built from registry data.
    // An application-supplied adapter is the same object before and after a
    // registry edit; its warm plan is re-resolved separately on such an edit.
    return !this.registryManagedIds.has(id) || plan.registryRevision === this.walletRegistryRevision(id);
  }

  /** The plan's adapter can be called with no await before the wallet opens. */
  private isPlanReady(plan: ConnectPlan): boolean {
    return !nativeOwnerBindings.has(plan.adapter) ||
      this.nativeOwner?.isPrepared(String(plan.selectedWallet.walletId)) === true;
  }

  /** Report the previous native session's end held by {@link onNativeIdentityChanged}. */
  private flushSwitchedEnd(switched: boolean): void {
    const ended = this.switchedEnd;
    if (!ended) return;
    this.switchedEnd = null;
    this.emit('session:disconnected', {
      type: 'session:disconnected', sessionId: ended.sessionId, ...(switched ? { reason: 'switched' } : {}),
    });
  }

  private onNativeIdentityChanged(id: string, identity: NativeIdentity | null, reason?: 'switched'): void {
    const active = this.activeSession;
    if (this.destroyed || !active || String(active.walletId) !== id) return;
    ++this.sessionRevision;
    if (!identity) {
      this.restorationBlocked = true;
      this.setActiveSession(null);
      void this.removeSession(active.sessionId);
      if (reason === 'switched' && this.connectingAdapters.size > 0) {
        // The owner replaced the wallet before this client accepted the new
        // one (its network check runs next). Report the end once the connect
        // is decided, so a refused switch is not announced as a switch.
        this.switchedEnd = active;
        this.scheduleRewarm();
        return;
      }
      this.emit('session:disconnected', {
        type: 'session:disconnected', sessionId: active.sessionId, ...(reason ? { reason } : {}),
      });
      // The owner released its official client; prepare it again for the next click.
      this.scheduleRewarm();
      return;
    }
    const session = { ...active, partyId: identity.account.partyId as Session['partyId'], network: identity.network };
    // Whether the wallet reported this network comes from the new identity,
    // never from the session it replaces.
    if (identity.networkReported === false) session.networkReported = false;
    else delete session.networkReported;
    const mismatch = this.networkMismatch(session);
    if (mismatch) session.networkMismatch = mismatch;
    else delete session.networkMismatch;
    this.setActiveSession(session);
    void this.persistSession(session);
    // The user moved the wallet to another network: tell listeners, as at
    // connect and restore. Calls stay refused by the network guard.
    if (mismatch && mismatch.actual !== active.networkMismatch?.actual) {
      this.emit('session:networkMismatch', {
        type: 'session:networkMismatch',
        sessionId: session.sessionId,
        expected: mismatch.expected,
        actual: mismatch.actual,
        enforced: this.enforcement !== 'off',
      });
    }
    this.emit('session:connected', {
      type: 'session:connected',
      session,
      reason: session.partyId !== active.partyId ? 'accountChanged'
        : session.network !== active.network ? 'networkChanged' : 'refreshed',
    });
  }

  /**
   * Look up a registered adapter by wallet id.
   *
   * Returns the adapter instance when one is registered for the given
   * `walletId`, or `undefined` otherwise. Intended for UI integrations
   * that need to call `adapter.detectInstalled()` directly to render a
   * per-wallet readiness indicator (instead of duplicating
   * transport-specific install detection logic in the picker). The
   * returned adapter is the same instance used internally for connect /
   * sign / submit flows; do not mutate it.
   *
   * Accepts both raw string ids and the branded `WalletId` form so
   * consumers can pass `walletInfo.walletId` or a string literal
   * interchangeably.
   */
  getAdapter(walletId: string | WalletId): WalletAdapter | undefined {
    return this.adapters.get(walletId as WalletId);
  }

  /**
   * List available wallets
   */
  async listWallets(filter?: WalletFilter): Promise<WalletInfo[]> {
    this.initialize();
    const revision = this.registryRevision;
    let registryWallets: WalletInfo[];

    try {
      // getWallets() already returns WalletInfo[]
      registryWallets = await this.registryClient.getWallets();

      // Update registry status after successful fetch
      this.updateRegistryStatus();
    } catch (err) {
      // Update registry status even on error (may have fallback info)
      this.updateRegistryStatus();

      // A catalog that failed its signature check blocks connect for every
      // wallet (see resolveConnectPlan), so listing wallets the user cannot
      // connect would only defer the same error to the click.
      if (err instanceof RegistryVerificationFailedError || err instanceof RegistrySignatureMissingError) {
        throw err;
      }

      this.log('warn', 'registry:fetch_failed', 'Registry fetch failed, using registered adapters only', {
        error: err instanceof Error ? err.message : String(err),
      });

      registryWallets = [];
    }

    await this.ensureDefaultWallets();

    // Merge: include registered adapters that are NOT in the registry
    // (e.g. an app's own adapter for a wallet the catalog does not list)
    const registryIds = new Set(registryWallets.map((w) => String(w.walletId)));
    for (const [, adapter] of this.adapters) {
      if (registryIds.has(String(adapter.walletId)) || this.registryManagedIds.has(adapter.walletId)) continue;
      // An app adapter scoped to other networks is not listed: its connect is
      // refused on this network, so the picker would only defer that error.
      if (adapter.supportsNetwork && !adapter.supportsNetwork(this.config.network)) continue;

      registryWallets.push({
        walletId: adapter.walletId,
        name: adapter.name,
        website: '',
        icons: {},
        capabilities: adapter.getCapabilities(),
        adapter: { packageName: 'builtin', versionRange: '*' },
        docs: [],
        networks: [this.config.network || 'devnet'],
        channel: this.config.channel || 'stable',
      } as WalletInfo);
    }

    // Registry-visibility gating (the library default, RainbowKit-style): never
    // show a wallet the app cannot actually connect. A wallet whose transport
    // needs an app-registered adapter is hidden unless that adapter is
    // registered, because clicking it could only fail (connect throws). The sole
    // exception is announce-transport wallets (Console, Send): the SDK drives
    // them through the generic announce adapter it builds from the registry
    // entry, so installing the extension is enough and they stay visible with no
    // app adapter. The classification is read from each entry's DECLARED
    // transport, never a hardcoded wallet list.
    registryWallets = await this.gateUnconnectableEntries(registryWallets);

    // A2: aggregate canton:announceProvider wallets (announce ∪ namespace scan),
    // bridging known ids to existing entries and surfacing unknown ids as
    // dynamic, target-scoped entries. No-op (byte-identical) with zero announcers.
    registryWallets = await this.aggregateAnnouncedWallets(registryWallets);

    // Picker and session expose the same capabilities implemented by the active adapter.
    registryWallets = registryWallets.map((wallet) => {
      const adapter = this.adapters.get(wallet.walletId);
      return adapter
        ? { ...wallet, capabilities: adapter.getCapabilities() }
        : wallet;
    }).filter((wallet) =>
      this.listsNetwork(wallet.networks) &&
      (filter?.includeExperimental || wallet.channel === (this.config.channel || 'stable')) &&
      (!filter?.requiredCapabilities || filter.requiredCapabilities.every((cap) =>
        wallet.capabilities.includes(cap as CapabilityKey)))
    );

    // Complete popup-plan warm-up before enabling the wallet's connect button.
    if (revision === this.registryRevision) {
      this.lastListedWallets = registryWallets;
      await this.warmDiscoveryPlans(registryWallets, revision);
    }
    if (!this.destroyed && revision !== this.registryRevision) return this.listWallets(filter);
    // Re-reading the list is not news about the wallet: at most one retry
    // every few seconds, however often the picker re-lists.
    if (this.deferredRestore && Date.now() - this.lastListRetry >= DEFERRED_RETRY_INTERVAL_MS) {
      this.lastListRetry = Date.now();
      this.retryDeferredRestore();
    }
    return registryWallets;
  }

  /** Resolve only reviewed default SDKs present in the active registry. */
  private async ensureDefaultWallets(): Promise<void> {
    this.retireStaleRegistryAdapters();
    if (this.config.adapters !== undefined || !this.runtime.loadDefaultWallet) return;
    let registry;
    const revision = this.registryRevision;
    try { registry = await this.registryClient.getRegistry(); } catch { return; }
    await Promise.all(registry.wallets.map(async (entry) => {
      const id = toWalletId(entry.id);
      const network = this.config.network;
      if (this.adapters.has(id) || this.walletRegistryRevision(id) > revision ||
          (!this.listsNetwork(entry.supportedNetworks) && !this.listsNetwork(entry.additionalNetworks)) ||
          (entry.adapter?.transport === 'discovery-adapter' &&
           !entry.adapter.networkHosts?.[network])) return;
      let pending = this.defaultLoads.get(entry.id);
      if (!pending) {
        pending = (async () => {
          try {
            const entryAdapter = await this.runtime.loadDefaultWallet!(entry.id, this.config, this.origin);
            if (!entryAdapter || this.destroyed || this.adapters.has(id) ||
                this.walletRegistryRevision(id) > revision) return;
            const adapter = isOfficialAdapterFactory(entryAdapter)
              ? new GenericDiscoveryAdapter({
                factory: entryAdapter, name: entry.name, networkHosts: entry.adapter?.networkHosts,
                defaultNetworkHosts: entryAdapter.defaultNetworkHosts,
                capabilities: {
                  ...entryAdapter.defaultCapabilities,
                  // Older SDKs ignore discovery transport options. Keep wire-format
                  // support scoped to clients that implement the reviewed adapter.
                  ...(entry.adapter?.config?.ledgerApi === true ? { ledgerApi: true } : {}),
                  ...entry.capabilities,
                },
              }) : entryAdapter;
            if (!this.registryNetworkSupported(entry, adapter)) return;
            // Construct before listing; create(host) remains synchronous on click.
            if (typeof window !== 'undefined' && adapter instanceof GenericDiscoveryAdapter) {
              adapter.resolveOfficial(network);
            }
            this.installAdapter(adapter);
            this.registryManagedIds.add(id);
            this.ownedAdapters.add(adapter);
          } catch (error) {
            this.log('warn', 'wallet:load_failed', 'Official wallet SDK could not load', {
              walletId: entry.id, error: String(error),
            });
          }
        })().finally(() => {
          if (this.defaultLoads.get(entry.id) === pending) this.defaultLoads.delete(entry.id);
        });
        this.defaultLoads.set(entry.id, pending);
      }
      await pending;
    }));
  }

  private registryNetworkSupported(entry: RegistryWalletEntry, adapter?: WalletAdapter): boolean {
    const network = this.config.network;
    return this.listsNetwork(entry.supportedNetworks) ||
      (this.listsNetwork(entry.additionalNetworks) && adapter?.supportsNetwork?.(network) === true);
  }

  /** Whether a catalog network list names the client's network, in any accepted form. */
  private listsNetwork(networks: readonly string[] | undefined): boolean {
    return networks?.some((network) => shortNetworkId(network as NetworkId) === this.config.network) === true;
  }

  /**
   * Hide registry entries whose wallet needs an app-registered adapter that is
   * NOT registered. This is the library default (RainbowKit-style): never show a
   * wallet the app cannot actually connect.
   *
   * A wallet is connectable with NO app adapter only when it is driven by the
   * generic announce path (`adapter.transport: 'announce'`, e.g. Console, Send):
   * there the SDK builds a generic announce adapter from the registry entry on
   * demand, so installing the extension is enough and the entry stays visible.
   * Every other transport can only connect through an adapter the app registered:
   * a `discovery-adapter` popup/remote wallet whose official ProviderAdapter
   * the app supplies (bridged under `toWalletId(providerId)`), or a wallet that
   * ships a PartyLayer adapter package (Loop, Cantor8, Nightly, Bron,
   * WalletConnect). Without that adapter, clicking the entry can only fail
   * (connect throws), so it surfaces only when the adapter is present.
   *
   * The decision reads each entry's DECLARED transport, never a hardcoded wallet
   * list. No-op when the registry is unavailable (the list is already
   * adapters-only) or every non-announce entry is registered.
   */
  private async gateUnconnectableEntries(wallets: WalletInfo[]): Promise<WalletInfo[]> {
    if (!this.runtime.browserDiscovery) wallets = wallets.filter(wallet => this.adapters.has(wallet.walletId));
    let hidden: Set<string> | null = null;
    const announceCapabilities = new Map<string, CapabilityKey[]>();
    const additionalNetworks = new Map<string, NetworkId[]>();
    try {
      const registry = await this.registryClient.getRegistry();
      for (const entry of registry.wallets) {
        const adapter = this.adapters.get(toWalletId(entry.id));
        if (entry.additionalNetworks && adapter) {
          additionalNetworks.set(entry.id, entry.additionalNetworks.filter(network => adapter.supportsNetwork?.(network) === true));
        }
        // Announce wallets stay visible with no app adapter: the SDK drives them
        // from the registry entry, so installing the extension is enough.
        if (entry.adapter?.transport === 'announce' && this.runtime.browserDiscovery) {
          announceCapabilities.set(entry.id, getAnnounceCapabilities(announceConfigFromRegistry(entry)));
          continue;
        }
        if (!adapter) {
          (hidden ??= new Set<string>()).add(entry.id);
        }
      }
    } catch {
      // Registry unavailable — nothing registry-sourced to gate.
      return wallets;
    }
    return wallets.filter((w) => !hidden?.has(String(w.walletId))).map((w) => {
      const capabilities = announceCapabilities.get(String(w.walletId));
      const networks = additionalNetworks.get(String(w.walletId));
      if (!capabilities && !networks?.length) return w;
      return {
        ...w,
        capabilities: capabilities ?? w.capabilities,
        networks: networks?.length ? [...new Set([...w.networks, ...networks])] : w.networks,
      };
    });
  }

  /**
   * If `walletId` maps to a registry entry with `transport: 'discovery-adapter'`,
   * return the bits to build an actionable "register its adapter" error; else
   * null (truly-unknown or non-discovery → plain WalletNotFoundError). Reads the
   * UNGATED registry (SWR-cached); registry-unavailable → null (safe fallback).
   */
  private async unregisteredDiscoveryInfo(
    walletId: WalletId
  ): Promise<{ name?: string; providerId?: string; adapterPackage?: string } | null> {
    try {
      const registry = await this.registryClient.getRegistry();
      const entry = registry.wallets.find((w) => toWalletId(w.id) === walletId);
      if (entry?.adapter?.transport !== 'discovery-adapter') return null;
      const pid = entry.adapter?.config?.providerId;
      return {
        name: entry.name,
        providerId: typeof pid === 'string' ? pid : entry.id,
        adapterPackage: typeof entry.adapter?.type === 'string' ? entry.adapter.type : undefined,
      };
    } catch {
      return null;
    }
  }

  /**
   * Whether announce discovery is active: explicit `discovery.announce`, else
   * ON in the browser and OFF under SSR (no `window`). Canonical: provider.md.
   */
  private get announceEnabled(): boolean {
    if (typeof window === 'undefined' || !this.runtime.browserDiscovery) return false;
    return this.config.discovery?.announce ?? true;
  }

  /**
   * Clear the cached announce round-trip so the next `listWallets()` re-runs the
   * `canton:requestProvider` handshake (e.g. after a wallet is installed).
   */
  refreshDiscovery(): void {
    this.announceEntriesCache = null;
  }

  /**
   * Persistent-accumulator callback (mounted at construction). On each newly
   * announced provider:
   *   1. record it in the live `announceRegistry` (unchanged);
   *   2. invalidate the one-shot `announceEntriesCache` — the SAME invalidation
   *      as {@link refreshDiscovery}, so the next `listWallets()` re-aggregates
   *      and surfaces the wallet. This does NOT touch `warmPlans` (those hold
   *      only GenericDiscoveryAdapter popup plans — a disjoint set);
   *   3. emit a DEBOUNCED `wallets:changed` signal so a reactive consumer (e.g.
   *      the React provider) re-lists. The debounce coalesces a burst — and the
   *      construction-time reply storm — into one emit (no re-discovery storm).
   *
   * Byte-identical idle: with zero announces this never fires — no invalidation,
   * no emit, no re-list.
   */
  private onAnnounceAccumulated(p: DiscoveredProvider): void {
    this.announceRegistry.set(p.id, p);
    this.announceEntriesCache = null;
    // Leading-scheduled, trailing-fire debounce: the first announce of a burst
    // arms a single timer; further announces within the window are coalesced
    // (cache already invalidated each time) and do not reschedule it.
    if (this.walletsChangedTimer !== null) return;
    this.walletsChangedTimer = setTimeout(() => {
      this.walletsChangedTimer = null;
      this.emit('wallets:changed', { type: 'wallets:changed', reason: 'announced' });
      this.retryDeferredRestore();
    }, WALLETS_CHANGED_DEBOUNCE_MS);
  }

  /**
   * Aggregate `canton:announceProvider` wallets into the picker list (A2).
   *
   * One-shot cached per client (refresh via {@link refreshDiscovery}); SSR-skipped.
   * For each discovered provider (announce ∪ `window.canton` scan, deduped):
   *   - if its id matches a known wallet's `providerDetection` (provider.id) it
   *     IS that wallet — no new entry (identity bridge: Console's `lpnf…` → the
   *     `console` entry, Send's `ldmo…` → the `send` entry);
   *   - otherwise it is surfaced as a dynamic `browser:ext:<id>` entry routed to
   *     its own extension `target`, with a {@link GenericAnnounceAdapter}
   *     registered so a click connects through that target ONLY (no shared slot).
   * With zero announcers this returns `base` unchanged.
   */
  private async aggregateAnnouncedWallets(base: WalletInfo[]): Promise<WalletInfo[]> {
    if (!this.announceEnabled) return base;

    if (this.announceEntriesCache === null) {
      const revision = this.registryRevision;
      try {
        // Widen the injected scan to the window globals that announce-transport
        // registry entries declare, so a wallet at its own dedicated global (not
        // the shared window.canton slot) is still found generically. Scoped to
        // announce entries to stay behavior neutral for the rest; the identity
        // guard below still drops any slot whose identity cannot be resolved.
        let injectionPaths: string[] | undefined;
        try {
          const registry = await this.registryClient.getRegistry();
          const props = registry.wallets
            .filter((w) => w.adapter?.transport === 'announce')
            .map((w) => w.installation?.windowProperty)
            .filter((p): p is string => typeof p === 'string' && p.length > 0);
          if (props.length > 0) injectionPaths = [...new Set(props)];
        } catch {
          // Registry unavailable: use the built-in scan paths unchanged.
        }
        const snapshot = await discoverProviders({
          timeoutMs: this.config.discovery?.announceTimeoutMs,
          injectionPaths,
          // Working provider over the announce target channel; G4 (provider.md):
          // target defaults to id when omitted — never a shared slot.
          createProvider: (a) =>
            this.announceChannel(a.target ?? a.id),
        });
        if (revision !== this.registryRevision || this.destroyed) return base;
        // Merge the persistent accumulator (late/inject-time announces), deduped
        // by id; the fresh snapshot takes precedence. Empty registry → identical.
        const byId = new Map<string, DiscoveredProvider>();
        const matchedAnnouncements = new Set<string>();
        for (const d of snapshot) {
          const announced = this.announceRegistry.get(d.id);
          if (d.announcementId) matchedAnnouncements.add(d.announcementId);
          byId.set(d.id, {
            ...d,
            name: d.name ?? announced?.name,
            icon: d.icon ?? announced?.icon,
          });
        }
        for (const announced of this.announceRegistry.values()) {
          if (!byId.has(announced.id) && !matchedAnnouncements.has(announced.id)) {
            byId.set(announced.id, announced);
          }
        }
        const discovered = [...byId.values()];

        const entries: WalletInfo[] = [];
        const announcedCatalogIds = new Set<string>();
        for (const d of discovered) {
          if (revision !== this.registryRevision || this.destroyed) return base;
          // A2.1: an injected entry whose IDENTITY is UNRESOLVED (it fell back
          // to the discovery-path id, e.g. an identity-less bare `window.canton`
          // slot) must NEVER synthesize a picker entry — that produced the live
          // phantom "Canton Wallet" (browser:ext:canton) whose provider was the
          // slot itself (clicking it opened Console). A resolvable/announced
          // wallet represents that slot instead. Correctness is independent of
          // the status() probe timing.
          if (d.identityResolved === false) continue;
          // Identity bridge: does a known wallet claim this provider id?
          const matched = matchDiscoveredWallet(d.id, base) ??
            (d.announcementId ? matchDiscoveredWallet(d.announcementId, base) : undefined);
          // A catalog entry that does not list this network is filtered out of
          // the picker below. It must not hide an extension that is live on the
          // page: that wallet gets the same dynamic row it gets when the catalog
          // does not know it (as on the stable channel), and the session's
          // network check reports a real mismatch.
          const known = matched && this.listsNetwork(matched.networks) ? matched : undefined;
          if (known) {
            announcedCatalogIds.add(String(known.walletId));
            // A registered adapter already represents this wallet (an app-supplied
            // or still-bundled bespoke adapter, e.g. Nightly) → unchanged: its
            // existing entry + adapter serve it.
            if (this.adapters.has(known.walletId)) continue;
            // Opt-in (additive): a registry announce wallet (`transport: 'announce'`)
            // with NO registered adapter is served by a CONFIGURED generic announce
            // adapter, registered under its REGISTRY walletId so its picker entry
            // resolves. Keyed STRICTLY on transport==='announce' — discovery-adapter
            // entries are gated separately and never reach here.
            try {
              const entry = await this.registryClient.getWalletEntry(String(known.walletId));
              if (revision !== this.registryRevision || this.destroyed) return base;
              if (this.adapters.has(known.walletId)) continue;
              if (entry?.adapter?.transport === 'announce') {
                const config = announceConfigFromRegistry(entry);
                const configured = new GenericAnnounceAdapter({
                  announceId: d.id,
                  walletId: known.walletId,
                  name: d.name ?? known.name,
                  icon: d.icon,
                  // An entry may ask for the wallet's own announce channel over the
                  // injected global discovery preferred (see `announceChannel`).
                  provider: (config.announceChannel && this.announceRegistry.get(d.announcementId ?? d.id)?.provider) ||
                    d.provider,
                  config,
                });
                this.installAdapter(configured);
                this.registryManagedIds.add(configured.walletId);
                this.ownedAdapters.add(configured);
                // Restore hardening: if the active session was revived AS-IS (no
                // live probe, because this adapter didn't exist at restore time),
                // re-validate it NOW via the adapter's status() probe — matching
                // bespoke's ctor-time probe. Fires only for the matching wallet,
                // exactly once (flag cleared); guarded so it can't break listing.
                const active = this.activeSession;
                if (active && this.activeSessionNeedsProbe && active.walletId === configured.walletId && configured.restore) {
                  const revision = this.sessionRevision;
                  try {
                    const reprobed = await configured.restore(this.createAdapterContext(), {
                      ...active,
                      encrypted: '',
                    });
                    if (this.destroyed || revision !== this.sessionRevision || this.activeSession !== active) continue;
                    if (reprobed) {
                      this.setActiveSession(reprobed);
                      this.activeSessionNeedsProbe = false;
                      await this.persistSession(reprobed);
                      if (this.destroyed || revision !== this.sessionRevision || this.activeSession !== reprobed) continue;
                      this.emit('session:connected', { type: 'session:connected', session: reprobed, reason: 'restore' });
                    } else {
                      // Wallet disconnected between reloads — clear the stale as-is session.
                      //
                      // `active` is read here, NOT this.activeSession, which is
                      // nulled two lines down. getActiveSession had exactly that
                      // bug and it threw. Note the failure modes differ: this
                      // emit sits inside the catch below, which deliberately
                      // never breaks listWallets, so the same dereference here
                      // would be SILENT — no event, session left stale — rather
                      // than loud. If you copy either shape, know which one you
                      // are inheriting. Covered by
                      // session-expired-reprobe.test.ts, which fails if `active`
                      // is swapped back for this.activeSession.
                      await this.removeSession(active.sessionId);
                      if (this.destroyed || revision !== this.sessionRevision || this.activeSession !== active) continue;
                      this.setActiveSession(null);
                      this.activeSessionNeedsProbe = false;
                      this.emit('session:expired', { type: 'session:expired', sessionId: active.sessionId });
                    }
                  } catch (err) {
                    // Re-probe failed — leave the session as-is; never break listWallets.
                    this.log('warn', 'session:reprobe_failed', 'Restore re-probe failed; leaving session as-is', {
                      error: err instanceof Error ? err.message : String(err),
                    });
                  }
                }
              }
            } catch {
              // Registry lookup failed — leave as-is (the base entry still lists it).
            }
            // Known wallet → its existing entry serves it; no dynamic dup entry.
            //
            // KNOWN OPEN DEFECT — see `docs/open-findings.md` #4. The resolved
            // `d.provider` and `d.id` are dropped here, and the registered
            // adapter re-acquires a provider by its own means. Those means
            // differ: Send listens for announce itself and re-derives the same
            // target (a duplicate wait, otherwise correct), while Nightly and
            // Console read injected globals and never touch the announce
            // channel. So presence can be proven on one channel while connect is
            // attempted on another.
            //
            // The skip itself is RIGHT — removing it reinstates the duplicate
            // picker row #330 fixed. The defect is that nothing hands the
            // resolved provider to the adapter, which needs a contract change.
            // Trigger to watch for: a wallet that announces without injecting
            // appears in the picker and fails to connect.
            continue;
          }

          // Unknown announced wallet → dynamic, target-scoped entry + adapter.
          // An unchanged announcement keeps its adapter, so a re-list neither
          // invalidates its prepared connection nor detaches a live session.
          const previous = this.dynamicAnnounce.get(d.id);
          let adapter: GenericAnnounceAdapter;
          if (previous && previous.provider === d.provider && previous.name === d.name &&
              previous.icon === d.icon && this.adapters.get(previous.adapter.walletId) === previous.adapter) {
            adapter = previous.adapter;
          } else {
            adapter = new GenericAnnounceAdapter({
              announceId: d.id,
              name: d.name,
              icon: d.icon,
              provider: d.provider,
            });
            this.installAdapter(adapter);
            this.ownedAdapters.add(adapter);
            this.dynamicAnnounce.set(d.id, { provider: d.provider, name: d.name, icon: d.icon, adapter });
          }
          entries.push({
            walletId: adapter.walletId,
            name: adapter.name,
            website: '',
            icons: d.icon ? { sm: d.icon, md: d.icon, lg: d.icon } : {},
            capabilities: adapter.getCapabilities(),
            adapter: { packageName: 'announced', versionRange: '*' },
            docs: [],
            networks: [this.config.network || 'devnet'],
            channel: this.config.channel ?? 'stable',
            // It announced itself over CIP-0103 discovery in this browser: an
            // extension that speaks the standard directly ("Detected").
            metadata: { announced: 'true', transport: 'extension' },
            cip0103: { native: true },
          } as WalletInfo);
        }
        if (revision === this.registryRevision) {
          this.announceEntriesCache = entries;
          this.announcedCatalogIds = announcedCatalogIds;
        }
      } catch {
        // Discovery failure must never block listing the registry/adapters.
        if (revision === this.registryRevision) {
          this.announceEntriesCache = [];
          this.announcedCatalogIds = new Set();
        }
      }
    }

    // A catalog wallet found on the page is marked as detected for the picker.
    const announcedIds = this.announcedCatalogIds;
    const marked = announcedIds.size === 0 ? base : base.map((w) => announcedIds.has(String(w.walletId))
      ? { ...w, metadata: { ...w.metadata, announced: 'true' } } : w);
    if (!this.announceEntriesCache?.length) return marked;
    const ids = new Set(marked.map((w) => String(w.walletId)));
    return [
      ...marked,
      ...this.announceEntriesCache.filter((w) => !ids.has(String(w.walletId))),
    ];
  }

  /** Active network-enforcement policy (default 'guard'). */
  private get enforcement(): 'off' | 'guard' | 'strict' {
    return this.config.networkEnforcement ?? 'guard';
  }

  /**
   * Detect a confident network mismatch between the dApp's configured network
   * and the session's (wallet-reported) network. Returns null when they match
   * or the comparison isn't confident (conservative — never a false positive).
   */
  private networkMismatch(session: Session): { expected: string; actual: string } | null {
    return detectNetworkMismatch(this.config.network, session.network);
  }

  /**
   * Guard a transaction-class operation: throw `NetworkMismatchError` when the
   * session is on the wrong network AND the policy enforces it ('guard' |
   * 'strict'). Also protects restored sessions and mid-session network switches.
   */
  private assertNetworkOk(session: Session): void {
    const mm = this.networkMismatch(session);
    if (mm && this.enforcement !== 'off') {
      throw new NetworkMismatchError(mm.expected, mm.actual);
    }
  }

  /**
   * Guard a write (submit, transfer, sign a transaction). On a session whose
   * network was assumed because the wallet reported none, ask the wallet
   * again, as the ledger reader does before a read, and refuse a write it now
   * places on another network. Under 'strict' a write is refused while the
   * network stays unverified: on mainnet when the wallet still names none,
   * on any network when there is no native owner to ask it.
   */
  private async assertWriteNetwork(session: Session): Promise<void> {
    this.assertNetworkOk(session);
    if (session.networkReported !== false || this.enforcement === 'off') return;
    const adapter = this.adapters.get(session.walletId);
    const provider = adapter && nativeOwnerBindings.has(adapter) && this.nativeOwner?.getSession()
      ? this.nativeOwner.getProvider(String(session.walletId)) : null;
    let reading: { network: string; reported: boolean } | undefined;
    if (provider) {
      let status: unknown;
      try { status = await provider.request({ method: 'status' }); } catch { /* Read below as unreported. */ }
      reading = await readWalletNetwork(provider, [record(record(status)?.network)?.networkId], String(this.config.network));
    }
    if (reading?.reported) {
      const mm = detectNetworkMismatch(this.config.network, reading.network);
      if (mm) throw new NetworkMismatchError(mm.expected, mm.actual);
      return;
    }
    // 'strict' never writes on an assumed network it could not ask about (no
    // native owner to reach the wallet), nor on mainnet while the wallet names none.
    if (this.enforcement === 'strict' && (!provider || !detectNetworkMismatch('mainnet', this.config.network))) {
      throw new NetworkMismatchError(toCAIP2Network(this.config.network).networkId, 'unreported');
    }
  }

  /**
   * Connect to a wallet
   */
  async connect(input?: PublicConnectOptions): Promise<Session> {
    // Wallet ids may be plain strings; a WalletId is the same string, branded.
    const options = input as ConnectOptions | undefined;
    if (options?.signal?.aborted) throw new UserRejectedError('connection');
    this.initialize();
    // Refused before anything else changes: a second click must not
    // supersede the connect that is already opening the wallet.
    if (this.nativeOwner?.busy && [...this.connectingAdapters.keys()].some((adapter) => nativeOwnerBindings.has(adapter))) {
      // A refusal of this click only, not a failure: the pending connect goes
      // on, so no `error` event is emitted (apps show those as failures).
      // Callers tell it apart by `details.busy`.
      throw new TransportError('Another wallet connection is still in progress. Finish or close it, then try again.',
        undefined, { phase: 'connect', busy: true, ...(options?.walletId ? { walletId: String(options.walletId) } : {}) });
    }
    this.restorationBlocked = true;
    const attempt = ++this.connectionAttempt;
    const call = ++this.connectCalls;
    ++this.sessionRevision;
    // Track connect attempt
    this.telemetry?.increment?.(METRICS.WALLET_CONNECT_ATTEMPTS);
    // One correlation id for the whole connect operation, threaded through its logs
    // and events so a multi step flow can be traced end to end.
    const correlationId = newCorrelationId();
    this.log('debug', 'connect:start', 'connect', {}, correlationId);

    try {
      // A silent restore probe (a saved session checked again when the picker
      // opened) yields to the click: its result would be discarded anyway.
      this.nativeOwner?.cancelRestore(options?.walletId !== undefined ? String(options.walletId) : undefined);
      if (this.nativeOwner?.busy) await this.waitForNativeOwner(options);
      this.nativeOwner?.assertAvailable();
      // Popup-safe fast-path: a pre-warmed plan for a popup/remote
      // (GenericDiscoveryAdapter) wallet lets us reach adapter.connect() with
      // ZERO awaits, so the wallet's window.open survives the user gesture.
      // `tryFastConnect` is SYNCHRONOUS — when it returns a promise,
      // completeConnect has already invoked adapter.connect() in this call stack.
      const fast = this.tryFastConnect(options, correlationId, attempt);
      if (fast) return await fast;

      // Normal path (every existing wallet — injected/announce — comes here):
      // resolve the plan (the awaited guards) then connect. A registry refresh
      // that lands while the plan is being resolved re-resolves it once
      // instead of failing the click.
      let plan: ConnectPlan;
      try {
        plan = await this.resolveConnectPlan(options);
      } catch (error) {
        if (!(error instanceof ConnectPlanChangedError)) throw error;
        plan = await this.resolveConnectPlan(options);
      }
      return await this.completeConnect(plan, options, correlationId, attempt);
    } catch (err) {
      const timeoutMs = options?.timeoutMs || DEFAULT_CONNECT_TIMEOUT_MS;
      const error = mapUnknownErrorToPartyLayerError(err, {
        phase: 'connect',
        walletId: options?.walletId ? String(options.walletId) : undefined,
        timeoutMs,
      });
      // A superseded attempt is not a failure to show: the newer one decides.
      // Neither is a cancellation followed at once by a newer connect (a hook
      // switching wallets aborts its pending connect, then starts the next).
      const switched = error.code === 'USER_REJECTED' && call !== this.connectCalls;
      if (!isSuperseded(error) && !switched) this.emit('error', { type: 'error', error }, correlationId);
      throw error;
    }
  }

  /**
   * A click that lands while the native owner restores the saved session (on
   * every page load) or disconnects (every wallet switch) waits for it instead
   * of failing with an uncoded error. The wallet window may then open after
   * the gesture: a browser that blocks it reports POPUP_BLOCKED, which the
   * modal retries inside a fresh click. (A second connect while one is
   * already opening the wallet is refused in `connect` before this.)
   */
  private async waitForNativeOwner(options?: ConnectOptions): Promise<void> {
    const owner = this.nativeOwner!;
    const signal = options?.signal;
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        owner.idle(),
        new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(new UserRejectedError('connection'));
          signal?.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * The wallet a `connect()` without a walletId connects to: the first listed
   * wallet that is present on this page (its adapter reports availability
   * `installed`: an extension it found, or a wallet that announced itself).
   * A catalog wallet that is not installed, and a popup, QR or relay wallet
   * the user never chose, are never picked. Without one, the caller must name
   * a wallet (from `listWallets()`) or let the user pick: WALLET_NOT_INSTALLED
   * with `details.reason: 'no_installed_wallet'`.
   */
  private async firstInstalledWallet(wallets: WalletInfo[]): Promise<WalletInfo> {
    for (const wallet of wallets) {
      const adapter = this.adapters.get(wallet.walletId);
      if (!adapter) continue;
      try {
        const detect = await adapter.detectInstalled();
        if (detect.availability ? detect.availability.kind === 'installed' : detect.installed) return wallet;
      } catch {
        // A probe that failed proves nothing either way: not auto-selected.
      }
    }
    throw new WalletNotInstalledError('', 'no_installed_wallet', {
      message: 'No installed wallet. Pass connect({ walletId }) from listWallets(), or show a wallet picker.',
      details: { walletId: undefined, reason: 'no_installed_wallet', candidates: wallets.map((wallet) => String(wallet.walletId)) },
    });
  }

  /**
   * Pre-resolve everything `adapter.connect()` needs WITHOUT calling it: wallet
   * selection, origin-allowlist + capability + install guards, and the adapter
   * context. `prefetchedWallets` (passed during warm-up from `listWallets`)
   * avoids a recursive `listWallets()` call.
   */
  private async resolveConnectPlan(
    options?: ConnectOptions,
    prefetchedWallets?: WalletInfo[],
    background = false,
  ): Promise<ConnectPlan> {
    // Background warm-up reads the cached catalog; it revalidates over the
    // network at most once per cache TTL instead of on every lifecycle change.
    const read = background ? { revalidate: false } : undefined;
    if (options?.walletId && options.allowWallets &&
        !options.allowWallets.includes(options.walletId)) {
      throw new WalletNotFoundError(String(options.walletId));
    }
    // Get available wallets
    const wallets =
      prefetchedWallets ??
      (await this.listWallets({
        requiredCapabilities: options?.requiredCapabilities,
        includeExperimental: true,
      }));
    const revision = this.registryRevision;

    // Filter by allowWallets
    let availableWallets = wallets;
    if (options?.allowWallets) {
      availableWallets = wallets.filter((w) =>
        options.allowWallets!.includes(w.walletId)
      );
    }

    // Select wallet
    let selectedWallet: WalletInfo;
    // A synthesized row can still refer to a real registry entry.
    let fallbackEntry: RegistryWalletEntry | null | undefined;
    if (options?.walletId) {
      const found = availableWallets.find(
        (w) => w.walletId === options.walletId
      );
      if (found) {
        selectedWallet = found;
      } else {
        // Fallback: check if a native CIP-0103 adapter is registered
        const nativeAdapter = this.adapters.get(options.walletId);
        if (nativeAdapter) {
          fallbackEntry = await this.registryClient.getWalletEntry(String(options.walletId), read).catch((error: unknown) => {
            if (error instanceof WalletNotFoundError || this.registryUnreachableForLocalAdapter(error, nativeAdapter)) return null;
            throw error;
          });
          if (fallbackEntry?.supportedNetworks?.length && !this.registryNetworkSupported(fallbackEntry, nativeAdapter)) {
            throw new WalletNotFoundError(`${String(options.walletId)} is unavailable on ${this.config.network}`);
          }
          selectedWallet = {
            walletId: options.walletId,
            name: nativeAdapter.name,
            website: '',
            icons: {},
            capabilities: nativeAdapter.getCapabilities(),
            adapter: { packageName: 'native-cip0103', versionRange: '*' },
            docs: [],
            networks: [this.config.network],
            channel: 'stable' as const,
            metadata: { source: 'native-cip0103' },
          };
        } else {
          // A known discovery-adapter registry entry that was never registered
          // (its provider adapter is app-supplied) → actionable error, distinct
          // from a truly-unknown wallet. Scoped strictly to discovery-adapter.
          const info = await this.unregisteredDiscoveryInfo(options.walletId);
          if (info) {
            throw new AdapterNotRegisteredError(String(options.walletId), info);
          }
          throw new WalletNotFoundError(String(options.walletId));
        }
      }
    } else if (availableWallets.length === 0) {
      throw new WalletNotFoundError(this.runtime.noWalletsMessage ?? 'No wallets available');
    } else {
      selectedWallet = await this.firstInstalledWallet(availableWallets);
    }

    // Get adapter
    const adapter = this.adapters.get(selectedWallet.walletId);
    if (!adapter) {
      const walletId = String(selectedWallet.walletId);
      if (this.announceEnabled) {
        // Registry announce entries are visible before the extension advertises itself.
        const entry = await this.registryClient.getWalletEntry(walletId, read).catch(() => null);
        if (entry?.adapter?.transport === 'announce') {
          throw new WalletNotInstalledError(walletId);
        }
      }
      throw new WalletNotFoundError(walletId);
    }

    try {
      const walletEntry = fallbackEntry === undefined
        ? await this.registryClient.getWalletEntry(String(selectedWallet.walletId), read)
        : fallbackEntry;
      const origins = walletEntry?.originAllowlist;
      if (origins?.length && !origins.includes(this.origin)) {
        throw new OriginNotAllowedError(this.origin, origins);
      }
    } catch (error) {
      // A custom adapter without registry metadata has no registry origin policy.
      if (!(error instanceof WalletNotFoundError) && !this.registryUnreachableForLocalAdapter(error, adapter)) {
        throw error;
      }
    }

    // Check capabilities
    if (options?.requiredCapabilities) {
      capabilityGuard(adapter, options.requiredCapabilities as CapabilityKey[]);
    }

    // Check installation
    await installGuard(adapter);

    // Create adapter context
    const ctx = this.createAdapterContext();
    const plan = {
      selectedWallet,
      adapter,
      ctx,
      registryRevision: Math.min(this.walletRegistryRevision(selectedWallet.walletId), revision),
    };
    this.assertCurrentPlan(plan);

    // Factory-based discovery adapters: inject the registry's networkHosts and
    // pre-resolve the official adapter for the active network DURING this async
    // phase. completeConnect (which the popup-safe fast-path can reach
    // gesture-synchronously) then calls adapter.connect() with NO awaits before
    // window.open. resolveOfficial throws a CLEAR error if the wallet has no
    // host for ctx.network (never a silent wrong-network host).
    if (adapter instanceof GenericDiscoveryAdapter && adapter.usesFactory()) {
      let networkHosts = {};
      try {
        const entry = await this.registryClient.getWalletEntry(
          String(selectedWallet.walletId),
          read,
        );
        networkHosts = entry.adapter?.networkHosts ?? {};
      } catch {
        // Not in the registry — leave empty; resolveOfficial throws a clear,
        // network-named error rather than silently using a wrong host.
      }
      this.assertCurrentPlan(plan);
      adapter.setNetworkHosts(networkHosts);
      adapter.resolveOfficial(ctx.network);
    }
    if (adapter instanceof GenericDiscoveryAdapter || adapter instanceof GenericAnnounceAdapter) {
      await adapter.prepareNativeConnection(ctx.network);
    }

    return plan;
  }

  private assertCurrentPlan(plan: ConnectPlan): void {
    if (!this.isCurrentPlan(plan)) throw new ConnectPlanChangedError();
  }

  /**
   * An application-supplied or built-in adapter does not depend on the
   * registry, so a registry that was never reachable (offline, no cache) must
   * not block it: the picker lists such adapters in that state too. Only an
   * unreachable registry qualifies. A catalog that failed its signature check,
   * or a catalog that loaded, still applies its policy.
   */
  private registryUnreachableForLocalAdapter(error: unknown, adapter: WalletAdapter): boolean {
    if (this.registryManagedIds.has(adapter.walletId) || this.registryClient.getStatus() !== null) return false;
    if (error instanceof RegistryVerificationFailedError || error instanceof RegistrySignatureMissingError) return false;
    const code = (error as { code?: unknown } | null)?.code;
    const unreachable = code === 'REGISTRY_FETCH_FAILED' || error instanceof TypeError ||
      (error instanceof Error && error.name === 'AbortError');
    if (unreachable) {
      this.log('warn', 'registry:unreachable_connect', 'Registry unreachable; connecting a local adapter without registry policy', {
        walletId: String(adapter.walletId),
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return unreachable;
  }

  /**
   * Generate secure entropy, invoke `adapter.connect()` without awaiting the
   * platform RNG path, then build / persist / emit the session. Separated from plan resolution so the
   * popup-safe fast-path can call it gesture-synchronously.
   */
  private async completeConnect(
    plan: ConnectPlan,
    options?: ConnectOptions,
    correlationId: string = newCorrelationId(),
    attempt?: number,
  ): Promise<Session> {
    this.assertCurrentPlan(plan);
    const { adapter } = plan;
    this.connectingAdapters.set(adapter, (this.connectingAdapters.get(adapter) ?? 0) + 1);
    try {
      return await this.performConnect(plan, options, correlationId, attempt);
    } catch (error) {
      // The switch was refused or abandoned after the owner had already ended
      // the previous wallet: report that end as a plain disconnect, not a switch.
      this.flushSwitchedEnd(false);
      throw error;
    } finally {
      const remaining = this.connectingAdapters.get(adapter)! - 1;
      if (remaining > 0) this.connectingAdapters.set(adapter, remaining);
      else this.connectingAdapters.delete(adapter);
      this.retireStaleRegistryAdapters();
      // A superseded or abandoned native connect may still own a wallet.
      this.releaseDetachedNative();
      // Success, refusal, cancellation or a switch: prepare the next click now.
      this.scheduleRewarm();
    }
  }

  private async performConnect(
    plan: ConnectPlan,
    options: ConnectOptions | undefined,
    correlationId: string,
    attempt: number | undefined,
  ): Promise<Session> {
    if (options?.signal?.aborted) throw new UserRejectedError('connection');
    this.nativeOwner?.assertAvailable();
    this.restorationBlocked = true;
    const currentAttempt = attempt ?? ++this.connectionAttempt;
    if (attempt === undefined) ++this.sessionRevision;
    if (this.destroyed || currentAttempt !== this.connectionAttempt) throw connectionSuperseded();
    const { selectedWallet, adapter, ctx } = plan;
    // Entropy must succeed before wallet calls/release. Do not await the normal
    // platform path: a prepared browser connect must retain its user gesture.
    const entropy = createSecureSessionId(this.crypto);
    const sessionId = typeof entropy === 'string' ? entropy : await entropy;
    if (options?.signal?.aborted) throw new UserRejectedError('connection');
    if (this.destroyed || currentAttempt !== this.connectionAttempt) throw connectionSuperseded();
    // Nothing of the previous wallet runs before the new wallet is asked: the
    // previous session stays connected until this one is established, so a
    // refused or dismissed switch leaves the user connected (see finishSwitch).

    // Connect
    const timeoutMs = options?.timeoutMs || DEFAULT_CONNECT_TIMEOUT_MS;

    // `Promise.race` does not cancel the loser: when the deadline won, the
    // adapter's connect kept running and its popup / QR overlay / WebSocket
    // stayed live, so a "timed out" connect could still complete later against
    // a caller that had already given up. The signal is how an adapter learns
    // the race is over; adapters that ignore it are no worse off than before.
    // disconnect() and destroy() abort it through the same controller.
    // A newer connect to another wallet ends the older attempts too, so their
    // QR code, popup or extension prompt does not stay open beside this one.
    // An attempt on the same adapter is left alone: the wallet may be serving
    // both from one prompt.
    for (const other of [...this.connectAborts]) {
      if (this.connectAbortAdapters.get(other) === adapter) continue;
      this.connectAborts.delete(other);
      other.abort();
    }
    const abort = new AbortController();
    this.connectAborts.add(abort);
    this.connectAbortAdapters.set(abort, adapter);
    let connectPromise: Promise<AdapterConnectResult>;
    try {
      connectPromise = adapter.connect(ctx, {
        timeoutMs,
        signal: abort.signal,
        partyId: undefined,
        preferInstalled: options?.preferInstalled,
        onDisplayUri: options?.onDisplayUri,
      });
    } catch (error) {
      this.connectAborts.delete(abort);
      throw error;
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let cancel: (() => void) | undefined;
    let superseded: (() => void) | undefined;
    const interrupted = new Promise<never>((_, reject) => {
      // Reject before aborting: the abort listener below would otherwise
      // report a cancellation or a timeout as a superseded connection.
      cancel = () => {
        reject(new UserRejectedError('connection'));
        abort.abort();
      };
      superseded = () => reject(connectionSuperseded());
      abort.signal.addEventListener('abort', superseded, { once: true });
      if (options?.signal?.aborted) cancel();
      else options?.signal?.addEventListener('abort', cancel, { once: true });
      timeoutHandle = setTimeout(() => {
        reject(new Error(`Connection timed out after ${timeoutMs}ms - user did not complete wallet connection`));
        abort.abort();
      }, timeoutMs);
    });

    let result: AdapterConnectResult;
    try {
      result = await Promise.race([connectPromise, interrupted]);
    } catch (error) {
      // Rethrow at once. Preparing the next click (including a native owner
      // that this attempt released) runs in the background and can never hold
      // this rejection; it starts again once the abandoned wallet call settles.
      void connectPromise.then(
        (late) => this.releaseAbandonedConnection(adapter, selectedWallet.walletId, late),
        () => {},
      ).finally(() => this.scheduleRewarm());
      throw error;
    } finally {
      // Always clear the timer: on the success path it would otherwise fire
      // later and abort a live session's adapter.
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
      if (cancel) options?.signal?.removeEventListener('abort', cancel);
      if (superseded) abort.signal.removeEventListener('abort', superseded);
      this.connectAborts.delete(abort);
    }
    if (this.destroyed || currentAttempt !== this.connectionAttempt) {
      this.releaseAbandonedConnection(adapter, selectedWallet.walletId, result, 1);
      throw connectionSuperseded();
    }

    // Create session
    const session: Session = {
      sessionId,
      walletId: selectedWallet.walletId,
      partyId: result.partyId,
      // The wallet's reported network (adapters that read the live wallet —
      // e.g. Console via getActiveNetwork — surface the actual network here;
      // echo-only adapters report ctx.network === config.network). Used for
      // mismatch detection; falls back to the configured network.
      network: (result.session.network ?? this.config.network) as NetworkId,
      createdAt: Date.now(),
      expiresAt: result.session.expiresAt,
      origin: this.origin,
      capabilitiesSnapshot: result.capabilities,
      metadata: result.session.metadata as Record<string, string> | undefined,
      // Fund-safety passthrough: the wallet's payout-preapproval signal, if the
      // adapter surfaced it at connect. Optional; absent when not reported.
      hasPreapproval: result.session.hasPreapproval,
      ...(result.session.networkReported === false ? { networkReported: false } : {}),
      utilityPreapprovalAdmins: result.session.utilityPreapprovalAdmins,
    };

    // Network-mismatch detection: the wallet connected on a different network
    // than the dApp is configured for. Always detected + flagged + emitted;
    // 'strict' blocks the connect, 'guard'/'off' let it proceed.
    const mismatch = this.networkMismatch(session);
    if (mismatch) {
      session.networkMismatch = mismatch;
      this.emit('session:networkMismatch', {
        type: 'session:networkMismatch',
        sessionId: session.sessionId,
        expected: mismatch.expected,
        actual: mismatch.actual,
        enforced: this.enforcement !== 'off',
      }, correlationId);
      if (this.enforcement === 'strict') {
        if (nativeOwnerBindings.has(adapter)) await this.nativeOwner?.disconnect();
        // The wallet approved a connection nobody will use: end it on the
        // wallet's side too, or the next connect may silently reuse it.
        else this.releaseAbandonedConnection(adapter, selectedWallet.walletId, result, 1);
        throw new NetworkMismatchError(mismatch.expected, mismatch.actual);
      }
    }
    // 'strict' on mainnet does not take an assumed network on trust: a wallet
    // that did not report one could be on any network.
    if (this.enforcement === 'strict' && session.networkReported === false &&
        !detectNetworkMismatch('mainnet', this.config.network)) {
      if (nativeOwnerBindings.has(adapter)) await this.nativeOwner?.disconnect();
      else this.releaseAbandonedConnection(adapter, selectedWallet.walletId, result, 1);
      throw new NetworkMismatchError(toCAIP2Network(this.config.network).networkId, 'unreported');
    }

    // The new wallet is connected: only now end the previous session.
    this.finishSwitch(adapter);
    this.flushSwitchedEnd(true);

    // Publish the live identity before persistence, so another read cannot start
    // restoring the old disk snapshot while this connection is being saved.
    ++this.sessionRevision;
    this.setActiveSession(session);
    this.restorationBlocked = false;
    this.activeSessionNeedsProbe = false; // fresh connect — no restore re-probe needed
    await this.persistSession(session);
    if (this.destroyed || currentAttempt !== this.connectionAttempt || this.activeSession !== session) {
      throw connectionSuperseded();
    }

    // Update registry status (may have changed during fetch)
    this.updateRegistryStatus();

    // Track successful connection
    this.telemetry?.increment?.(METRICS.WALLET_CONNECT_SUCCESS);
    this.telemetry?.increment?.(METRICS.SESSIONS_CREATED);

    // Emit event
    this.emit('session:connected', {
      type: 'session:connected',
      session,
      reason: 'connect',
    }, correlationId);

    return session;
  }

  /**
   * End the previous session after a different connection succeeded. It emits
   * `session:disconnected` for it and asks its adapter to disconnect without
   * waiting (errors are logged). A native-owned previous wallet is ended by the
   * owner itself: on a native-to-native switch the owner already did so when
   * the new wallet connected; for a switch to a proprietary integration it is
   * released here.
   */
  private finishSwitch(next: WalletAdapter): void {
    const previous = this.activeSession;
    if (!previous) return;
    const previousAdapter = this.adapters.get(previous.walletId);
    if (previousAdapter && nativeOwnerBindings.has(previousAdapter) && this.nativeOwner?.getSession()) {
      if (!nativeOwnerBindings.has(next)) {
        try {
          // Emits session:disconnected for the previous session through onNativeIdentityChanged.
          this.nativeOwner.release();
        } catch (error) {
          // The owner is busy (restore, probe or another native connect).
          // Release it once that settles, unless its wallet is active again.
          this.log('warn', 'session:switch_release_failed', 'Previous wallet could not be released yet', {
            walletId: String(previous.walletId),
            error: error instanceof Error ? error.message : String(error),
          });
          this.releaseDetachedNative();
        }
      }
      if (this.activeSession !== previous) return;
    }
    ++this.sessionRevision;
    this.setActiveSession(null);
    // Queue the previous wallet's disconnect before anyone hears about the
    // switch: a listener may retire that adapter, and its dispose must wait.
    if (previousAdapter && previousAdapter !== next && !nativeOwnerBindings.has(previousAdapter) &&
        !this.disconnecting.has(previous)) {
      this.disconnecting.add(previous);
      let sent!: () => void;
      const queued = new Promise<void>((resolve) => { sent = resolve; });
      this.queuedDisconnects.set(previousAdapter, queued);
      void Promise.resolve()
        .then(() => {
          try {
            return previousAdapter.disconnect(this.createAdapterContext(), previous);
          } finally {
            if (this.queuedDisconnects.get(previousAdapter) === queued) this.queuedDisconnects.delete(previousAdapter);
            sent();
          }
        })
        .catch((error: unknown) => {
          this.log('warn', 'session:switch_disconnect_failed', 'Previous wallet did not disconnect cleanly', {
            walletId: String(previous.walletId),
            error: error instanceof Error ? error.message : String(error),
          });
        });
    }
    this.emit('session:disconnected', { type: 'session:disconnected', sessionId: previous.sessionId, reason: 'switched' });
  }

  /**
   * Release the native owner's wallet once the owner is idle, whenever that
   * wallet is not the active session's. A connect or restore still running may
   * be about to publish it, so the check waits for those too (each re-runs it
   * when it ends). Coalesced: one run at a time.
   */
  private releaseDetachedNative(): void {
    const owner = this.nativeOwner;
    if (!owner || this.destroyed) return;
    if (this.nativeReconcile) {
      this.nativeReconcileAgain = true;
      return;
    }
    const task = (async () => {
      do {
        this.nativeReconcileAgain = false;
        await owner.idle();
        if (this.destroyed || this.restoreTask) return;
        for (const adapter of this.connectingAdapters.keys()) {
          if (nativeOwnerBindings.has(adapter)) return;
        }
        if (owner.busy) {
          this.nativeReconcileAgain = true;
          continue;
        }
        const held = owner.getSession();
        const active = this.activeSession;
        const activeAdapter = active ? this.adapters.get(active.walletId) : undefined;
        if (!held || (active && String(active.walletId) === held.id &&
            activeAdapter !== undefined && nativeOwnerBindings.has(activeAdapter))) continue;
        try {
          owner.release();
          this.log('debug', 'session:native_released', 'Released a native wallet that is not the active session', {
            walletId: held.id,
          });
        } catch (error) {
          // Retry only while the owner is busy; any other failure would repeat.
          if (owner.busy) {
            this.nativeReconcileAgain = true;
          } else {
            this.log('warn', 'session:native_release_failed', 'Unused native wallet could not be released', {
              walletId: held.id,
              error: error instanceof Error ? error.message : String(error),
            });
            return;
          }
        }
      } while (this.nativeReconcileAgain && !this.destroyed);
    })();
    this.nativeReconcile = task;
    const clear = () => { if (this.nativeReconcile === task) this.nativeReconcile = null; };
    void task.then(clear, clear);
  }

  /**
   * A wallet approved a connection after PartyLayer gave up on it (timeout,
   * cancellation, disconnect or a newer attempt). Disconnect that orphaned
   * wallet-side session, unless the adapter is in use again. Native-owned
   * adapters are cleaned up by the owner.
   */
  private releaseAbandonedConnection(
    adapter: WalletAdapter,
    walletId: WalletId,
    result: AdapterConnectResult,
    ownAttempts = 0,
  ): void {
    if (nativeOwnerBindings.has(adapter)) {
      // The owner committed a wallet nobody will publish.
      this.releaseDetachedNative();
      return;
    }
    if (this.destroyed || (this.connectingAdapters.get(adapter) ?? 0) > ownAttempts ||
        this.activeSession?.walletId === walletId) return;
    const orphan = {
      sessionId: 'abandoned' as SessionId,
      walletId,
      partyId: result.partyId,
      network: (result.session.network ?? this.config.network) as NetworkId,
      createdAt: Date.now(),
      origin: this.origin,
      capabilitiesSnapshot: result.capabilities,
    } as Session;
    void Promise.resolve()
      .then(() => adapter.disconnect(this.createAdapterContext(), orphan))
      .catch(() => { /* best effort */ });
  }

  /**
   * PUBLIC popup-safe primitive: pre-resolve a connect plan ahead of the user
   * gesture; the returned `connect()` invokes `adapter.connect()` as its first
   * statement (no await precedes it) so a popup/remote wallet's `window.open`
   * survives the gesture. For consumers driving such a wallet outside the modal
   * (the modal gets this for free via the `listWallets` warm-up + `connect()`).
   * The returned `connect()` can be called again after a disconnect or a
   * wallet switch: once the wallet's prepared connection was released it
   * connects through `client.connect`, which prepares it again. After a
   * registry change to the wallet's configuration it refuses; prepare again.
   */
  async prepareConnect(
    input?: PublicConnectOptions,
  ): Promise<{ walletId: WalletId; connect: (o?: PublicConnectOptions) => Promise<Session> }> {
    const options = input as ConnectOptions | undefined;
    const plan = await this.resolveConnectPlan(options);
    return {
      walletId: plan.selectedWallet.walletId,
      connect: async (overrides?: PublicConnectOptions) => {
        const walletId = plan.selectedWallet.walletId;
        const next: ConnectOptions = { ...options, ...(overrides as ConnectOptions | undefined) };
        if ((next.walletId && next.walletId !== walletId) ||
            (next.allowWallets && !next.allowWallets.includes(walletId))) {
          throw new WalletNotFoundError(String(walletId));
        }
        if (next.requiredCapabilities) {
          capabilityGuard(plan.adapter, next.requiredCapabilities as CapabilityKey[]);
        }
        // A disconnect, a wallet switch or a committed failure releases the
        // native client the plan was prepared with. Connect again through the
        // normal path, which prepares it again, instead of failing every later
        // use. (A plan whose wallet configuration changed still refuses.)
        if (this.isCurrentPlan(plan) && !this.isPlanReady(plan)) {
          return this.connect({ ...next, walletId });
        }
        try {
          return await this.completeConnect(plan, next);
        } catch (err) {
          const error = mapUnknownErrorToPartyLayerError(err, {
            phase: 'connect',
            walletId: String(walletId),
            timeoutMs: next.timeoutMs || DEFAULT_CONNECT_TIMEOUT_MS,
          });
          this.emit('error', { type: 'error', error });
          throw error;
        }
      },
    };
  }

  /**
   * Prepare every popup/remote wallet so that the next `connect()` click opens
   * the wallet window synchronously, inside the user gesture (Safari blocks a
   * popup opened after an await). Call it when a wallet picker opens;
   * PartyLayer's WalletModal does. The client also re-prepares in the
   * background after every connect, failure, disconnect and wallet switch, so
   * this is only needed before the first click. Safe to call repeatedly; never
   * throws (listing errors are reported by `listWallets()` itself).
   */
  prewarm(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    // After the first listing, warming reuses that list and only prepares what
    // is missing: no registry request, no discovery round, no events.
    if (this.lastListedWallets) {
      this.scheduleRewarm();
      return this.rewarmTask ?? Promise.resolve();
    }
    this.prewarmTask ??= this.listWallets().then(() => {}, () => {
      /* The picker's own listWallets() call reports registry failures. */
    }).finally(() => { this.prewarmTask = null; });
    return this.prewarmTask;
  }
  private prewarmTask: Promise<void> | null = null;

  /**
   * Re-prepare connect plans in the background. Coalesced: at most one run at a
   * time, followed by one more if something changed during it. `relist` reloads
   * the catalog first (after a registry edit replaced managed adapters).
   */
  private scheduleRewarm(relist = false): void {
    if (this.destroyed) return;
    if (relist) this.rewarmRelist = true;
    if (this.rewarmTask) {
      this.rewarmAgain = true;
      return;
    }
    const task = (async () => {
      // Coalesced: changes in this turn share this run; changes during it
      // share one more (rewarmAgain). Not a timer, so a click right after a
      // failure still finds the wallet prepared.
      await Promise.resolve();
      do {
        this.rewarmAgain = false;
        if (this.destroyed) return;
        const wallets = this.lastListedWallets;
        if (this.rewarmRelist && wallets) {
          this.rewarmRelist = false;
          await this.listWallets().catch(() => { /* listing reports its own failures */ });
        } else if (wallets) {
          await this.warmDiscoveryPlans(wallets, this.registryRevision);
        }
      } while (this.rewarmAgain && !this.destroyed);
    })().catch(() => { /* best effort: a cold plan falls back to the normal path */ });
    this.rewarmTask = task;
    void task.finally(() => {
      if (this.rewarmTask === task) this.rewarmTask = null;
    });
  }

  /**
   * Background warm-up of connect plans for popup/remote
   * (`GenericDiscoveryAdapter`) wallets. Popup-free — `resolveConnectPlan` only
   * runs read/guard probes. Skips already-warm entries; never throws.
   */
  private async warmDiscoveryPlans(wallets: WalletInfo[], revision: number): Promise<void> {
    // Wallets are prepared in parallel: one slow probe must not hold the rest.
    await Promise.all([...this.adapters].map(async ([walletId, adapter]) => {
      if (this.destroyed || revision !== this.registryRevision) return;
      if (!(adapter instanceof GenericDiscoveryAdapter || adapter instanceof GenericAnnounceAdapter)) return;
      const existing = this.warmPlans.get(walletId);
      if (existing && this.isCurrentPlan(existing)) {
        if (this.isPlanReady(existing)) return;
        // Only the native owner was released (disconnect, failure, switch).
        try {
          await adapter.prepareNativeConnection(existing.ctx.network);
        } catch {
          // best-effort; the click falls back to the normal path.
        }
        return;
      }
      if (existing) this.warmPlans.delete(walletId);
      try {
        const plan = await this.resolveConnectPlan({ walletId }, wallets, true);
        if (revision === this.registryRevision && this.isCurrentPlan(plan)) this.warmPlans.set(walletId, plan);
      } catch {
        // best-effort; a failed warm-up just falls back to the normal path.
      }
    }));
  }

  /**
   * SYNCHRONOUS fast-path: if a fresh warm plan exists for a popup/remote wallet
   * — and `options` carries no plan-affecting guards — consume it and START
   * `completeConnect` immediately, reaching `adapter.connect()` with no awaits.
   * Returns the in-flight Session promise, or null to fall back to the normal
   * path (e.g. cold cache, or a non-discovery wallet).
   */
  private tryFastConnect(options?: ConnectOptions, correlationId?: string, attempt?: number): Promise<Session> | null {
    const walletId = options?.walletId;
    if (!walletId) return null;
    // Checked synchronously, exactly as the normal path and
    // `prepareConnect().connect` do, so these options keep the fast path: a
    // custom picker that passes them still opens the wallet inside the click.
    if (options?.allowWallets && !options.allowWallets.includes(walletId)) {
      throw new WalletNotFoundError(String(walletId));
    }
    const plan = this.warmPlans.get(walletId);
    if (!plan) return null;
    if (!this.isCurrentPlan(plan)) {
      // Replaced adapter or changed wallet configuration: re-resolve on the
      // normal path instead of failing the click.
      this.warmPlans.delete(walletId);
      this.scheduleRewarm();
      return null;
    }
    if (!this.isPlanReady(plan)) {
      this.scheduleRewarm();
      return null;
    }
    if (options?.requiredCapabilities) {
      capabilityGuard(plan.adapter, options.requiredCapabilities as CapabilityKey[]);
    }
    // Used plans are replaced in the background once this attempt settles.
    this.warmPlans.delete(walletId);
    return this.completeConnect(plan, options, correlationId, attempt);
  }

  /**
   * Disconnect from wallet
   */
  async disconnect(): Promise<void> {
    return this.endSession();
  }

  /**
   * End the active session: the app's disconnect, or `expired` when the
   * session's own deadline passed. The wallet's revoke is best effort: a wallet
   * that cannot be reached never keeps the user logged in. An expiry ends once,
   * however many readers noticed it, and is reported only as `session:expired`.
   */
  private endSession(expired?: Session): Promise<void> {
    if (!expired) return this.endSessionNow();
    let ending = this.expiries.get(expired);
    if (!ending) {
      ending = this.activeSession === expired ? this.endSessionNow(expired) : Promise.resolve();
      this.expiries.set(expired, ending);
    }
    return ending;
  }

  private async endSessionNow(expired?: Session): Promise<void> {
    this.restorationBlocked = true;
    this.deferredRestore = null;
    this.abortConnects();
    ++this.sessionRevision;
    ++this.connectionAttempt;
    const session = this.activeSession;
    if (!session) {
      try {
        // The owner ends its connection even when the wallet's revoke fails.
        if (this.nativeOwner?.busy) await this.nativeOwner.disconnect().catch((error: unknown) => {
          this.log('warn', 'wallet:revoke_failed', 'The wallet could not revoke its session on disconnect', {
            error: String(error),
          });
        });
        await this.removeSession();
      } finally {
        this.scheduleRewarm();
      }
      return;
    }

    try {
      const adapter = this.adapters.get(session.walletId);
      // A submit or sign still waiting on the extension ends now, as outcome
      // unknown (the extension had it), instead of holding the caller forever.
      abortAnnounceRequests(adapter, 'The session was disconnected before the wallet answered');
      if (adapter && !this.disconnecting.has(session)) {
        this.disconnecting.add(session);
        const ctx = this.createAdapterContext();
        try {
          await adapter.disconnect(ctx, session);
        } catch (error) {
          // The wallet could not revoke its session (unreachable, already
          // gone): the session still ends here.
          this.log('warn', 'wallet:revoke_failed', 'The wallet could not revoke its session on disconnect', {
            walletId: String(session.walletId),
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // Only a newer session may keep this one from ending. A connect that
      // started meanwhile and then failed must not leave this dead session active.
      if (this.activeSession !== session) return;
      ++this.sessionRevision;
      this.setActiveSession(null);
      const sessionId = session.sessionId;
      await this.removeSession(sessionId, true);

      if (expired) {
        this.emit('session:expired', { type: 'session:expired', sessionId });
      } else {
        // `disconnect`: the application ended the session, which a session
        // store tells apart from the wallet dropping it (no reconnect; other
        // tabs are told).
        this.emit('session:disconnected', {
          type: 'session:disconnected',
          sessionId,
          reason: 'disconnect',
        });
      }
    } finally {
      this.disconnecting.delete(session);
      this.scheduleRewarm();
    }
  }

  /** Abort every in-flight adapter connect (disconnect, destroy). */
  private abortConnects(): void {
    for (const abort of [...this.connectAborts]) abort.abort();
    this.connectAborts.clear();
  }

  /**
   * Get active session
   */
  async getActiveSession(): Promise<Session | null> {
    if (this.destroyed) return null;
    this.initialize();
    if (this.activeSession) {
      const adapter = this.adapters.get(this.activeSession.walletId);
      if (adapter && nativeOwnerBindings.has(adapter) &&
          this.nativeOwner?.getSession()?.id !== String(this.activeSession.walletId)) {
        this.onNativeIdentityChanged(String(this.activeSession.walletId), null);
        return null;
      }
      // Check expiration
      if (this.activeSession.expiresAt && Date.now() >= this.activeSession.expiresAt) {
        await this.endSession(this.activeSession);
        return null;
      }
      return this.activeSession;
    }

    // Try to restore from storage. A saved session the wallet could not be
    // asked about is checked again on its own triggers, not on every read.
    if (this.deferredRestore) return null;
    return this.restoreSession();
  }

  /**
   * Sign a message
   */
  async signMessage(params: SignMessageParams, options?: SessionCallOptions): Promise<SignedMessage> {
    const session = await this.getActiveSession();
    if (!session) {
      throw noActiveSession();
    }
    this.assertExpectedSession(session, options);

    const adapter = this.adapters.get(session.walletId);
    if (!adapter || !adapter.signMessage) {
      throw new CapabilityNotSupportedError(
        session.walletId,
        'signMessage'
      );
    }

    try {
      this.assertNetworkOk(session);
      const ctx = this.createAdapterContext();
      const result = await adapter.signMessage(ctx, session, params);
      if (nativeOwnerBindings.has(adapter)) {
        await this.nativeOwner!.validateIdentity(String(session.walletId), session.partyId, session.network);
      }
      this.assertExpectedSession(this.activeSession, options);
      // A CIP-0103 signature names no account. A signature that arrives after
      // the session it was asked for ended (an account switch the wallet
      // reported, a reconnect) may be another account's: refused, whether or
      // not the caller pinned the session.
      if (this.activeSession?.sessionId !== session.sessionId) {
        throw new SessionExpiredError(String(session.sessionId));
      }
      return normalizeSignedMessage(result, session, params);
    } catch (err) {
      const error = mapUnknownErrorToPartyLayerError(err, {
        phase: 'signMessage',
        walletId: String(session.walletId),
      });
      this.emit('error', { type: 'error', error });
      this.expireOnWalletRefusal(session, err, error);
      throw error;
    }
  }

  /**
   * Sign a transaction
   */
  async signTransaction(params: SignTransactionParams): Promise<SignedTransaction> {
    this.forgetTx(text(record(params?.tx)?.commandId));
    const session = await this.getActiveSession();
    if (!session) {
      throw noActiveSession();
    }

    const adapter = this.adapters.get(session.walletId);
    if (!adapter || !adapter.signTransaction) {
      throw new CapabilityNotSupportedError(
        session.walletId,
        'signTransaction'
      );
    }

    const correlationId = newCorrelationId();
    this.log('debug', 'signTransaction:start', 'signTransaction', {}, correlationId);
    try {
      await this.assertWriteNetwork(session);
      const ctx = this.createAdapterContext();
      const result = await adapter.signTransaction(ctx, session, params);

      // Emit transaction status
      const signedCommandId = text((result as { commandId?: unknown }).commandId);
      if (this.shouldReportTx(signedCommandId, 'pending')) this.emit('tx:status', {
        type: 'tx:status',
        sessionId: session.sessionId,
        txId: result.transactionHash,
        status: 'pending',
        ...(signedCommandId ? { commandId: signedCommandId } : {}),
        raw: result.signedTx,
      }, correlationId);

      return result;
    } catch (err) {
      const error = mapUnknownErrorToPartyLayerError(err, {
        phase: 'signTransaction',
        walletId: String(session.walletId),
      });
      this.emit('error', { type: 'error', error }, correlationId);
      this.expireOnWalletRefusal(session, err, error);
      throw error;
    }
  }

  /**
   * Submit a transaction
   */
  async submitTransaction(params: SubmitTransactionParams, options?: SessionCallOptions): Promise<TxReceipt> {
    const submittedCommandId = submittedCommandIdOf(params);
    const requestCommandId = text(options?.requestCommandId);
    const dispatchId = submittedCommandId ?? requestCommandId;
    // A command id whose earlier submission is still waiting is refused before
    // anything changes: its earlier call may still commit.
    const anonymous = dispatchId ? undefined : contentKey('submit', record(params) && Object.prototype.hasOwnProperty.call(params, 'signedTx') ? params.signedTx : params);
    try {
      this.dispatchedCommands.assertNotInFlight(dispatchId, this.activeSession ? String(this.activeSession.walletId) : undefined);
      this.assertNotAnonymousInFlight(anonymous);
    } catch (error) {
      this.emit('error', { type: 'error', error: error as PartyLayerError });
      throw error;
    }
    if (anonymous) this.anonymousInflight.add(anonymous);
    try {
      return await this.submitTransactionOnce(params, options, submittedCommandId, requestCommandId, dispatchId);
    } finally {
      if (anonymous) this.anonymousInflight.delete(anonymous);
    }
  }

  /**
   * Refuse a submission identical to one without a command id that is still
   * waiting for the wallet: the first may commit, and nothing could tell the
   * two apart afterwards.
   */
  private assertNotAnonymousInFlight(key: string | undefined): void {
    if (!key || !this.anonymousInflight.has(key)) return;
    throw new SubmissionOutcomeUnknownError(
      'An identical request is still waiting for the wallet and may commit; wait for its result instead of sending it again.',
      { ...(this.activeSession ? { walletId: String(this.activeSession.walletId) } : {}), reason: 'identical_request_in_flight' },
    );
  }

  private async submitTransactionOnce(
    params: SubmitTransactionParams,
    options: SessionCallOptions | undefined,
    submittedCommandId: string | undefined,
    requestCommandId: string | undefined,
    dispatchId: string | undefined,
  ): Promise<TxReceipt> {
    this.forgetTx(submittedCommandId, requestCommandId);
    const session = await this.getActiveSession();
    if (!session) {
      throw noActiveSession();
    }
    // Checked before the wallet is asked only. Once the wallet accepted the
    // submission its receipt is returned whatever happens to the session.
    this.assertExpectedSession(session, options);

    const adapter = this.adapters.get(session.walletId);
    if (!adapter || !adapter.submitTransaction) {
      throw new CapabilityNotSupportedError(
        session.walletId,
        'submitTransaction'
      );
    }

    const correlationId = newCorrelationId();
    this.log('debug', 'submitTransaction:start', 'submitTransaction', {}, correlationId);
    let dispatch: CommandDispatch | undefined;
    /** Set when the wallet chooses the command id (see UnboundCalls). */
    let unbound: ReturnType<UnboundCalls['begin']> | undefined;
    /** The adapter was asked: from here an error without a verdict is an unknown outcome. */
    let handedOver = false;
    try {
      await this.assertWriteNetwork(session);
      const ctx = this.createAdapterContext();
      // Recorded just before the wallet is asked; refuses an id still in flight.
      dispatch = this.dispatchedCommands.begin(dispatchId, String(session.walletId), String(session.sessionId));
      if (!submittedCommandId) unbound = this.unboundCalls.begin(String(session.sessionId));
      handedOver = true;
      // The receipt is checked against the command id this call submitted, so
      // a receipt for another command is never reported as this one's.
      const result = enforceReceipt(
        await adapter.submitTransaction(ctx, session, params),
        String(session.walletId),
        submittedCommandId,
      );
      dispatch?.accepted(resultIsVerdict(result));
      this.reportSubmitReceipt(session.sessionId, result, { submittedCommandId, requestCommandId }, correlationId);
      return result;
    } catch (err) {
      let error = mapUnknownErrorToPartyLayerError(err, {
        phase: 'submitTransaction',
        walletId: String(session.walletId),
      });
      const walletAnswer = error;
      // Once the wallet was asked, a timeout, transport or internal error with
      // no verdict of its own proves nothing about the ledger.
      if (handedOver) error = unknownAfterDispatch(error, err, String(session.walletId), submittedCommandId);
      // A definite refusal of a command id this client already submitted, or
      // one after the wallet reported the command signed or committed, says
      // nothing about the ledger: unknown, never a failure.
      if (unbound) error = unbound.failed(error, err, String(session.walletId));
      if (dispatch) error = dispatch.failed(error, err);
      this.reportSubmitFailure(session.sessionId, error, err, { submittedCommandId, requestCommandId }, correlationId);
      this.emit('error', { type: 'error', error }, correlationId);
      if (handedOver) this.expireOnWalletRefusal(session, err, walletAnswer);
      throw error;
    } finally {
      unbound?.end();
    }
  }

  /**
   * The `tx:status` a submission's receipt proves. A receipt that names a real
   * Canton update id proves the command committed; anything less is only an
   * acknowledgement. Only that id is ever reported as txId / updateId.
   *
   * The command id that keeps the report single is the receipt's, else the
   * one this call submitted, else the caller's `requestCommandId`: a wallet
   * that already pushed a terminal status for the command (Console reports
   * `executed` before returning `{ submittedAt }`) is never followed by
   * `submitted`.
   */
  private reportSubmitReceipt(
    sessionId: SessionId,
    result: TxReceipt,
    ids: { submittedCommandId?: string; requestCommandId?: string },
    correlationId?: string,
    raw: unknown = result,
  ): void {
    const commandId = text(result.commandId) ?? ids.submittedCommandId;
    const updateId = ledgerUpdateId(result.updateId, commandId);
    const status = updateId ? 'committed' : 'submitted';
    if (!this.shouldReportTx(commandId ?? ids.requestCommandId, status)) return;
    this.emit('tx:status', {
      type: 'tx:status',
      sessionId,
      ...(updateId ? { txId: updateId as TxReceipt['transactionHash'] } : {}),
      status,
      ...(commandId ? { commandId } : {}),
      ...(updateId ? { updateId } : {}),
      ...(ids.requestCommandId ? { requestCommandId: ids.requestCommandId } : {}),
      raw,
    }, correlationId);
  }

  /**
   * `tx:status` for a `prepareExecute` / `prepareExecuteAndWait` that
   * `asProvider()` sends straight to a native wallet (Vala, Walley, Cauri,
   * Supanova, OneSwap, remote wallets, announced extensions). Reported by the
   * same rules as `client.submitTransaction`, so an app that waits on
   * `tx:status` gets an answer whichever surface it submitted through. Only
   * reports; never retries or resubmits.
   */
  private beginNativeSubmission(params: unknown): NativeSubmissionReport | undefined {
    const session = this.activeSession;
    if (!session || this.destroyed) return undefined;
    const sessionId = session.sessionId;
    const walletId = String(session.walletId);
    const submittedCommandId = text(record(params)?.commandId);
    // Refuses a command id still in flight, or an identical submission without
    // one, before anything is sent (thrown as SUBMISSION_OUTCOME_UNKNOWN, -32002).
    const anonymous = submittedCommandId ? undefined : contentKey('submit', params);
    this.assertNotAnonymousInFlight(anonymous);
    const dispatch = this.dispatchedCommands.begin(submittedCommandId, walletId, String(sessionId));
    if (anonymous) this.anonymousInflight.add(anonymous);
    const unbound = submittedCommandId ? undefined : this.unboundCalls.begin(String(sessionId));
    const releaseAnonymous = () => { if (anonymous) this.anonymousInflight.delete(anonymous); unbound?.end(); };
    this.forgetTx(submittedCommandId);
    // The bridge holds a failure the wallet pushes for this command until the
    // call answers, exactly as for its own submit calls (see InflightCommands).
    const adapter = this.adapters.get(session.walletId);
    const settleInflight = (adapter && bridgeInflight.get(adapter)?.begin(submittedCommandId)) || (() => {});
    const correlationId = newCorrelationId();
    const ids = { submittedCommandId };
    const failed = (err: unknown): unknown => {
      releaseAnonymous();
      const code = record(err)?.code;
      let error = err instanceof PartyLayerError ? err
        : isTransactionRejected(err)
          ? transactionRejected(err, { walletId, ...(submittedCommandId ? { commandId: submittedCommandId } : {}) })
          : code === 4001 ? new UserRejectedError('submitTransaction', { walletId })
            : mapUnknownErrorToPartyLayerError(err, { phase: 'submitTransaction', walletId });
      // Settled while the dispatch is still recorded in flight (see the
      // txStatus subscription).
      settleInflight(errorIsVerdict(error));
      // The wallet was asked: an error without a verdict is an unknown outcome
      // (-32002 on asProvider), as on client.submitTransaction. A definite
      // refusal of a command id this client already submitted, or one after
      // the wallet reported the command signed or committed, is unknown too.
      let surfaced = unknownAfterDispatch(error, err, walletId, submittedCommandId);
      if (unbound) surfaced = unbound.failed(surfaced, err, walletId);
      if (dispatch) surfaced = dispatch.failed(surfaced, err);
      const converted = surfaced !== error;
      error = surfaced;
      this.reportSubmitFailure(sessionId, error, err, ids, correlationId);
      return converted ? error : err;
    };
    return {
      settled: (result) => {
        releaseAnonymous();
        let receipt: TxReceipt;
        try {
          // The wallet's raw result, read by the receipt contract: an explicit
          // failed/rejected result is terminal; a null acknowledgement (plain
          // prepareExecute) is only `submitted`.
          receipt = normalizeWalletReceipt(result, { walletId, ...(submittedCommandId ? { commandId: submittedCommandId } : {}) });
        } catch (err) {
          // A failed result for a reused command id is an unknown outcome:
          // the caller gets that error, never the raw failed result.
          const surfaced = failed(err);
          return surfaced !== err ? surfaced : undefined;
        }
        settleInflight(resultIsVerdict(receipt));
        dispatch?.accepted(resultIsVerdict(receipt));
        this.reportSubmitReceipt(sessionId, receipt, ids, correlationId, result);
        return undefined;
      },
      failed,
    };
  }

  /**
   * The terminal `tx:status` a failed submission proves, if any: a
   * wallet-reported failure, or an error that proves nothing was submitted. An
   * unknown outcome (SUBMISSION_OUTCOME_UNKNOWN) is neither. The user refusing
   * before anything was submitted is a rejection.
   *
   * Mapping a raw wallet error drops its details, and many wallet errors carry
   * no command id at all (Loop pushes `failed` for the command, then throws a
   * bare 4001). The command id this call submitted, then the caller's
   * `requestCommandId`, keep the terminal report single.
   */
  private reportSubmitFailure(
    sessionId: SessionId,
    error: PartyLayerError,
    raw: unknown,
    ids: { submittedCommandId?: string; requestCommandId?: string },
    correlationId?: string,
  ): void {
    const transactionStatus = error.details?.transactionStatus;
    const unknown = error.code === 'SUBMISSION_OUTCOME_UNKNOWN';
    const notSubmitted = error.details?.submitted === false && !unknown;
    const refused = error.code === 'USER_REJECTED' && error.details?.submitted !== true && !unknown;
    if (!(transactionStatus === 'failed' || transactionStatus === 'rejected' || notSubmitted || refused)) return;
    const ownCommandId = text(error.details?.commandId) ?? text(record(record(raw)?.details)?.commandId);
    const status = refused && transactionStatus !== 'failed' ? 'rejected' : 'failed';
    // An error that proves only that THIS call sent nothing, and names no
    // command, says nothing about the command: another call may have sent the
    // same command id and may still commit (Loop's preparation errors and a
    // remote wallet's refusal drop the id for exactly this reason). Report this
    // call's failure without claiming the command, and never record the command
    // terminal; only stay quiet when the wallet already reported it terminal.
    if (!ownCommandId && (error.details?.submitted === false || error.details?.stage === 'prepare')) {
      const candidate = ids.submittedCommandId ?? ids.requestCommandId;
      if (candidate && this.terminalTxReports.has(candidate)) return;
      this.emit('tx:status', {
        type: 'tx:status', sessionId, status,
        ...(ids.requestCommandId ? { requestCommandId: ids.requestCommandId } : {}),
        raw: { status: transactionStatus ?? status, submitted: false },
      }, correlationId);
      return;
    }
    const commandId = ownCommandId ?? ids.submittedCommandId;
    if (!this.shouldReportTx(commandId ?? ids.requestCommandId, status)) return;
    this.emit('tx:status', {
      type: 'tx:status', sessionId, status,
      ...(commandId ? { commandId } : {}),
      ...(ids.requestCommandId ? { requestCommandId: ids.requestCommandId } : {}),
      raw: { commandId, status: transactionStatus ?? status },
    }, correlationId);
  }

  /**
   * Proxy a JSON Ledger API request through the active wallet adapter
   */
  async ledgerApi(params: LedgerApiParams, options?: SessionCallOptions): Promise<LedgerApiResult> {
    const session = await this.getActiveSession();
    if (!session) {
      throw noActiveSession();
    }
    this.assertExpectedSession(session, options);

    const adapter = this.adapters.get(session.walletId);
    if (!adapter || !adapter.ledgerApi) {
      throw new CapabilityNotSupportedError(
        session.walletId,
        'ledgerApi'
      );
    }

    const ledgerApi = adapter.ledgerApi.bind(adapter);
    try {
      this.assertNetworkOk(session);
      // A read identical to one in flight for this session joins it: the
      // wallet's ledger proxy is asked once. Writes are never shared.
      const result = await this.ledgerReads.run(ledgerReadKey(session, params),
        () => ledgerApi(this.createAdapterContext(), session, params));
      // A read answered for a session that is no longer active must not be
      // attributed to the next wallet.
      this.assertExpectedSession(this.activeSession, options);
      return result;
    } catch (err) {
      let error = mapUnknownErrorToPartyLayerError(err, {
        phase: 'ledgerApi',
        walletId: String(session.walletId),
      });
      // A wallet integration that wrapped the wallet's rate limit in a generic
      // error keeps it in the cause or the message: report RATE_LIMITED, never
      // a transport failure or exhausted traffic.
      if (RATE_LIMIT_REWRITABLE.has(error.code)) {
        const signal = rateLimitSignal(err);
        if (signal) {
          error = new RateLimitedError(`The wallet's ledger proxy is rate limiting reads: ${error.message}`, err, {
            ...error.details, walletId: String(session.walletId), phase: 'ledgerApi', ...signal,
          });
        }
      }
      // The wallet's own JSON-RPC code keeps its meaning on the provider bridge
      // (a 4100 scope refusal is not "disconnected", a -32602 not "internal").
      const walletRpcCode = err instanceof PartyLayerError ? undefined : jsonRpcError(err)?.code;
      if (walletRpcCode !== undefined) {
        (error as { details?: Record<string, unknown> }).details = { ...error.details, walletRpcCode };
      }
      this.emit('error', { type: 'error', error });
      // A ledgerApi 4100 is a scope refusal (the wallet's token cannot reach
      // that resource), not the end of the session: only an explicit
      // SESSION_EXPIRED without one ends it here. A 4100 on a sign, submit or
      // transfer still ends the session.
      const scopeRefusal = walletRpcCode === 4100 || jsonRpcError(err)?.code === 4100 ||
        error.details?.rpcCode === 4100;
      if (!scopeRefusal) this.expireOnWalletRefusal(session, err, error);
      throw error;
    }
  }

  /**
   * `ledgerApi`, returning the parsed JSON Ledger API response whatever shape
   * the wallet wraps it in (`{ response: "<json>" }`, a nested
   * `response`/`body`/`result` envelope, or a plain object). Throws a
   * `TRANSPORT_ERROR` when the wallet's response is not JSON.
   */
  async ledgerApiJson<T = unknown>(params: LedgerApiParams, options?: SessionCallOptions): Promise<T> {
    const result = await this.ledgerApi(params, options);
    try {
      return parseLedgerApiResponse<T>(result);
    } catch (err) {
      const error = err instanceof PartyLayerError ? err : new TransportError(
        `The wallet returned a Ledger API response PartyLayer cannot read: ${err instanceof Error ? err.message : String(err)}`,
        err,
        { phase: 'ledgerApi' },
      );
      this.emit('error', { type: 'error', error });
      throw error;
    }
  }

  /**
   * Reject a call bound to a session that is no longer the active one. Uses
   * SESSION_EXPIRED: the session the caller observed has ended.
   */
  private assertExpectedSession(session: Session | null, options?: SessionCallOptions): void {
    const expected = options?.expectedSessionId;
    if (expected !== undefined && session?.sessionId !== expected) {
      throw new SessionExpiredError(String(expected));
    }
  }

  /**
   * Command ids that already reported a terminal status (committed, failed,
   * rejected). The wallet's own event and the client's receipt or error can
   * both report one; the first wins and nothing after it is reported, so a
   * listener never moves from a terminal status back to `submitted`.
   */
  private readonly terminalTxReports = new Set<string>();
  /**
   * The furthest non-terminal status reported per command id (pending, then
   * submitted), so `tx:status` only moves forward: a later `pending` or a
   * repeated `submitted` is not reported again.
   */
  private readonly txProgress = new Map<string, 'pending' | 'submitted'>();
  /**
   * Submissions without a command id, and typed transfers, still waiting for
   * the wallet, by content: an identical second request (a double click) is
   * refused before it is sent. Their outcome cannot be reconciled by id.
   */
  private readonly anonymousInflight = new Set<string>();
  /** Command ids this client handed to a wallet (see DispatchedCommands). */
  private readonly dispatchedCommands = new DispatchedCommands();
  /** Calls whose command id the wallet chooses (see UnboundCalls). */
  private readonly unboundCalls = new UnboundCalls();
  /** Typed transfers awaiting their answer, and the statuses held for them. */
  private runningTransfers = 0;
  private readonly transferHeld = new HeldStatuses();
  /**
   * A new request for a command id starts afresh: a resubmission with the same
   * command id (for example after a rejection) reports its own outcome.
   */
  private forgetTx(...commandIds: (string | undefined)[]): void {
    for (const commandId of commandIds) {
      if (commandId) { this.terminalTxReports.delete(commandId); this.txProgress.delete(commandId); }
    }
  }
  /**
   * Report a status the wallet pushed. A failure pushed for a command id
   * dispatched again after it may have committed may describe either
   * dispatch: never terminal, the calls' own answers stand. A failure reported
   * for an id dispatched once is that dispatch's outcome.
   */
  private reportPushedTx(sessionId: SessionId, update: Omit<TxStatusEvent, 'type' | 'sessionId'>): void {
    const failure = update.status === 'failed' || update.status === 'rejected';
    if (failure && update.commandId && this.dispatchedCommands.reused(update.commandId)) return;
    if (!this.shouldReportTx(update.commandId, update.status)) return;
    if (failure && update.commandId) this.dispatchedCommands.failedByWallet(update.commandId);
    this.emit('tx:status', { type: 'tx:status', sessionId, ...update });
  }

  /**
   * While a typed transfer runs, its command id is unknown until it answers.
   * A failure pushed meanwhile for a command id this client never dispatched
   * may be the transfer's own, so it waits for the transfer's answer; ids this
   * client dispatched pass through at once.
   */
  private holdForTransfer(sessionId: SessionId, update: Omit<TxStatusEvent, 'type' | 'sessionId'>): boolean {
    const { commandId, status } = update;
    if (this.runningTransfers === 0 || (status !== 'failed' && status !== 'rejected') || !commandId ||
      this.dispatchedCommands.knows(commandId)) return false;
    this.transferHeld.add(commandId, status, () => this.reportPushedTx(sessionId, update));
    return true;
  }

  /**
   * A transfer answered. `verdict`: it reports a terminal status itself. Its
   * held statuses are dropped on a verdict and delivered otherwise; other
   * held statuses are delivered once no transfer runs. When the answer names
   * no command id, a single command id pushed during the transfer is taken as
   * the transfer's (several are ambiguous, and are all dropped on a verdict).
   * The transfer's command id, if known, is recorded like a dispatched one
   * (`mayHaveCommitted` unless its answer proved otherwise), so a later push
   * for it is never taken as another transfer's. Returns that id.
   */
  private settleTransfer(commandId: string | undefined, verdict: boolean, mayHaveCommitted: boolean): string | undefined {
    this.runningTransfers -= 1;
    const last = this.runningTransfers === 0;
    const ids = this.transferHeld.ids();
    const own = commandId ?? (verdict && last && ids.length === 1 ? ids[0] : undefined);
    if (own) this.dispatchedCommands.record(own, mayHaveCommitted);
    const mine = own ? this.transferHeld.take((id) => id === own) : [];
    const others = last ? this.transferHeld.take(() => true) : [];
    if (!verdict) for (const entry of mine) entry.deliver();
    if (!verdict || own) for (const entry of others) entry.deliver();
    return own;
  }

  /**
   * The wallet answered a sign, submit or transfer call for `session` with
   * "this session is no longer accepted" (SESSION_EXPIRED, or a 4100 the call
   * reported otherwise, such as an unknown outcome after signing), or a ledger
   * call with SESSION_EXPIRED that is not a 4100 scope refusal. End
   * that session once, as a wallet-pushed expiry does, so later calls do not
   * keep failing on a dead session. The call's own error is unchanged.
   */
  private expireOnWalletRefusal(session: Session, raw: unknown, mapped: PartyLayerError): void {
    const unauthorized = mapped.code === 'SESSION_EXPIRED' || jsonRpcError(raw)?.code === 4100;
    if (!unauthorized || mapped.details?.reason === 'no_active_session' || this.destroyed) return;
    const active = this.activeSession;
    // Only the session the call was made for; a newer one is left alone.
    if (!active || active.sessionId !== session.sessionId) return;
    ++this.sessionRevision;
    this.restorationBlocked = true;
    this.setActiveSession(null);
    void this.removeSession(active.sessionId, true);
    this.emit('session:expired', { type: 'session:expired', sessionId: active.sessionId });
    // Release the wallet's side too (a WalletConnect pairing, the native
    // owner's connection), best effort: the wallet already refused the session.
    const adapter = this.adapters.get(active.walletId);
    if (adapter && !this.disconnecting.has(active)) {
      this.disconnecting.add(active);
      const failed = (error: unknown) => this.log('warn', 'wallet:revoke_failed', 'The wallet could not release a session it refused', {
        walletId: String(active.walletId), error: error instanceof Error ? error.message : String(error),
      });
      // Called now, not later: a native owner starts closing at once, so a
      // click that follows waits for it instead of being torn down by it.
      try { void adapter.disconnect(this.createAdapterContext(), active).catch(failed); } catch (error) { failed(error); }
    }
    this.scheduleRewarm();
  }

  private shouldReportTx(commandId: string | undefined, status: TxStatusEvent['status']): boolean {
    if (!commandId) return true;
    if (this.terminalTxReports.has(commandId)) return false;
    if (status === 'pending' || status === 'submitted') {
      const reached = this.txProgress.get(commandId);
      if (reached === 'submitted' || reached === status) return false;
      this.txProgress.delete(commandId);
      this.txProgress.set(commandId, status);
      if (this.txProgress.size > 256) this.txProgress.delete(this.txProgress.keys().next().value as string);
      return true;
    }
    this.txProgress.delete(commandId);
    if (status === 'committed' || status === 'failed' || status === 'rejected') {
      this.terminalTxReports.add(commandId);
      if (this.terminalTxReports.size > 256) {
        this.terminalTxReports.delete(this.terminalTxReports.values().next().value as string);
      }
    }
    return true;
  }

  /**
   * Request a typed transfer. The application says what it wants; the wallet
   * builds the command, shows the user what they are authorising, obtains their
   * approval, signs, executes, and returns the real update id.
   *
   * The acting party comes from the active session, never from the caller, and
   * the intent is narrowed to the allowlisted fields before any adapter sees it,
   * so no caller-supplied option can reach the wallet.
   *
   * Throws `CapabilityNotSupportedError` when the active wallet does not
   * implement it. Ask first with `session.capabilitiesSnapshot.includes('transfer')`,
   * or require it at connect with `connect({ requiredCapabilities: ['transfer'] })`.
   */
  async requestTransfer(intent: TransferIntent): Promise<TransferResult> {
    const session = await this.getActiveSession();
    if (!session) {
      throw noActiveSession();
    }

    const adapter = this.adapters.get(session.walletId);
    if (!adapter || !adapter.requestTransfer) {
      throw new CapabilityNotSupportedError(
        session.walletId,
        'transfer'
      );
    }

    // Narrow BEFORE the adapter sees it. Unknown keys are dropped here, which is
    // what makes "the approval cannot be suppressed by the caller" structural.
    const safeIntent = toTransferIntent(intent);
    // A second identical transfer while the first waits (a double click) is
    // refused before it reaches the wallet: the first may commit.
    const anonymous = contentKey(`transfer:${String(session.sessionId)}`, safeIntent);
    try {
      this.assertNotAnonymousInFlight(anonymous);
    } catch (error) {
      this.emit('error', { type: 'error', error: error as PartyLayerError });
      throw error;
    }
    if (anonymous) this.anonymousInflight.add(anonymous);
    try {
      return await this.requestTransferOnce(session, adapter as WalletAdapter & Required<Pick<WalletAdapter, 'requestTransfer'>>, safeIntent);
    } finally {
      if (anonymous) this.anonymousInflight.delete(anonymous);
    }
  }

  private async requestTransferOnce(
    session: Session,
    adapter: WalletAdapter & Required<Pick<WalletAdapter, 'requestTransfer'>>,
    safeIntent: TransferIntent,
  ): Promise<TransferResult> {
    const correlationId = newCorrelationId();
    this.log('debug', 'requestTransfer:start', 'requestTransfer', {}, correlationId);
    let requested = false;
    let settled = false;
    /** The wallet chooses the transfer's command id (see UnboundCalls). */
    let unbound: ReturnType<UnboundCalls['begin']> | undefined;
    const settle = (commandId: string | undefined, verdict: boolean, mayHaveCommitted: boolean) => {
      if (!requested || settled) return commandId;
      settled = true;
      return this.settleTransfer(commandId, verdict, mayHaveCommitted);
    };
    try {
      await this.assertWriteNetwork(session);
      const ctx = this.createAdapterContext();
      requested = true;
      unbound = this.unboundCalls.begin(String(session.sessionId));
      this.runningTransfers += 1;
      const result = await adapter.requestTransfer(ctx, session, safeIntent);

      const transferCommandId = text(result.commandId);
      const transferUpdateId = ledgerUpdateId(result.updateId, transferCommandId);
      // Committed only with a Canton update id to prove it.
      const transferStatus = transferUpdateId ? 'committed' : 'submitted';
      if (this.shouldReportTx(transferCommandId, transferStatus)) this.emit('tx:status', {
        type: 'tx:status',
        sessionId: session.sessionId,
        ...(transferUpdateId ? { txId: transferUpdateId as TxReceipt['transactionHash'] } : {}),
        status: transferStatus,
        ...(transferCommandId ? { commandId: transferCommandId } : {}),
        ...(transferUpdateId ? { updateId: transferUpdateId } : {}),
        raw: result,
      }, correlationId);
      settle(transferCommandId, !!transferUpdateId, true);

      // A TransferResult promises a committed transfer: only a Canton update id
      // proves it. Without one the transfer may still have committed.
      if (!transferUpdateId) {
        const reported = text(result.updateId);
        throw new SubmissionOutcomeUnknownError(
          'The wallet reported the transfer without a ledger update id; confirm on the ledger before retrying.',
          { walletId: String(session.walletId), ...(transferCommandId ? { commandId: transferCommandId } : {}),
            ...(reported ? { reportedUpdateId: reported } : {}) },
        );
      }
      return result;
    } catch (err) {
      let error = mapUnknownErrorToPartyLayerError(err, {
        phase: 'requestTransfer',
        walletId: String(session.walletId),
      });
      const walletAnswer = error;
      // Once the wallet has the request, an error with no verdict of its own
      // (no transaction status, not "nothing was submitted") proves nothing
      // about the ledger: the transfer may still commit.
      if (requested && ['TRANSPORT_ERROR', 'INTERNAL_ERROR', 'TIMEOUT'].includes(error.code) &&
        error.details?.transactionStatus === undefined && error.details?.submitted !== false) {
        const commandId = text(error.details?.commandId);
        error = new SubmissionOutcomeUnknownError(
          'Transfer outcome unknown; confirm on the ledger before retrying.',
          { walletId: String(session.walletId), ...(commandId ? { commandId } : {}) }, err,
        );
      }
      // A refusal or lost session after the wallet reported the transfer signed is unknown.
      if (unbound) error = unbound.failed(error, err, String(session.walletId));
      // Exactly one terminal tx:status for a definite failure; none for an
      // unknown outcome.
      const verdict = errorIsVerdict(error);
      const own = settle(text(error.details?.commandId), verdict, !verdict);
      this.reportSubmitFailure(session.sessionId, error, err, own ? { submittedCommandId: own } : {}, correlationId);
      this.emit('error', { type: 'error', error }, correlationId);
      if (requested) this.expireOnWalletRefusal(session, err, walletAnswer);
      throw error;
    } finally {
      unbound?.end();
    }
  }

  /**
   * Subscribe to an event. The handler's event type is inferred from the
   * name: `client.on('session:connected', ({ session }) => …)`. Its return
   * value is ignored. Returns the unsubscribe function.
   */
  on<K extends PartyLayerEventType>(event: K, handler: PartyLayerEventListener<K>): () => void;
  /** Subscribe with an explicit event type: `client.on<TxStatusEvent>('tx:status', …)`. */
  on<T extends PartyLayerEvent>(event: T['type'], handler: EventHandler<T>): () => void;
  on(
    event: PartyLayerEventType,
    handler: (event: never) => unknown
  ): () => void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, new Set());
    }
    this.eventHandlers.get(event)!.add(handler as EventHandler);

    // Return unsubscribe function
    return () => {
      this.eventHandlers.get(event)?.delete(handler as EventHandler);
    };
  }

  /**
   * Unsubscribe a handler passed to {@link on}.
   */
  off<K extends PartyLayerEventType>(event: K, handler: PartyLayerEventListener<K>): void;
  off<T extends PartyLayerEvent>(event: T['type'], handler: EventHandler<T>): void;
  off(
    event: PartyLayerEventType,
    handler: (event: never) => unknown
  ): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      handlers.delete(handler as EventHandler);
    }
  }

  /**
   * Get the stable provider facade for this client.
   *
   * Browser-native connections expose the official owner's actual accounts,
   * network, execution/events and raw Ledger API response, including standard
   * path/query/header request fields. Signing keeps the reviewed encoding policy.
   * Existing proprietary/custom integrations retain their compatibility bridge.
   * `createProviderBridge(client)` remains available explicitly for legacy callers.
   * Full async server user-URL orchestration needs a verified direct provider path.
   *
   * Native `prepareExecute` / `prepareExecuteAndWait` results are raw: the
   * wallet's own CIP-0103 result, unchanged except that a contradictory one is
   * rejected as SUBMISSION_OUTCOME_UNKNOWN. Their `payload.updateId` is not
   * checked against the receipt contract; use `normalizeWalletReceipt` or
   * `isCantonUpdateId` from `@partylayer/core` before treating it as a Canton
   * update id, or submit through `client.submitTransaction`, which applies it.
   * Native submissions are reported on `tx:status` by the same rules as
   * `client.submitTransaction`, and a failure after the request may have
   * reached the wallet is SUBMISSION_OUTCOME_UNKNOWN, as on the bridge path.
   *
   * @returns Stable CIP-0103 provider facade
   */
  asProvider(): import('@partylayer/core').CIP0103Provider {
    // Static import (top of file) — a runtime `require('@partylayer/provider')`
    // hits esbuild's `__require` shim in the ESM build and throws "Dynamic
    // require not supported" in browser bundles (dev + prod), crashing
    // PartyLayerKit on mount. `@partylayer/provider` does not import
    // `@partylayer/sdk`, so the static import introduces no cycle.
    if (!this.sessionProvider) {
      this.sessionProvider = createSessionProvider({
        bridge: createProviderBridge(this),
        native: () => {
          const session = this.activeSession;
          const adapter = session && this.adapters.get(session.walletId);
          if (!adapter || !nativeOwnerBindings.has(adapter) || !this.nativeOwner?.getSession()) return null;
          return this.nativeOwner.getProvider(String(session!.walletId));
        },
        ensureSession: () => this.getActiveSession(),
        endedStatus: () => this.nativeOwner?.takeEndedStatus() ?? null,
        walletId: () => (this.activeSession ? String(this.activeSession.walletId) : undefined),
        beginSubmission: (params) => this.beginNativeSubmission(params),
        ledgerRead: (params, send) => {
          const session = this.activeSession;
          const request = params && typeof params === 'object' ? params as LedgerReadRequest : undefined;
          return this.nativeLedgerReads.run(session && request ? ledgerReadKey(session, request) : undefined, send);
        },
        guardNetwork: async (method) => {
          const session = this.activeSession;
          if (!session) return;
          if (method === 'ledgerApi') this.assertNetworkOk(session);
          else await this.assertWriteNetwork(session);
        },
        subscribe: (changed) => {
          const connected = this.on('session:connected', changed);
          const disconnected = this.on('session:disconnected', changed);
          const expired = this.on('session:expired', changed);
          return () => { connected(); disconnected(); expired(); };
        },
      });
    }
    return this.sessionProvider.provider;
  }

  /**
   * Destroy client and cleanup
   */
  destroy(): void {
    if (this.destroyed) return;
    ++this.sessionRevision;
    ++this.connectionAttempt;
    this.destroyed = true;
    // End in-flight connects for every adapter (popups, QR overlays, sockets).
    this.abortConnects();
    this.unbindAdapterEvents();
    this.sessionProvider?.destroy();
    this.nativeOwner?.destroy();
    // Dispose what this client constructed: built-ins, registry-loaded SDKs
    // (WalletConnect, Bron, hosted wallets), announce adapters and adapters
    // retired earlier. Application-supplied instances may be shared with
    // another client, so their lifetime stays with the application.
    for (const adapter of [...this.ownedAdapters]) this.disposeOwned(adapter);
    // Flush and destroy telemetry if it supports it
    if (this.telemetry && 'destroy' in this.telemetry && typeof this.telemetry.destroy === 'function') {
      (this.telemetry as { destroy: () => void }).destroy();
    } else if (this.telemetry?.flush) {
      this.telemetry.flush().catch(() => {});
    }

    // Tear down the persistent announce subscription (remove the window listener)
    // and any pending debounced `wallets:changed` emit (no leak / late fire).
    this.announceUnsubscribe?.();
    this.announceUnsubscribe = null;
    this.wakeUnsubscribe?.();
    this.wakeUnsubscribe = null;
    this.deferredRestore = null;
    this.announceRegistry.clear();
    for (const channel of this.announceChannels.values()) channel.destroy();
    this.announceChannels.clear();
    if (this.walletsChangedTimer !== null) {
      clearTimeout(this.walletsChangedTimer);
      this.walletsChangedTimer = null;
    }

    this.eventHandlers.clear();
    this.activeSession = null;
    this.warmPlans.clear();
  }

  /**
   * Set the active session and keep exactly the active session's adapter
   * subscribed: its `txStatus` events become `tx:status`, its
   * `sessionExpired` ends the session with `session:expired`.
   */
  private setActiveSession(session: Session | null): void {
    this.activeSession = session;
    const adapter = session ? this.adapters.get(session.walletId) : undefined;
    const bound = this.boundAdapter;
    if (bound && session && bound.sessionId === session.sessionId && bound.adapter === adapter) return;
    this.unbindAdapterEvents();
    if (!session || !adapter?.on || this.destroyed) return;
    const sessionId = session.sessionId;
    const off: (() => void)[] = [];
    this.boundAdapter = { sessionId, adapter, off };
    const live = () => !this.destroyed && this.boundAdapter?.adapter === adapter &&
      this.activeSession?.sessionId === sessionId;
    const subscribe = (event: 'txStatus' | 'sessionExpired', handler: (payload: unknown) => void) => {
      try {
        const unsubscribe = adapter.on!(event, handler);
        if (typeof unsubscribe === 'function') off.push(unsubscribe);
      } catch (error) {
        this.log('warn', 'adapter:subscribe_failed', 'Wallet events unavailable', {
          walletId: String(session.walletId), event, error: String(error),
        });
      }
    };
    subscribe('txStatus', (payload) => {
      const update = normalizeAdapterTxStatus(payload);
      if (!update) return;
      // A failure that names no command cannot be tied to any submission, and
      // reported it would end nothing but a listener's view.
      if (!update.commandId && (update.status === 'failed' || update.status === 'rejected')) return;
      // A pushed commit (a committed status always carries a Canton update id)
      // means the command may have committed, whatever the wallet said before
      // or says later.
      if (update.commandId && update.updateId) {
        this.dispatchedCommands.pushedCommit(update.commandId, update.updateId);
      } else if (update.commandId && update.status === 'submitted') {
        // Signed or executed (without an update id): the wallet has the command.
        this.dispatchedCommands.pushedSigned(update.commandId);
      }
      // An id this client never dispatched may be the one the wallet chose for
      // a call it is running without one (see UnboundCalls).
      if (update.commandId && (update.updateId || update.status === 'submitted') &&
        !this.dispatchedCommands.knows(update.commandId)) {
        this.unboundCalls.pushedSigned(String(sessionId), update.commandId, update.updateId);
      }
      if (!live()) {
        // A status the bridge held for a submit call arrives when that call
        // answers, and that answer can itself end the session (4900). It is
        // still this session's: reported only while no other session is
        // active and the command, sent from this session, is still in flight.
        if (this.destroyed || this.activeSession || !update.commandId ||
          !this.dispatchedCommands.inFlight(update.commandId, String(sessionId))) return;
      } else if (this.holdForTransfer(sessionId, update)) return;
      this.reportPushedTx(sessionId, update);
    });
    subscribe('sessionExpired', () => {
      const active = this.activeSession;
      if (!live() || !active) return;
      ++this.sessionRevision;
      this.restorationBlocked = true;
      this.setActiveSession(null);
      void this.removeSession(active.sessionId, true);
      this.emit('session:expired', { type: 'session:expired', sessionId: active.sessionId });
      this.scheduleRewarm();
    });
  }

  private unbindAdapterEvents(): void {
    const bound = this.boundAdapter;
    this.boundAdapter = null;
    for (const unsubscribe of bound?.off ?? []) {
      try {
        unsubscribe();
      } catch {
        /* Continue cleanup. */
      }
    }
  }

  /**
   * Create adapter context
   */
  private createAdapterContext(): AdapterContext {
    return {
      appName: this.config.app.name,
      origin: this.origin,
      network: this.config.network,
      logger: this.logger,
      telemetry: this.telemetry,
      registry: {
        getWallet: async (walletId: WalletId) => {
          return this.registryClient.getWallet(String(walletId));
        },
      },
      crypto: this.crypto,
      storage: this.storage,
      timeout: (ms: number) => {
        return new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Timeout')), ms);
        });
      },
    };
  }


  /**
   * Follow the session another tab of this origin saved or cleared, so every
   * tab shows the same account. Passes run one after another; each reads the
   * storage as it is then, so a burst of changes settles on the last.
   */
  private syncWithOtherTab(): void {
    this.tabSync = this.tabSync.then(() => this.adoptStoredSession()).catch(() => {});
  }

  /**
   * One pass of {@link syncWithOtherTab}. The other tab's session replaces
   * ours here only: ours ends with `session:disconnected` (`reason:
   * 'other_tab'`) and NO wallet disconnect (the wallet connection may be the
   * one the other tab now uses), then theirs is restored, even after a logout
   * in this tab blocked restoring. Storage is never written or cleared here, so
   * a tab that is behind can never delete a newer tab's session; a restore
   * that fails here keeps it too. A connect or disconnect running in this tab
   * wins: it writes storage last, and the other tabs follow it.
   */
  private async adoptStoredSession(): Promise<void> {
    await this.restoreTask;
    const busy = () => this.destroyed || this.connectingAdapters.size > 0 ||
      (!!this.activeSession && this.disconnecting.has(this.activeSession));
    if (busy()) return;
    const stored = await this.storage.get(SESSION_STORAGE_KEY);
    const active = this.activeSession;
    // Ours is still the stored one (or the stored one cannot be read): nothing to follow.
    if (active ? await this.storedSessionIs(active.sessionId) : !stored) return;
    if (busy() || active !== this.activeSession) return;
    ++this.sessionRevision;
    this.deferredRestore = null;
    if (active) {
      this.setActiveSession(null);
      // A native wallet's connection ends here locally too, never with a
      // wallet disconnect. Left held, it would block restoring the other tab's
      // wallet and then be released as unused, which disconnects the wallet.
      const activeAdapter = this.adapters.get(active.walletId);
      if (activeAdapter && nativeOwnerBindings.has(activeAdapter) &&
          this.nativeOwner?.getSession()?.id === String(active.walletId)) {
        this.nativeOwner.endLocally();
      }
      this.emit('session:disconnected', { type: 'session:disconnected', sessionId: active.sessionId, reason: 'other_tab' });
    }
    if (!stored) {
      // Logged out in another tab: as after a logout here.
      this.restorationBlocked = true;
      this.scheduleRewarm();
      return;
    }
    this.restorationBlocked = false;
    await this.restoreSession(true);
  }

  /**
   * Persist session to storage
   */
  private async persistSession(session: Session): Promise<void> {
    const revision = this.sessionRevision;
    try {
      // Mark sessions established through the native owner, so a reload restores
      // them through the wallet itself without consulting the official client's
      // page-global hint (another DiscoveryClient on the page rewrites it).
      const adapter = this.adapters.get(session.walletId);
      const data = JSON.stringify(adapter && nativeOwnerBindings.has(adapter)
        ? { ...session, [NATIVE_SESSION_MARKER]: true }
        : session);
      const encrypted = await this.crypto.encrypt(data, this.origin);
      const write = this.sessionStorageQueue.then(async () => {
        if (!this.destroyed && revision === this.sessionRevision) await this.storage.set(SESSION_STORAGE_KEY, encrypted);
      });
      this.sessionStorageQueue = write.catch(() => {});
      await write;
    } catch (err) {
      this.log('warn', 'session:persist_failed', 'Failed to persist session', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Remove session from storage.
   *
   * With a sessionId, only that session is removed: storage is shared by every
   * tab of the origin, so a tab ending its old session must not delete the
   * newer one another tab saved since. Without one, whatever is stored goes.
   */
  private async removeSession(sessionId?: SessionId, ordered = false): Promise<void> {
    const revision = this.sessionRevision;
    try {
      // `ordered`: the session already left memory. Removal is queued before any
      // later persist, so it cannot erase a newer session, and it must not be
      // skipped when a newer attempt that may still fail bumped the revision.
      const remove = this.sessionStorageQueue.then(async () => {
        if (this.destroyed || !(ordered || revision === this.sessionRevision)) return;
        if (sessionId !== undefined && !(await this.storedSessionIs(sessionId))) return;
        await this.storage.remove(SESSION_STORAGE_KEY);
      });
      this.sessionStorageQueue = remove.catch(() => {});
      await remove;
    } catch (err) {
      this.log('warn', 'session:remove_failed', 'Failed to remove session', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Whether storage holds this session (or something unreadable, which may go too). */
  private async storedSessionIs(sessionId: SessionId): Promise<boolean> {
    const encrypted = await this.storage.get(SESSION_STORAGE_KEY);
    if (!encrypted) return false;
    try {
      const stored = JSON.parse(await this.crypto.decrypt(encrypted, this.origin)) as { sessionId?: unknown };
      return stored?.sessionId === undefined || stored.sessionId === sessionId;
    } catch {
      return true;
    }
  }

  /**
   * Restore session from storage
   */
  private restoreSession(fromOtherTab = false): Promise<Session | null> {
    if (this.destroyed || this.restorationBlocked) return Promise.resolve(null);
    if (this.restoreTask) return this.restoreTask;
    const task = this.restoreSessionOnce(fromOtherTab);
    this.restoreTask = task;
    const clear = () => {
      if (this.restoreTask !== task) return;
      this.restoreTask = null;
      // A superseded restore may have left the owner holding its wallet.
      this.releaseDetachedNative();
    };
    void task.then(clear, clear);
    return task;
  }

  /**
   * @param fromOtherTab Following another tab (see adoptStoredSession): a
   *   session this tab cannot restore is left in storage for the tab that
   *   owns it, and reported as nothing rather than as expired.
   */
  private async restoreSessionOnce(fromOtherTab = false): Promise<Session | null> {
    const revision = this.sessionRevision;
    const current = () => !this.destroyed && !this.restorationBlocked && revision === this.sessionRevision;
    // Track restore attempt
    this.telemetry?.increment?.(METRICS.RESTORE_ATTEMPTS);
    const correlationId = newCorrelationId();
    this.log('debug', 'session:restore_start', 'restoreSession', {}, correlationId);

    try {
      const encrypted = await this.storage.get(SESSION_STORAGE_KEY);
      if (!current()) return this.activeSession;
      if (!encrypted) {
        return null;
      }

      const decrypted = await this.crypto.decrypt(encrypted, this.origin);
      if (!current()) return this.activeSession;
      const session = JSON.parse(decrypted) as Session & { [NATIVE_SESSION_MARKER]?: boolean };
      const nativeConnection = session[NATIVE_SESSION_MARKER] === true;
      delete session[NATIVE_SESSION_MARKER];

      // Check expiration
      if (session.expiresAt && Date.now() >= session.expiresAt) {
        if (!fromOtherTab) await this.removeSession(session.sessionId);
        return null;
      }

      // Check origin
      if (session.origin !== this.origin) {
        return null;
      }

      // Network gate (generic, ALL wallets) — runs BEFORE any adapter handoff.
      // The persisted session carries its network (our network-aware envelope);
      // validate it against the configured network. Without this, a
      // discovery-adapter session takes the "restore as-is" path below
      // (GenericDiscoveryAdapter has no adapter.restore), silently reviving e.g.
      // a devnet identity on a mainnet app — and the official adapter's restore
      // is silent, so the connect-time mismatch check never fires. Under
      // enforcement we REFUSE + clear; under 'off' we restore but flag (mirrors
      // the connect-time mismatch behavior).
      const mismatch = this.networkMismatch(session);
      if (mismatch) {
        this.emit('session:networkMismatch', {
          type: 'session:networkMismatch',
          sessionId: session.sessionId,
          expected: mismatch.expected,
          actual: mismatch.actual,
          enforced: this.enforcement !== 'off',
        }, correlationId);
        if (this.enforcement !== 'off') {
          if (fromOtherTab) return null;
          this.log('warn', 'session:restore_network_mismatch', 'Refused session restore: network mismatch', {
            expected: mismatch.expected,
            actual: mismatch.actual,
          }, correlationId);
          await this.removeSession(session.sessionId);
          this.emit('session:expired', {
            type: 'session:expired',
            sessionId: session.sessionId,
          }, correlationId);
          return null;
        }
        // 'off': proceed with restore but flag the mismatch on the session.
        session.networkMismatch = mismatch;
      }

      // Load the same default catalog on reload, before looking up the persisted wallet.
      await this.ensureDefaultWallets();
      if (!current()) return this.activeSession;

      // Try to restore with adapter
      let adapter = this.adapters.get(session.walletId);
      if (this.nativeOwner && !adapter) {
        // Re-discover native extensions before trusting an old projection. An
        // absent or locked provider is never restored from cached party data.
        try { await this.aggregateAnnouncedWallets(await this.registryClient.getWallets()); }
        catch { /* Unavailable discovery requires an explicit reconnect. */ }
        if (!current()) return this.activeSession;
        adapter = this.adapters.get(session.walletId);
      }
      if (adapter && nativeOwnerBindings.has(adapter) && !nativeConnection &&
          !this.nativeOwner?.legacyHintNames(String(session.walletId))) {
        // Saved by a non-native integration: a native wallet is not restored
        // from it; the user reconnects explicitly.
        if (fromOtherTab) return null;
        await this.removeSession(session.sessionId);
        this.emit('session:expired', { type: 'session:expired', sessionId: session.sessionId }, correlationId);
        return null;
      }
      if (adapter?.restore) {
        const ctx = this.createAdapterContext();

        // Factory-form discovery adapters need their host resolved BEFORE restore.
        // restoreSession is kicked off from the constructor, before the connect/warm
        // path (resolveConnectPlan) injects networkHosts, so on reload a factory
        // adapter has no host: its restore() cannot resolveOfficial, falls through to
        // as-is, and the first request throws "provider requested before host
        // resolution". Inject the registry entry's networkHosts and resolve using the
        // PERSISTED session's OWN network. The network gate above has already run and
        // validated session.network against the configured network (refused under
        // enforcement, flagged under 'off'); it stays first, so this cannot restore a
        // devnet identity into a mainnet app.
        if (adapter instanceof GenericDiscoveryAdapter && adapter.usesFactory()) {
          let networkHosts = {};
          try {
            const entry = await this.registryClient.getWalletEntry(String(session.walletId));
            networkHosts = entry.adapter?.networkHosts ?? {};
          } catch {
            // Not in the registry — leave empty; resolveOfficial throws a clear,
            // network-named error and restore falls through to as-is as before.
          }
          adapter.setNetworkHosts(networkHosts);
          try {
            adapter.resolveOfficial(session.network);
          } catch {
            // Host still not resolvable — restore falls through to as-is, unchanged.
          }
        }

        let restored: Session | null;
        try {
          restored = await adapter.restore(ctx, {
            ...session,
            encrypted,
          });
        } catch (error) {
          if (!current()) return this.activeSession;
          // Only the wallet's own "this session is over" deletes the saved
          // session. A wallet that could not be reached keeps it for a retry.
          if (!restoreFailureEndsSession(error)) return this.deferRestore(session, error, correlationId);
          restored = null;
        }
        if (!current()) return this.activeSession;

        // A restore may refresh metadata, but must not silently change identity
        // or switch networks behind a persisted application session.
        if (restored && restored.partyId === session.partyId && !detectNetworkMismatch(session.network, restored.network)) {
          this.setActiveSession(restored);
          this.activeSessionNeedsProbe = false; // adapter.restore already live-probed
          // Persist restored session (may have updated metadata)
          await this.persistSession(restored);
          if (!current()) return this.activeSession;

          // Track successful restore
          this.telemetry?.increment?.(METRICS.SESSIONS_RESTORED);
          this.telemetry?.increment?.(METRICS.WALLET_CONNECT_SUCCESS);

          // Emit session:connected event with reason="restore"
          this.emit('session:connected', {
            type: 'session:connected',
            session: restored,
            reason: 'restore',
          }, correlationId);
          return restored;
        } else if (!restored && this.adapters.get(session.walletId) !== adapter) {
          // The adapter was replaced or detached while restoring (for example a
          // newer client took over a shared wallet runtime). Its "no session"
          // says nothing about the saved one, so keep it.
          return null;
        } else {
          // Restore failed - clear session (unless it is another tab's).
          if (fromOtherTab) return null;
          await this.removeSession(session.sessionId);
          this.emit('session:expired', {
            type: 'session:expired',
            sessionId: session.sessionId,
          }, correlationId);
          return null;
        }
      }

      if (this.nativeOwner && !adapter) {
        // A catalog entry that does not list this network never yields an
        // adapter here (a session saved before the entry dropped the network):
        // end it once instead of retrying it forever.
        const entry = (await this.registryClient.getRegistry().catch(() => null))
          ?.wallets.find((wallet) => wallet.id === String(session.walletId));
        if (!current()) return this.activeSession;
        if (entry && !this.listsNetwork(entry.supportedNetworks) && !this.listsNetwork(entry.additionalNetworks)) {
          await this.removeSession(session.sessionId);
          this.emit('session:expired', { type: 'session:expired', sessionId: session.sessionId }, correlationId);
          return null;
        }
        // The wallet is not available yet: an extension that has not announced,
        // an adapter the app registers after an await, a catalog that could not
        // be fetched. Keep the saved session and restore it once it appears.
        return this.deferRestore(session, 'wallet not available', correlationId);
      }
      if (this.nativeOwner && adapter && nativeOwnerBindings.has(adapter)) {
        if (fromOtherTab) return null;
        await this.removeSession(session.sessionId);
        this.emit('session:expired', { type: 'session:expired', sessionId: session.sessionId }, correlationId);
        return null;
      }

      // Legacy compatibility only: if restore not supported, use stored session as-is.
      // (Some adapters don't support restore but session metadata is still valid)
      this.setActiveSession(session);
      // Revived WITHOUT a live probe — e.g. a configured-announce wallet whose
      // adapter isn't registered yet (it's born lazily in aggregateAnnouncedWallets).
      // Flag it so that adapter, once created, re-validates this session via status().
      this.activeSessionNeedsProbe = true;
      return session;
    } catch (err) {
      // Corrupt or legacy plaintext caches cannot authenticate a restore. A
      // superseded restore must not clear a newer connection's queued storage.
      if (!current()) return this.activeSession;
      if (!fromOtherTab) await this.removeSession();
      this.log('warn', 'session:restore_failed', 'Failed to restore session', {
        error: err instanceof Error ? err.message : String(err),
      }, correlationId);
      return null;
    }
  }

  /**
   * Keep a saved session the wallet could not be asked about yet, and check it
   * again when the wallet may have become reachable (its adapter registered, an
   * extension announced, the wallet list re-read, the page back online or
   * visible). Nothing is emitted: the session is neither connected nor ended.
   */
  private deferRestore(session: Session, reason: unknown, correlationId: string): null {
    this.deferredRestore = session.walletId;
    this.log('info', 'session:restore_deferred', 'Saved session kept for a retry', {
      walletId: String(session.walletId),
      reason: reason instanceof Error ? reason.message : String(reason),
    }, correlationId);
    return null;
  }

  /** Check a deferred saved session again (see {@link deferRestore}). */
  private retryDeferredRestore(walletId?: WalletId): void {
    const pending = this.deferredRestore;
    if (!pending || (walletId !== undefined && walletId !== pending)) return;
    if (this.destroyed || this.restorationBlocked || this.activeSession) {
      this.deferredRestore = null;
      return;
    }
    if (this.restoreTask) {
      // A running restore decides first; retry only if it deferred again.
      void this.restoreTask.then(() => this.retryDeferredRestore(walletId), () => {});
      return;
    }
    this.deferredRestore = null;
    void this.restoreSession().catch(() => {});
  }

  /**
   * Update registry status and emit event
   */
  private updateRegistryStatus(): void {
    const status = this.registryClient.getStatus();
    if (status) {
      // Track registry metrics
      if (status.source === 'network') {
        this.telemetry?.increment?.(METRICS.REGISTRY_FETCH);
      } else if (status.source === 'cache') {
        this.telemetry?.increment?.(METRICS.REGISTRY_CACHE_HIT);
      }
      if (status.stale) {
        this.telemetry?.increment?.(METRICS.REGISTRY_STALE);
      }

      this.emit('registry:status', {
        type: 'registry:status',
        status: {
          source: status.source,
          verified: status.verified,
          channel: status.channel,
          sequence: status.sequence,
          stale: status.stale,
          fetchedAt: status.fetchedAt,
          etag: status.etag,
          error: status.error,
        },
      });
    }
  }

  /**
   * Get registry status
   */
  getRegistryStatus(): RegistryStatus | null {
    return this.registryClient.getStatus();
  }

  /**
   * Emit event to handlers
   */
  /**
   * Central structured log. Filters by the configured level here, before the adapter
   * is called, so adapters never filter themselves; skips entirely when no real
   * logger was configured (the no-op default), so a silent client pays only a check.
   * Every line carries a machine readable payload `{ event, correlationId?, ...fields }`.
   * Privacy: callers pass only non identifying fields, the same rule as telemetry.
   */
  private log(
    level: EmittableLevel,
    event: string,
    message: string,
    fields?: Record<string, unknown>,
    correlationId?: string
  ): void {
    if (this.logger instanceof DefaultLogger) return;
    if (!shouldLog(level, this.logLevel)) return;
    const payload: Record<string, unknown> = {
      event,
      ...(correlationId ? { correlationId } : {}),
      ...(fields ?? {}),
    };
    switch (level) {
      case 'debug':
        this.logger.debug(message, payload);
        break;
      case 'info':
        this.logger.info(message, payload);
        break;
      case 'warn':
        this.logger.warn(message, payload);
        break;
      case 'error':
        this.logger.error(message, payload);
        break;
    }
  }

  private emit<T extends PartyLayerEvent>(
    event: T['type'],
    payload: T,
    correlationId?: string
  ): void {
    // Track error metrics
    if (event === 'error' && 'error' in payload) {
      const error = payload.error as { code?: string };
      if (error.code) {
        this.telemetry?.increment?.(errorMetricName(error.code));
      }
    }

    // Bridge every emitted event into telemetry exactly once, from this single
    // central path, so no event type can bypass it. Only privacy safe properties
    // are sent (see event-telemetry). Skipped when no adapter was configured (the
    // default no-op telemetry), so an unconfigured client only pays an instanceof
    // check and behaves exactly as before.
    if (this.telemetry && !(this.telemetry instanceof DefaultTelemetry)) {
      this.telemetry.track(event, eventTelemetryProperties(payload));
    }

    // Bridge the same event into one structured log line, reusing the safe fields.
    // The correlation id, when present, ties this event to its operation.
    this.log(eventLogLevel(event), event, event, eventTelemetryProperties(payload), correlationId);

    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(payload);
        } catch (err) {
          this.log('error', 'event:handler_error', 'Error in event handler', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }
}
