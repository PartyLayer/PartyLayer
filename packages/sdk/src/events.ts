/**
 * Event types for PartyLayer SDK
 */

import type {
  Session,
  SessionId,
  TransactionHash,
  TransactionStatus,
} from '@partylayer/core';

/**
 * Registry updated event
 */
export interface RegistryUpdatedEvent {
  type: 'registry:updated';
  channel: 'stable' | 'beta';
  version: string;
}

/**
 * Registry status event
 */
export interface RegistryStatusEvent {
  type: 'registry:status';
  status: {
    source: 'network' | 'cache';
    verified: boolean;
    channel: 'stable' | 'beta';
    sequence: number;
    stale: boolean;
    fetchedAt: number;
    etag?: string;
    error?: Error;
  };
}

/**
 * Session connected event
 */
export interface SessionConnectedEvent {
  type: 'session:connected';
  session: Session;
  /**
   * Why the session is (again) connected: `connect` for a new connection,
   * `restore` for a saved session restored after a reload, `accountChanged` or
   * `networkChanged` when the wallet moved the session to another party or
   * network, `refreshed` when the wallet re-confirmed the same identity.
   */
  reason?: 'connect' | 'restore' | 'accountChanged' | 'networkChanged' | 'refreshed';
}

/**
 * Session disconnected event
 */
export interface SessionDisconnectedEvent {
  type: 'session:disconnected';
  sessionId: SessionId;
  /**
   * `disconnect` when the application called `disconnect()`; `switched` when
   * another wallet's connection replaced this session; `other_tab` when another
   * tab of this origin connected a different session or logged out (this tab
   * follows it; the wallet is not disconnected). Absent when the wallet ended
   * it.
   */
  reason?: string;
}

/**
 * Session expired event
 */
export interface SessionExpiredEvent {
  type: 'session:expired';
  sessionId: SessionId;
}

/**
 * Network mismatch event — the connected wallet's effective network differs
 * from the dApp's configured network. Emitted under ALL policies (informational);
 * `enforced` is true when the active policy ('guard' | 'strict') will block.
 */
export interface SessionNetworkMismatchEvent {
  type: 'session:networkMismatch';
  sessionId: SessionId;
  /** dApp-configured (expected) network, CAIP-2 normalized. */
  expected: string;
  /** Wallet-reported (actual) network, CAIP-2 normalized. */
  actual: string;
  /** Whether the active policy will block (guard|strict) vs. detect-only (off). */
  enforced: boolean;
}

/**
 * Transaction status event
 */
export interface TxStatusEvent {
  type: 'tx:status';
  sessionId: SessionId;
  /**
   * The transaction id, when the wallet reported one. Optional for the same
   * reason as `TxReceipt.transactionHash`, which is where it comes from: a
   * wallet with no hash to give produces an event with no id, and saying so
   * beats emitting an invented one. Prefer reading `updateId` off the receipt
   * when you need a ledger identifier.
   */
  txId?: TransactionHash;
  status: TransactionStatus;
  /** Command id the wallet reported for this transaction, when it reported one. */
  commandId?: string;
  /**
   * The command id the caller passed as `SessionCallOptions.requestCommandId`.
   * Lets a caller match this event to its own request when the wallet reports
   * the transaction under a different command id. Kept out of `raw`, which is
   * only ever what the wallet returned.
   */
  requestCommandId?: string;
  /** Canton ledger update id, present only when the wallet reported a real one. */
  updateId?: string;
  /**
   * `'wallet'` when the wallet pushed this update through its own event stream
   * (for example Loop's transaction hook or a CIP-0103 `txChanged`); absent for
   * the statuses the client derives from its own calls.
   */
  source?: 'wallet';
  raw?: unknown;
}

/**
 * Error event
 */
export interface ErrorEvent {
  type: 'error';
  error: Error;
}

/**
 * Wallet-list changed event — the set of listable wallets changed since the last
 * `listWallets()` (e.g. a wallet announced late via `canton:announceProvider`,
 * after the picker already loaded). SIGNAL-ONLY: it carries no wallet payload
 * because `listWallets()` does registry-merge + discovery-gating + identity-
 * bridging + filtering that a raw announce doesn't reflect — the authoritative
 * read is to re-call `listWallets()` (mirrors EIP-6963/mipd: store emits, UI
 * re-reads). Emitted debounced (coalesces a burst into one). Never emitted when
 * nothing announces (byte-identical idle).
 */
export interface WalletsChangedEvent {
  type: 'wallets:changed';
  /**
   * Why the list changed: `'announced'` for late/inject-time announce
   * discovery, `'registered'` for an adapter added with
   * `client.registerAdapter`.
   */
  reason: 'announced' | 'registered';
}

/**
 * All event types
 */
export type PartyLayerEvent =
  | RegistryUpdatedEvent
  | RegistryStatusEvent
  | SessionConnectedEvent
  | SessionDisconnectedEvent
  | SessionExpiredEvent
  | SessionNetworkMismatchEvent
  | TxStatusEvent
  | WalletsChangedEvent
  | ErrorEvent;

/**
 * Event handler type
 */
export type EventHandler<T extends PartyLayerEvent = PartyLayerEvent> = (
  event: T
) => void | Promise<void>;

/** Every event name `client.on` accepts. */
export type PartyLayerEventType = PartyLayerEvent['type'];

/** The event object delivered for one event name, e.g. `PartyLayerEventOf<'session:connected'>`. */
export type PartyLayerEventOf<K extends PartyLayerEventType> = Extract<PartyLayerEvent, { type: K }>;

/**
 * Handler for one event name, inferred from the name. Its return value is
 * ignored, so `(e) => list.push(e)` is accepted.
 */
export type PartyLayerEventListener<K extends PartyLayerEventType> = (event: PartyLayerEventOf<K>) => unknown;
