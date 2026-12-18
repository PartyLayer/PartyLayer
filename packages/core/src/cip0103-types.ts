/**
 * CIP-0103 dApp Standard — Canonical Type Definitions
 *
 * These types are the verbatim representation of the CIP-0103 specification.
 * They live in @partylayer/core so both @partylayer/provider and @partylayer/sdk
 * can reference them without circular dependencies.
 *
 * Reference: https://github.com/canton-foundation/cips/blob/main/cip-0103/cip-0103.md
 *
 * IMPORTANT: Do not add PartyLayer-specific fields or aliases.
 * These types represent the standard exactly.
 */

// ─── Provider Primitives ─────────────────────────────────────────────────────

export type CIP0103EventListener<T = unknown> = (...args: T[]) => void;

export type CIP0103RequestParams = unknown[] | Record<string, unknown>;

export interface CIP0103RequestPayload {
  method: string;
  params?: CIP0103RequestParams;
}

// ─── Provider Interface ──────────────────────────────────────────────────────

export interface CIP0103Provider {
  request<T = unknown>(args: CIP0103RequestPayload): Promise<T>;
  on<T = unknown>(event: string, listener: CIP0103EventListener<T>): CIP0103Provider;
  emit<T = unknown>(event: string, ...args: T[]): boolean;
  removeListener<T = unknown>(
    event: string,
    listenerToRemove: CIP0103EventListener<T>,
  ): CIP0103Provider;
}

// ─── Connection ──────────────────────────────────────────────────────────────

/**
 * `ConnectResult` (openrpc-dapp-api.json 0.5.0): `isConnected` and
 * `isNetworkConnected` are both required.
 */
export interface CIP0103ConnectResult {
  isConnected: boolean;
  reason?: string;
  isNetworkConnected: boolean;
  networkReason?: string;
  /** Async (remote) wallets: the page where the user completes the login. */
  userUrl?: string;
}

// ─── Network (CAIP-2) ────────────────────────────────────────────────────────

export interface CIP0103Network {
  /** CAIP-2 network identifier, e.g. "canton:da-mainnet" */
  networkId: string;
  /** JSON Ledger API endpoint (if available) */
  ledgerApi?: string;
  /** Access token for Ledger API (if available) */
  accessToken?: string;
}

// ─── Accounts ────────────────────────────────────────────────────────────────

/**
 * Wallet status. openrpc-dapp-api.json 0.5.0 defines `initialized`,
 * `allocated` and `removed`. `initializing` is the spelling in the CIP's
 * prose table and is kept so values written against it still type-check.
 */
export type CIP0103AccountStatus = 'initialized' | 'allocated' | 'removed' | 'initializing';

/** `Wallet` (openrpc-dapp-api.json 0.5.0). */
export interface CIP0103Account {
  primary: boolean;
  partyId: string;
  status: CIP0103AccountStatus;
  hint: string;
  publicKey: string;
  namespace: string;
  /** CAIP-2 network identifier */
  networkId: string;
  signingProviderId: string;
  externalTxId?: string;
  topologyTransactions?: string;
  /** True when no signing provider matched the party's namespace. */
  disabled?: boolean;
  reason?: string;
}

/**
 * Fields PartyLayer adds to an account it reports, outside the standard.
 * Present only when the wallet reported them.
 */
export interface PartyLayerAccountExtension {
  /**
   * Wallet-reported payout preapproval (fund-safety signal). When true, a payout
   * to this party lands directly; when false/absent, it may strand as an
   * unaccepted offer. Passthrough of what the wallet reports; absent when the
   * wallet does not report it. Do not infer this from outcomes.
   */
  hasPreapproval?: boolean;
  /** Admin party ids that can administer the payout preapproval (wallet-reported). */
  utilityPreapprovalAdmins?: string[];
}

// ─── Status ──────────────────────────────────────────────────────────────────

export type CIP0103ProviderType = 'browser' | 'desktop' | 'mobile' | 'remote';

