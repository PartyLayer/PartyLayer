# Event Specification

> Published on the docs site: [partylayer.xyz/docs/events](https://partylayer.xyz/docs/events).

This document defines the event payloads emitted by PartyLayer SDK.

## Event System Overview

PartyLayer uses a typed event system for state changes:

```typescript
client.on('session:connected', (event) => {
  console.log('Connected:', event.session.partyId);
});

// Unsubscribe
const unsubscribe = client.on('error', handler);
unsubscribe();
```

---

## Event Types

### session:connected

Emitted when a wallet connection is established (new or restored).

```typescript
interface SessionConnectedEvent {
  type: 'session:connected';
  session: Session;
  reason?: 'connect' | 'restore' | 'accountChanged' | 'networkChanged' | 'refreshed';
}

interface Session {
  sessionId: SessionId;
  walletId: WalletId;
  partyId: PartyId;
  network: NetworkId;
  createdAt: number;          // Unix timestamp (ms)
  expiresAt?: number;         // Unix timestamp (ms), optional
  origin: string;             // Origin that created session
  capabilitiesSnapshot: CapabilityKey[];
  metadata?: Record<string, string>;
}
```

**Triggered by:**
- `client.connect()` success (`reason: 'connect'`)
- Session restore on SDK initialization (`reason: 'restore'`)
- The wallet moving the session to another party or network (`reason: 'accountChanged'` or `'networkChanged'`), or re-confirming the same identity (`reason: 'refreshed'`)

Use `reason` to skip welcome messages and connect analytics on a reload or an account change.

A saved session whose wallet cannot be reached at reload (offline, a slow gateway, an extension that has not announced yet, an adapter the app registers after an `await`) is kept, not expired. It is restored, with `reason: 'restore'`, once the wallet can be reached: when its adapter is registered, the extension announces, `listWallets()` runs again, or the page comes back online or becomes visible.

**Metrics mapping:**
- `wallet_connect_success` +1
- `sessions_created` +1 (new connection only)
- `sessions_restored` +1 (restore only)

---

### session:disconnected

Emitted when a wallet is disconnected.

```typescript
interface SessionDisconnectedEvent {
  type: 'session:disconnected';
  sessionId: SessionId;
  reason?: string; // 'disconnect' | 'switched'; absent when the wallet ended it
}
```

**Triggered by:**
- `client.disconnect()` call (`reason: 'disconnect'`). The session always ends locally, even when the wallet cannot revoke it. A PartyLayer session store (React, Vue, React Native) reports every such logout to its other tabs, also after a connect made through the client or the modal, and does not reconnect until the next connect.
- A connection to another wallet replacing the session (`reason: 'switched'`)
- The wallet ending the session (no `reason`)

**Metrics mapping:**
- No direct metric (tracked as session lifecycle)

---

### session:expired

Emitted when a session expires.

```typescript
interface SessionExpiredEvent {
  type: 'session:expired';
  sessionId: SessionId;
}
```

**Triggered by:**
- Session expiration check in `getActiveSession()`: emitted once, and with no `session:disconnected`
- A restore the wallet refused: it reports no session, another party or network, or an unauthorized refusal. A wallet that answers without an account and reports `isConnected: false` (an extension that starts disconnected after a reload) refused it too. A wallet that could not be reached does not expire the saved session. A connect click while a silent restore probe is still running ends that probe: a click on the same wallet connects it, and a click on another wallet leaves the saved session in storage, unrestored on this page.

**Metrics mapping:**
- No direct metric (tracked as session lifecycle)

---

### tx:status

Emitted when transaction status changes.

```typescript
interface TxStatusEvent {
  type: 'tx:status';
  sessionId: SessionId;
  txId?: TransactionHash;     // absent when the wallet reported no hash
  status: TransactionStatus;
  commandId?: string;         // the command id the wallet reported
  requestCommandId?: string;  // your SessionCallOptions.requestCommandId
  updateId?: string;          // Canton update id, only when the wallet reported a real one
  source?: 'wallet';          // pushed by the wallet's own event stream
  raw?: unknown;
}

type TransactionStatus = 'pending' | 'submitted' | 'committed' | 'rejected' | 'failed';
```

**Triggered by:**
- `client.signTransaction()` → status: 'pending'
- `client.submitTransaction()` → 'committed' when the receipt names a real ledger update id, otherwise 'submitted'; 'failed' or 'rejected' when the wallet's answer proves it. An unknown outcome reports nothing.
- `client.asProvider().request({ method: 'prepareExecute' | 'prepareExecuteAndWait' })` → the same statuses by the same rules, for every wallet, including browser-native ones.
- The wallet's own transaction events, where the wallet pushes them.

A command is reported as terminal ('committed', 'failed', 'rejected') at most once, and never moves back to 'submitted'.

**Metrics mapping:**
- No direct metric (transaction counts not tracked for privacy)

---

### registry:status

Emitted when registry status changes.

```typescript
interface RegistryStatusEvent {
  type: 'registry:status';
  status: RegistryStatus;
}

interface RegistryStatus {
  source: 'network' | 'cache';
  verified: boolean;
  channel: 'stable' | 'beta';
  sequence: number;
  stale: boolean;
  fetchedAt: number;
  etag?: string;
  error?: PartyLayerError;
}
```

**Triggered by:**
- SDK initialization
- `client.listWallets()` call
- Registry fetch success/failure

**Metrics mapping:**
- `registry_fetch` +1 (when source: 'network')
- `registry_cache_hit` +1 (when source: 'cache')
- `registry_stale` +1 (when stale: true)

---

### error

Emitted when an error occurs during any operation.

```typescript
interface ErrorEvent {
  type: 'error';
  error: Error; // a PartyLayerError for every failure the SDK classifies
}

interface PartyLayerError extends Error {
  code: ErrorCode;
  cause?: unknown;
  details?: Record<string, unknown>;
  isOperational: boolean;
}
```

**Triggered by:**
- Any SDK operation failure

**Metrics mapping:**
- `error_<code>` +1 (e.g., `error_USER_REJECTED`)

---

### session:networkMismatch

Emitted when the connected wallet's effective network differs from the dApp's configured network. Emitted under all policies (informational); `enforced` is true when the active policy (`guard` or `strict`) will block.

```typescript
interface SessionNetworkMismatchEvent {
  type: 'session:networkMismatch';
  sessionId: SessionId;
  expected: string; // dApp-configured network, CAIP-2 normalized
  actual: string;   // wallet-reported network, CAIP-2 normalized
  enforced: boolean; // true under guard|strict, false under off
}
```

**Triggered by:**
- A network mismatch detected at connect or restore time
- The user switching a generic CIP-0103 wallet to another network while connected (once per change)
- Under `strict` on mainnet, a wallet that did not report its network at all (`actual: 'unreported'`); the connect is refused

A wallet that reports no network (nothing, or `canton:unknown`) and is not tied to one by its host gets a session with `networkReported: false`: its `network` is the dApp's, assumed rather than verified. The wallet ledger reader asks such a wallet for its network again before every read, and so does the client before every write (`submitTransaction`, `requestTransfer`, `signTransaction`, and `prepareExecute` / `prepareExecuteAndWait` on `asProvider()`): a write the wallet now places on another network is refused with `NETWORK_MISMATCH` before anything is sent, and under `networkEnforcement: 'strict'` a write is refused while the network stays unverified: on mainnet while the wallet still names no network, and on any network when the client has no native connection to ask the wallet through. The flag follows the wallet's latest identity report. A confirmation read through the wallet is not a settlement check; use `createApplicationLedgerReader` or your own participant for that.

**Metrics mapping:**
- No direct metric

---

### wallets:changed

Emitted when the available wallet list changes: late or inject-time announce discovery, or an adapter added at runtime.

```typescript
interface WalletsChangedEvent {
  type: 'wallets:changed';
  reason: 'announced' | 'registered';
}
```

**Triggered by:**
- A `canton:announceProvider` wallet appearing after the initial list was built (`'announced'`)
- `client.registerAdapter(...)`, for example a remote wallet URL the user saved (`'registered'`)

**Metrics mapping:**
- No direct metric

---

## Event → Metric Mapping Table

| Event | Condition | Metric |
|-------|-----------|--------|
| `session:connected` | Always | `wallet_connect_success` |
| `session:connected` | New connection | `sessions_created` |
| `session:connected` | Restore | `sessions_restored` |
| `registry:status` | source='network' | `registry_fetch` |
| `registry:status` | source='cache' | `registry_cache_hit` |
| `registry:status` | stale=true | `registry_stale` |
| `error` | Always | `error_<code>` |
| `connect()` call | Always | `wallet_connect_attempts` |
| `restore()` call | Always | `restore_attempts` |

---

## Event telemetry bridge

Separately from the increment-based metrics above, every emitted event is forwarded
once to the configured telemetry adapter through `track(name, properties)`, from a
single central path in the client. The telemetry name is the event's own `type`
string. This is additive: the increment metrics are unchanged, and when no telemetry
adapter is configured the bridge is a no-op.

Only privacy-safe, non-identifying properties are sent. Session ids, party ids,
transaction hashes, origins, and raw wallet payloads are never included; where an
event's only distinguishing field is such an identifier, the property set is empty
and the event count itself is the signal.

| Event | Telemetry properties |
|-------|----------------------|
| `session:connected`      | `walletId`, `network` |
| `session:disconnected`   | (none) |
| `session:expired`        | (none) |
| `session:networkMismatch`| `expected`, `actual`, `enforced` |
| `tx:status`              | `status` |
| `registry:status`        | `source`, `channel`, `verified`, `stale`, `sequence` |
| `registry:updated`       | `channel`, `version` |
| `error`                  | `code` (when the error carries one) |
| `wallets:changed`        | `reason` |

---

## Privacy Guarantees

Event payloads are designed to be privacy-safe:

### Never Included in Events
- Wallet addresses
- Raw party IDs in external payloads
- Transaction payloads
- Signed message content
- User identifiers

### Included (Safe)
- Session IDs (random, not user-identifiable)
- Wallet IDs (e.g., 'console', 'loop')
- Network names (e.g., 'devnet', 'mainnet')
- Error codes (generic categories)
- Timestamps

### Opt-in (Hashed)
- App identifier (SHA-256 hashed)
- Origin (SHA-256 hashed, if enabled)

---

## Subscribing to Events

### Basic Usage

```typescript
// Subscribe
client.on('session:connected', (event) => {
  console.log('Connected:', event.session.partyId);
});

// Subscribe with unsubscribe
const unsubscribe = client.on('error', (event) => {
  const { error } = event;
  console.error('Error:', error instanceof PartyLayerError ? error.code : error.message);
});

// Later: unsubscribe
unsubscribe();
```

### React Integration

```tsx
function MyComponent() {
  const client = usePartyLayer();
  
  useEffect(() => {
    const unsubscribe = client.on('session:expired', () => {
      // Handle expiration
    });
    return unsubscribe;
  }, [client]);
}
```

### Multiple Event Types

```typescript
// Each event type has its own handler
client.on('session:connected', handleConnect);
client.on('session:disconnected', handleDisconnect);
client.on('error', handleError);
```

---

## Event Handler Best Practices

1. **Keep handlers fast** - Don't block on async operations
2. **Handle errors** - Wrap handlers in try-catch
3. **Clean up** - Always unsubscribe when component unmounts
4. **Type safety** - Use TypeScript for event payload types

```typescript
// Good
client.on('error', (event) => {
  try {
    logError(event.error);
  } catch (e) {
    console.error('Handler failed:', e);
  }
});

// Bad - blocks event loop
client.on('session:connected', async (event) => {
  await longRunningOperation(); // Don't do this
});
```
