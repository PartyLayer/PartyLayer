/**
 * @partylayer/sdk
 * Main SDK for PartyLayer - Public API
 * 
 * This package exports the public API that dApps should use.
 * All internal implementation details are hidden.
 * 
 * References:
 * - Wallet Integration Guide: https://docs.digitalasset.com/integrate/devnet/index.html
 * - Signing transactions from dApps: https://docs.digitalasset.com/integrate/devnet/signing-transactions-from-dapps/index.html
 * - OpenRPC dApp API spec: https://github.com/hyperledger-labs/splice-wallet-kernel/blob/main/api-specs/openrpc-dapp-api.json
 */

// Public API
export { createPartyLayer, PartyLayerClient } from './client';
export { createWalletLedgerReader } from './wallet-ledger-reader';
export { parseLedgerApiResponse, readLedgerOffset, LedgerApiResponseError } from './ledger-response';
export { createApplicationLedgerReader } from './application-ledger-reader';
export type { ApplicationLedgerReaderOptions } from './application-ledger-reader';
export type {
  WalletLedgerClient, WalletLedgerReader, WalletLedgerReaderOptions, WalletHoldingsSnapshot, WalletHoldingsV2Snapshot,
  WalletTransactionReference, WalletTransactionConfirmation,
  ConfirmTransactionOptions, LedgerTransactionView, ResolveCommandOptions, CommandResolution, CompletionsBudget,
} from './wallet-ledger-reader';
// A2 — announce discovery: dynamic adapter for announce-only wallets without a
// first-party adapter (canonical providerId `browser:ext:<id>`, provider.md).
export {
  GenericAnnounceAdapter,
  announcedWalletId,
  ANNOUNCED_WALLET_ID_PREFIX,
  type GenericAnnounceAdapterArgs,
} from './announce-adapter';
// Generic bridge for an app-supplied official @canton-network core-wallet-discovery
// ProviderAdapter (e.g. Walley) — popup/remote wallets, no wallet-specific package.
export {
  GenericDiscoveryAdapter,
  getDiscoveryCapabilities,
  type GenericDiscoveryAdapterArgs,
} from './discovery-adapter';
// Window rules for an app-supplied discovery factory with no hosted profile.
export { configureWindowRules, type GenericWindowRules } from './hosted-window';
// Remote CIP-0103 wallets reached by URL (a Splice Wallet Gateway, a saved wallet
// URL), with no second discovery client beside PartyLayer.
export { createRemoteWalletAdapter, type RemoteWalletAdapterOptions } from './remote-wallet';
// Backward compatibility aliases
export { createPartyLayer as createCantonConnect, PartyLayerClient as CantonConnectClient } from './client';
// Internal API (for adapter registration - will be hidden in future)
export type { PartyLayerClient as _PartyLayerClientInternal } from './client';
export { DEFAULT_REGISTRY_URL } from './config';
export type { PartyLayerConfig, PartyLayerConfig as CantonConnectConfig, ConnectOptions, WalletFilter, AdapterClass } from './config';
export type {
  PartyLayerEvent,
  PartyLayerEvent as CantonConnectEvent,
  EventHandler,
  PartyLayerEventType,
  PartyLayerEventOf,
  PartyLayerEventListener,
  RegistryUpdatedEvent,
  SessionConnectedEvent,
  SessionDisconnectedEvent,
  SessionExpiredEvent,
  TxStatusEvent,
  WalletsChangedEvent,
  ErrorEvent,
} from './events';

// Re-export core types
export type {
  WalletId,
  PartyId,
  SessionId,
  NetworkId,
  CapabilityKey,
  WalletInfo,
  Session,
  SignedMessage,
  SignedTransaction,
  TxReceipt,
  TransactionStatus,
} from '@partylayer/core';