/** `Provider` (openrpc-dapp-api.json 0.5.0). */
export interface CIP0103ProviderInfo {
  id: string;
  /** dApp API version */
  version?: string;
  providerType: CIP0103ProviderType;
  /** The wallet's URL (remote wallets). */
  url?: string;
  /** A user interface URL. */
  userUrl?: string;
}

/** `StatusEvent`: the result of `status`, and the payload of `statusChanged` and `connected`. */
export interface CIP0103StatusEvent {
  connection: CIP0103ConnectResult;
  provider: CIP0103ProviderInfo;
  network?: CIP0103Network;
  session?: {
    accessToken: string;
    userId: string;
  };
}

// ─── Transaction Lifecycle ───────────────────────────────────────────────────

export type CIP0103TxStatus = 'pending' | 'signed' | 'executed' | 'failed';

/**
 * `FailureError`: why a transaction or a message signature failed, as a
 * JSON-RPC error object with a CIP-0103 code (4001 user rejection, -32003
 * rejected by the signing provider or the ledger, ...).
 */
export interface CIP0103FailureError {
  code: number;
  message: string;
  data?: unknown;
}

export interface CIP0103TxPendingPayload {
  status: 'pending';
  commandId: string;
}

export interface CIP0103TxSignedPayload {
  status: 'signed';
  commandId: string;
  payload: {
    signature: string;
    signedBy: string;
    party: string;
  };
}

export interface CIP0103TxExecutedPayload {
  status: 'executed';
  commandId: string;
  payload: {
    updateId: string;
    completionOffset: number;
  };
}

export interface CIP0103TxFailedPayload {
  status: 'failed';
  commandId: string;
  error?: CIP0103FailureError;
}

export type CIP0103TxChangedEvent =
  | CIP0103TxPendingPayload
  | CIP0103TxSignedPayload
  | CIP0103TxExecutedPayload
  | CIP0103TxFailedPayload;

/** `prepareExecuteAndWait` result. */
export interface CIP0103PrepareExecuteAndWaitResult {
  tx: CIP0103TxExecutedPayload;
}

// ─── Message signature lifecycle (messageSignature event) ───────────────────

export interface CIP0103MessageSignaturePendingEvent {
  status: 'pending';
  messageId: string;
}

export interface CIP0103MessageSignatureSignedEvent {
  status: 'signed';
  messageId: string;
  signature: string;
}

export interface CIP0103MessageSignatureFailedEvent {
  status: 'failed';
  messageId: string;
  error?: CIP0103FailureError;
}

export type CIP0103MessageSignatureEvent =
  | CIP0103MessageSignaturePendingEvent
  | CIP0103MessageSignatureSignedEvent
  | CIP0103MessageSignatureFailedEvent;

// ─── Ledger API ──────────────────────────────────────────────────────────────

export interface CIP0103LedgerApiRequest {
  // Canonical CIP-0103 dApp API shape (splice-wallet-kernel LedgerApiRequest):
  // LOWER-case verb enum + an OBJECT body.
  requestMethod: 'get' | 'post' | 'patch' | 'put' | 'delete';
  resource: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  path?: Record<string, unknown>;
}

/**
 * `LedgerApiResult` (openrpc-dapp-api.json 0.5.0): the JSON Ledger API
 * response body as a parsed object. The `{ response: string }` envelope was
 * the shape of `@canton-network/dapp-sdk` 0.x; `client.ledgerApi` in
 * `@partylayer/sdk` still returns that envelope, the CIP-0103 provider does not.
 */
export type CIP0103LedgerApiResponse = Record<string, unknown>;

// ─── Sign Message ────────────────────────────────────────────────────────────

export interface CIP0103SignMessageRequest {
  message: string;
}

/** `SignMessageResult` (openrpc-dapp-api.json 0.5.0). */
export interface CIP0103SignMessageResult {
  signature: string;
}

// ─── Error Model ─────────────────────────────────────────────────────────────

export interface CIP0103ProviderRpcError {
  code: number;
  message: string;
  data?: unknown;
}

// ─── Canonical Method Names ──────────────────────────────────────────────────

/**
 * The CIP-0103 surface this SDK speaks.
 *
 * NOT the specification's prose method table. This list is a superset of it by
 * one entry, and that is deliberate; see PREPARE_EXECUTE_AND_WAIT below. For the
 * spec's table, which is what we assert against other people's wallets, use
 * CIP0103_MANDATORY_METHODS.
 */
export const CIP0103_METHODS = {
  CONNECT: 'connect',
  DISCONNECT: 'disconnect',
  IS_CONNECTED: 'isConnected',
  STATUS: 'status',
  GET_ACTIVE_NETWORK: 'getActiveNetwork',
  LIST_ACCOUNTS: 'listAccounts',
  GET_PRIMARY_ACCOUNT: 'getPrimaryAccount',
  SIGN_MESSAGE: 'signMessage',
  PREPARE_EXECUTE: 'prepareExecute',
  LEDGER_API: 'ledgerApi',
  /**
   * In the normative OpenRPC description of the synchronous dApp API
   * (splice-wallet-kernel api-specs/openrpc-dapp-api.json 0.5.0), returning
   * `{ tx: TxChangedExecutedEvent }`, but ABSENT from the method table in the
   * CIP-0103 prose, where `prepareExecute` returns void and the outcome
   * arrives as a `txChanged` event. The remote (async) API does not define it;
   * a client builds it from `prepareExecute` plus `txChanged`.
   *
   * So it belongs in the surface we speak, and NOT in what we require of a
   * wallet: CIP0103_MANDATORY_METHODS keeps the prose table's ten methods.
   * Do not remove it to "match the standard".
   */
  PREPARE_EXECUTE_AND_WAIT: 'prepareExecuteAndWait',
} as const;

export type CIP0103Method = (typeof CIP0103_METHODS)[keyof typeof CIP0103_METHODS];

/**
 * The methods the CIP-0103 specification mandates. Exactly ten.
 *
 * WRITTEN OUT, NOT DERIVED, and that is the whole point. This used to be
 * `Object.values(CIP0103_METHODS)`, which quietly coupled two different things:
 * the surface this SDK speaks, and the surface we hold other people's wallets
 * to.
 *
 * This list is the yardstick. The conformance suite we publish iterates it and
 * a wallet vendor reads the resulting report. Deriving it from CIP0103_METHODS
 * means our own extensions arrive in that report as their obligations, which is
 * us telling another team the standard requires something it does not. That is
 * the same class of error as the wallet-support claim retracted in
 * CONTRIBUTING.md, "A document citing no source outside itself is not
 * evidence", and it reaches further because it arrives as a test result.
 *
 * So: add to CIP0103_METHODS when this SDK learns to speak something new. Add
 * here only when the SPECIFICATION changes, citing the change.
 * `cip0103-mandatory-methods.test.ts` fails if the two are recoupled.
 */
export const CIP0103_MANDATORY_METHODS: readonly CIP0103Method[] = [
  // Written out, not derived and not referenced off CIP0103_METHODS. Both
  // alternatives were measured: referencing the members keeps that object alive
  // in every consumer's bundle and cost MORE than repeating the strings, which
  // minify and gzip well next to their own copies in the object literal.
  // PREPARE_EXECUTE_AND_WAIT is absent on purpose; see above.
  'connect',
  'disconnect',
  'isConnected',
  'status',
  'getActiveNetwork',
  'listAccounts',
  'getPrimaryAccount',
  'signMessage',
  'prepareExecute',
  'ledgerApi',
] as const;

// ─── Canonical Event Names ───────────────────────────────────────────────────

export const CIP0103_EVENTS = {
  STATUS_CHANGED: 'statusChanged',
  ACCOUNTS_CHANGED: 'accountsChanged',
  TX_CHANGED: 'txChanged',
  /**
   * Async (remote) wallets only: emitted once the login a `userUrl` started
   * completes. The payload is a `StatusEvent`, like `statusChanged`.
   */
  CONNECTED: 'connected',
  /** Lifecycle of a message signature (`pending`, `signed`, `failed`). */
  MESSAGE_SIGNATURE: 'messageSignature',
} as const;

export type CIP0103Event = (typeof CIP0103_EVENTS)[keyof typeof CIP0103_EVENTS];