// Re-export error types
export {
  PartyLayerError,
  PartyLayerError as CantonConnectError,
  WalletNotFoundError,
  AdapterNotRegisteredError,
  WalletNotInstalledError,
  UserRejectedError,
  OriginNotAllowedError,
  SessionExpiredError,
  CapabilityNotSupportedError,
  TransportError,
  RegistryFetchFailedError,
  RegistryVerificationFailedError,
  RegistrySchemaInvalidError,
  InternalError,
  TimeoutError,
  PopupBlockedError,
  SubmissionOutcomeUnknownError,
  // Every class docs/errors.md lists, so an app needs only @partylayer/sdk.
  NetworkMismatchError,
  InsufficientTrafficError,
  SynchronizerError,
  WalletRefusedError,
  TransactionRejectedError,
  InvalidRequestError,
  RateLimitedError,
} from '@partylayer/core';
export type { ErrorCode } from '@partylayer/core';
// WalletConnect needs the app's own project id. Check one before passing it,
// or to show setup guidance in a custom picker.
export {
  getWalletConnectSetup,
  getWalletConnectOptionSetup,
  WalletConnectSetupError,
  WALLETCONNECT_SETUP_URL,
  WALLETCONNECT_SETUP_DOCS_URL,
} from '@partylayer/core';
export type { WalletConnectSetup, WalletConnectSetupIssue } from '@partylayer/core';
// One receipt contract for every wallet result, so apps that import only the
// SDK can read receipts and Canton update ids the same way the adapters do.
export { normalizeWalletReceipt, assertReceiptCorrelation, isCantonUpdateId } from '@partylayer/core';
export type { NormalizedTxReceipt, WalletReceiptOptions } from '@partylayer/core';

// Re-export adapter types (for adapter developers)
export type {
  WalletAdapter,
  OfficialProviderAdapter,
  OfficialAdapterFactory,
  NetworkHosts,
  AdapterContext,
  AdapterDetectResult,
  AdapterConnectResult,
  SignMessageParams,
  SignTransactionParams,
  SubmitTransactionParams,
  LedgerApiParams,
  LedgerApiResult,
  TransferIntent,
  TransferResult,
  TokenInstrumentId,
} from '@partylayer/core';
// Typed-transfer helpers: the field allowlist and the normalizer every adapter
// builds its wallet request through.
export { toTransferIntent, TRANSFER_INTENT_FIELDS } from '@partylayer/core';
// The structural guards for the above (apps rarely need them, but they are part
// of the official-adapter contract the bridge consumes).
export { isOfficialProviderAdapter, isOfficialAdapterFactory } from '@partylayer/core';

// Re-export registry status type
export type { RegistryStatus } from '@partylayer/registry-client';

// Standards-first CIP-0103 wallet detection (registry-driven)
export {
  matchesProviderDetection,
  findMatchingWallet,
  findMatchingWalletInfo,
  deriveGenericWalletName,
  isCip0103Native,
} from '@partylayer/registry-client';
export type {
  Cip0103StatusForDetection,
  Cip0103Support,
  ProviderDetection,
  ProviderMatcher,
} from '@partylayer/registry-client';

// Re-export adapter classes (for advanced usage). dApps don't need them: the
// default client reaches every default wallet through the registry. LoopAdapter,
// NightlyAdapter, ConsoleAdapter and SendAdapter are deprecated.
export {
  ConsoleAdapter,
  LoopAdapter,
  Cantor8Adapter,
  NightlyAdapter,
  BronAdapter,
  SendAdapter,
  getBuiltinAdapters,
} from './builtin-adapters';

// Re-export Bron adapter config types (for advanced usage)
export { completeBronAuthorization } from './bron-authorization';
export type {
  BronAdapterConfig,
  BronAuthConfig,
  BronApiConfig,
} from './builtin-adapters';

// Telemetry and metrics (0.3.0+)
export type { TelemetryConfig } from './config';
export type { SessionCallOptions } from './config';
export {
  MetricsTelemetryAdapter,
  createTelemetryAdapter,
  isTelemetryConfig,
} from './metrics-telemetry';

// Re-export metrics constants from core
export {
  METRICS,
  ENABLEMENT_METRICS,
  ERROR_METRICS,
  REGISTRY_METRICS,
  errorMetricName,
} from '@partylayer/core';
export type { MetricName, MetricsPayload } from '@partylayer/core';

// CIP-0103 Provider support
export {
  createProviderBridge,
  PartyLayerProvider,
  ProviderRpcError,
  RPC_ERRORS,
  JSON_RPC_ERRORS,
  discoverInjectedProviders,
  waitForProvider,
  isCIP0103Provider,
  CIP0103EventBus,
  toCAIP2Network,
  fromCAIP2Network,
  isValidCAIP2,
  CANTON_NETWORKS,
  CIP0103_METHODS,
  CIP0103_MANDATORY_METHODS,
  CIP0103_EVENTS,
} from '@partylayer/provider';

export type {
  CIP0103Provider,
  CIP0103ConnectResult,
  CIP0103StatusEvent,
  CIP0103Account,
  CIP0103Network,
  CIP0103TxChangedEvent,
  CIP0103TxStatus,
  CIP0103Method,
  CIP0103Event,
  DiscoveredProvider,
  PartyLayerProviderOptions,
} from '@partylayer/provider';

export type { WalletConnectAdapterConfig, WalletConnectOption } from '@partylayer/core';
