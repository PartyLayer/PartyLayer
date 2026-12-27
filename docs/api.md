# PartyLayer API Reference

**References:**
- [Wallet Integration Guide](https://docs.digitalasset.com/integrate/devnet/index.html)
- [Signing transactions from dApps](https://docs.digitalasset.com/integrate/devnet/signing-transactions-from-dapps/index.html)
- [OpenRPC dApp API spec](https://github.com/hyperledger-labs/splice-wallet-kernel/blob/main/api-specs/openrpc-dapp-api.json)

---

## createPartyLayer

Creates a new PartyLayer client instance.

```typescript
function createPartyLayer(config: PartyLayerConfig): PartyLayerClient
```

### Configuration

```typescript
interface PartyLayerConfig {
  /** Target network */
  network: NetworkId;
  /** Application info shown to wallets */
  app: {
    name: string;
    origin?: string; // defaults to window.location.origin
  };
  /** Registry URL (default: https://registry.partylayer.xyz) */
  registryUrl?: string;
  /** Registry channel (default: 'stable') */
  channel?: 'stable' | 'beta';
  /**
   * Network-mismatch enforcement policy (default: 'guard'). 'strict' also
   * refuses, on mainnet, a wallet that does not report its network at all.
   */
  networkEnforcement?: 'off' | 'guard' | 'strict';
  /** Custom storage adapter (default: localStorage) */
  storage?: StorageAdapter;
  /** Custom crypto adapter */
  crypto?: CryptoAdapter;
  /** Registry public keys for signature verification */
  registryPublicKeys?: string[];
  /** Optional explicit wallet list; omitted to use the browser's default catalog */
  adapters?: (WalletAdapter | AdapterClass | OfficialProviderAdapter | OfficialAdapterFactory)[];
  /** Announce-based wallet discovery */
  discovery?: {
    announce?: boolean;        // default true in the browser
    announceTimeoutMs?: number; // default ~300
  };
  /** Telemetry configuration or custom adapter */
  telemetry?: TelemetryConfig | TelemetryAdapter;
  /** Custom logger */
  logger?: LoggerAdapter;
  /**
   * `walletConnect({ projectId })` from `@partylayer/adapter-walletconnect`, with your
   * own project id from https://dashboard.reown.com.
   * Omitted, empty or placeholder ids keep WalletConnect hidden.
   */
  walletConnect?: WalletConnectOption;
}
```

#### WalletConnect setup check

WalletConnect needs the application's own project id; PartyLayer never ships a shared one.
`getWalletConnectSetup({ projectId })` reports whether an id can work, and
`getWalletConnectOptionSetup(config.walletConnect)` also checks that the option came from
`@partylayer/adapter-walletconnect`:

```typescript
type WalletConnectSetup =
  | { status: 'ready'; projectId: string } // trimmed
  | {
      status: 'needs-setup';
      issue: 'not-configured' | 'empty-project-id' | 'placeholder-project-id' | 'not-installed';
      message: string;  // what is wrong and how to fix it
      setupUrl: string; // where to fix it
    };
```

The client offers WalletConnect only when the result is `ready`. In a development build
(`NODE_ENV=development`) it logs `message` once with `console.warn`; production builds print nothing.
`new WalletConnectAdapter(config)` throws `WalletConnectSetupError` (with `issue` and `setupUrl`) for
the same ids. See [Enable WalletConnect](https://partylayer.xyz/docs/quick-start#enable-walletconnect).

### Session cryptography

Core 0.16.1 and SDK 0.22.1 require cryptographically secure randomness for new
session identifiers. The browser uses `globalThis.crypto.getRandomValues`.
`generateSessionId()` remains synchronous and throws when that source is unavailable.
Session identifiers correlate client state; they are not application authentication
credentials or proof of ledger authority.

For a native runtime without that global API, supply a `crypto` adapter with
`randomBytes(byteLength)`, returning a `Uint8Array` of exactly the requested length
or a Promise for it. The adapter must use a platform cryptographic random source.
Its encryption key or key handle must never be reused as an identifier. Browser
clients with WebCrypto retain the synchronous connection path needed by popup wallets.

The default crypto adapter uses AES-GCM and requires WebCrypto. It rejects unavailable
cryptography, invalid keys and unauthenticated ciphertext instead of falling back to
plain base64. Valid existing AES-GCM caches remain readable; unsupported legacy cache
records are discarded and require a wallet reconnect. A native custom adapter must
provide authenticated encryption and matching decryption as well as key generation.
Local cache encryption does not establish wallet identity or authorize server
requests; restored state still requires the documented wallet-side validation.

---

## PartyLayerClient

Main client interface for interacting with Canton wallets.

### Methods

#### listWallets

List available wallets from registry and registered adapters.

```typescript
listWallets(filter?: WalletFilter): Promise<WalletInfo[]>
```

**Resilience behavior**: If the registry is unreachable, falls back to generating `WalletInfo` from registered adapters. Adapters that are not in the registry are automatically merged into the results.

#### connect

Connect to a wallet.

```typescript
connect(options?: ConnectOptions): Promise<Session>
```

```typescript
interface ConnectOptions {
  /** Specific wallet ID to connect to */
  walletId?: WalletId;
  /** Prefer installed wallets */
  preferInstalled?: boolean;
  /** Allow only specific wallets */
  allowWallets?: WalletId[];
  /** Required capabilities */
  requiredCapabilities?: string[];
  /** Timeout in milliseconds */
  timeoutMs?: number;
  /** Called with a pairing/display URI (e.g. a WalletConnect wc: URI) before approval */
  onDisplayUri?: (uri: string) => void;
}
```

#### disconnect

Disconnect from the active wallet.

```typescript
disconnect(): Promise<void>
```

#### getActiveSession

Get the current active session.

```typescript
getActiveSession(): Promise<Session | null>
```

#### signMessage

Sign an arbitrary message.

```typescript
signMessage(params: SignMessageParams): Promise<SignedMessage>
```

A CIP-0103 signature does not name the account that made it. A signature that
arrives after the session it was requested for ended (the wallet reported an
account switch or the session expired) is refused with `SESSION_EXPIRED`. The
returned `partyId` is the session's, so a server that relies on the signature
must verify it against that party's public key itself.

#### signTransaction

Sign a transaction.

```typescript
signTransaction(params: SignTransactionParams): Promise<SignedTransaction>
```

#### submitTransaction

Submit a signed transaction.

```typescript
submitTransaction(params: SubmitTransactionParams): Promise<TxReceipt>
```

#### ledgerApi

Proxy a Canton JSON Ledger API call through the connected wallet. Requires the `ledgerApi` capability.

```typescript
ledgerApi(params: LedgerApiParams): Promise<LedgerApiResult>
```

#### registerAdapter

Add a wallet adapter at runtime, for example a remote wallet created with
`createRemoteWalletAdapter` for a URL the user saved. Accepts the same forms as the
`adapters` option. An adapter with an existing id replaces it. Emits `wallets:changed`
(`reason: 'registered'`), so a picker that re-lists on it (the React provider does)
shows the wallet without a new client.

```typescript
registerAdapter(adapter: WalletAdapter | AdapterClass | OfficialProviderAdapter | OfficialAdapterFactory): void
```

#### asProvider

Get one stable provider facade for this client.

```typescript
asProvider(): CIP0103Provider
```

For browser-native connections, account methods return real wallet accounts and
key metadata; Ledger API requests forward path/query/header fields and return raw
JSON. The official discovery client owns that native connection. Message signing
retains the reviewed encoding/normalization policy. Existing compatibility
integrations and explicit `createProviderBridge(client)` keep their one-party
projection and return the parsed Ledger API body. `client.ledgerApi()` is unchanged
and keeps `{ response: string }`.
Migrate native `asProvider` ledger consumers to use raw JSON instead of parsing
`result.response`. Genuine native events pass through; the compatibility bridge
requires real signature or ledger update/offset evidence for signed/executed events.
Native `prepareExecute` / `prepareExecuteAndWait` calls are reported on `tx:status`
like `client.submitTransaction`, and a failure after the request may have reached
the wallet (timeout, transport or internal error, or a disconnect) is
`SUBMISSION_OUTCOME_UNKNOWN` (-32002, with `data.originalCode:
'SUBMISSION_OUTCOME_UNKNOWN'`), as on the bridge path and on
`client.submitTransaction`. Never resubmit it.
See [CIP-0103 alignment and limits](./CIP-0103-ALIGNMENT.md) and
[Protocol ownership](./protocol-ownership.md).

#### on / off

Subscribe to and unsubscribe from events.

```typescript
on<T extends PartyLayerEvent>(event: T['type'], handler: EventHandler<T>): () => void
off<T extends PartyLayerEvent>(event: T['type'], handler: EventHandler<T>): void
```

#### destroy

Clean up client resources, flush telemetry, and remove all event listeners.

```typescript
destroy(): void
```

---

## Events

| Event | Payload | Description |
|-------|---------|-------------|
| `session:connected` | `{ session: Session }` | Wallet connected successfully |
| `session:disconnected` | `{ sessionId: SessionId }` | Wallet disconnected |
| `session:expired` | `{ sessionId: SessionId }` | Session has expired |
| `tx:status` | `{ sessionId, txId, status, raw? }` | Transaction status update |
| `registry:status` | `{ status: RegistryStatus }` | Registry status change |
| `error` | `{ error: PartyLayerError }` | Error occurred |

---

## React Components

### PartyLayerKit

Zero-config wrapper that creates the SDK client, registers adapters, discovers native wallets, and provides theming.

```tsx
import { PartyLayerKit } from '@partylayer/react';

<PartyLayerKit
  network="devnet"
  appName="My dApp"
  theme="auto"
  walletIcons={{ console: '/icons/console.svg' }}
>
  {children}
</PartyLayerKit>
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `network` | `'devnet' \| 'testnet' \| 'mainnet'` |, | Target network (required). A CAIP-2 id of a known Canton network (`canton:da-devnet`, `canton:devnet`) is accepted and read as its short name. |
| `appName` | `string` |, | App name shown to wallets (required) |
| `children` | `ReactNode` |, | Child components (required) |
| `registryUrl` | `string` | `https://registry.partylayer.xyz` | Registry URL override |
| `channel` | `'stable' \| 'beta'` | `'stable'` | Registry channel |
| `adapters` | `(WalletAdapter \| AdapterClass)[]` | Built-in adapters | Custom adapters |
| `theme` | `'light' \| 'dark' \| 'auto' \| PartyLayerTheme` | `'light'` | Theme preset or custom theme |
| `walletIcons` | `Record<string, string>` | `{}` | Custom wallet icon URLs by walletId |
| `authentication` | `PartyLayerAuthenticationAdapter` | Omitted | Application backend challenge/verify/session/logout integration |

Configuration props written inline (`walletConnect={walletConnect({ projectId })}`, `sessionOptions={{ storage }}`)
are compared by content, not by object identity, so a parent re-render never rebuilds the client or
the session store. The client is rebuilt when `network`, `appName`, `registryUrl`, `channel`, the
content of `walletConnect`, `bron` or `registryPublicKeys`, or the wallet ids in `adapters` or
`additionalAdapters` change. Callbacks such as `walletConnect.onUri` always reach the latest render.
An adapter is keyed by its wallet id and, for a remote wallet, its `configKey` (URL and networks),
so a remote wallet whose URL the user edits under the same id (`createRemoteWalletAdapter({ id, url })`)
gets a new client automatically.

With `authentication` configured, `ConnectButton` adds explicit sign-in and app
sign-out. `useAuthentication()` exposes `status`, `identity`, `isPending`, `canSignIn`, `error`,
`signIn()`, `signOut()` and `refresh()`. For advanced compositions, nest
`PartyLayerAuthenticationProvider` inside `PartyLayerProvider`.

The server-safe `@partylayer/core/authentication` subpath exports `createAuthenticationChallenge`,
`formatAuthenticationMessage`, `validateAuthenticationChallenge` and
`verifyAuthenticationProof`. The application supplies atomic, browser-bound
challenge consumption and a verifier that checks both signature bytes and party
authority. See [Application authentication](./authentication.md) for the complete
backend contract and session/cookie requirements.

### ConnectButton

Polished connect button with wallet modal and connected state dropdown.

```tsx
import { ConnectButton } from '@partylayer/react';

<ConnectButton />
<ConnectButton label="Sign In" showDisconnect={false} />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `label` | `string` | `"Connect Wallet"` | Button label when disconnected |
| `connectedLabel` | `'address' \| 'wallet' \| 'custom'` | `'address'` | What to show when connected |
| `formatAddress` | `(partyId: string) => string` |, | Custom address formatter |
| `className` | `string` |, | CSS class |
| `style` | `CSSProperties` |, | Inline styles |
| `showDisconnect` | `boolean` | `true` | Show account dropdown and disconnect; false is a compact display without the menu |
| `holdings` | `AccountHoldings` | Omitted | Authorized holdings bound to exact party and CAIP-2 network; rendered in the account panel only on a scope match |

**States:**
- **Disconnected**: Brand yellow button, opens WalletModal on click
- **Connecting**: Disabled with spinner animation, while a saved session is
  restored. The server render and the first moments of a restore show the plain
  disconnected button, disabled and `aria-busy`, so a first visit (nothing to
  restore) never shows "Connecting..."; it appears only when the restore takes
  longer than 300 ms.
- **Connected**: Compact button showing truncated party ID, dropdown with disconnect

The account dropdown exposes menu semantics and keyboard navigation: Arrow Up/Down,
Home/End, Escape to close and restore the trigger, and Tab to leave. The wallet
dialog moves focus inside, contains Tab navigation and restores the opener on close.
These controls do not submit an enclosing application form.

The account panel shows the connected network, wrong-network recovery guidance,
and recent activity recorded through `useTransactionFlow`. Account/network changes
are performed in the wallet; no nonstandard switch method is implied.

### Transaction flow and recent activity

`useTransactionFlow({ confirm?, confirmationTimeoutMs? })` returns `transaction`,
`transactions`, `isPending`, `submitTransaction(params)` and `reconcile(id)`.
Its lifecycle status is `awaitingApproval`, `submitted`, `confirmed`, `rejected`,
`failed` or `unknown`. Only a read-only application ledger lookup with a real
update id produces `confirmed`; no acknowledgement or time delay does so.

`PartyLayerProvider`/`PartyLayerKit` includes the in-memory journal, consumed by
`ConnectButton` and `useRecentTransactions()`. `RecentTransactions` accepts
`transactions` and optional `limit` for a custom view. Existing direct SDK and
mutation calls are not automatically journaled. `TransactionToast` accepts these
six lifecycle states as well as its existing `idle`/`pending`/`success`/`error`
states; legacy `success` still says submitted, not confirmed.

Ledger-write query hooks always set `retry: false`, overriding global and explicit
retry options to prevent replay after a possibly accepted request. Read-query
retries are unaffected. See [Transaction lifecycle](./transaction-lifecycle.md).

`TokenBalances` accepts `owner`, `holdings`, `loading`, `error` and an optional
`formatInstrument({ admin, id })`. The query subpath exports
`summarizeTokenHoldings(holdings, owner)` and `sumTokenAmounts(amounts)` for exact
decimal string summaries. The framework-free server/vanilla summation helper is
also available from `@partylayer/core/amounts`. Common Holding types now live in
core and remain re-exported through the same existing React/query names.
See [Wallet balances](./wallet-balances.md) for authorized read/data requirements.

### PartyLayerLocaleProvider

Use `PartyLayerKit locale="ar-SA"` for Arabic wallet UI with automatic RTL.
Fourteen language catalogs are supported: `en`, `tr`, `es`, `fr`, `de`, `pt`,
`it`, `ru`, `ar`, `hi`, `id`, `ja`, `ko` and `zh` (Simplified Chinese). Regional
variants share a catalog; unsupported languages/scripts fall back to English.
Advanced compositions can use `PartyLayerLocaleProvider`. Both providers accept
`locale?: string` and an optional `direction?: 'ltr' | 'rtl'` override.

English/Turkish render synchronously. Other catalogs load on demand, using English
for deterministic initial server/hydration output and retaining the previous
language while switching. Locale changes preserve the client and active wallet.
Application content and vendor approval screens keep their own language settings.

### LanguageSelector

An optional controlled language picker: `<LanguageSelector value={locale}
onChange={setLocale} />`. Use it inside the kit/provider. It supports native-name
search, keyboard navigation, accessible announcements, focus restoration and
mobile/light/dark layouts. `value` and `onChange` use `PartyLayerLocale`;
`aria-label`, `className` and `style` customize its surrounding application UI.
The exported `partyLayerLocales` array provides codes, native/English names and
directions for custom selectors. See the [React guide](../packages/react/README.md#ui-language-and-direction).

### WalletModal

Multi-state wallet selection modal with CIP-0103 native wallet priority.

```tsx
import { WalletModal } from '@partylayer/react';

<WalletModal
  isOpen={isOpen}
  onClose={() => setIsOpen(false)}
  onConnect={(sessionId) => console.log('Connected:', sessionId)}
/>
```

| Prop | Type | Description |
|------|------|-------------|
| `isOpen` | `boolean` | Whether the modal is visible |
| `onClose` | `() => void` | Called when modal should close |
| `onConnect` | `(sessionId: string) => void` | Called after successful connection |
| `walletIcons` | `Record<string, string>` | Additional wallet icon overrides |

**Views:**
- **list**: Wallet selection. CIP-0103 native wallets displayed first with indigo highlight, registry wallets below
- **connecting**: Animated spinner with "Opening {WalletName}"
- **success**: Green checkmark, auto-closes after 800ms
- **error**: Red error badge with retry/back buttons
- **not-installed**: Orange download badge with install link and retry

---

## React Hooks

### usePartyLayer

Access the SDK client instance directly.

```typescript
function usePartyLayer(): PartyLayerClient
```

### useSession

Reactive session state + actions (re-renders on every session change). In v2
this returns `UseSessionReturn`, not the legacy SDK session getter.

```typescript
function useSession(): UseSessionReturn
// { status, account, accounts, networkId, lastError,
//   isConnected, isConnecting, isReconnecting, isDisconnected,
//   connect, disconnect, restore, on }
```

> The legacy SDK session getter (`Session | null`) is preserved as the
> deprecated `useClientSession(): Session | null`. Migrate
> `useSession()` → `useClientSession()` if you need `{ sessionId, walletId, … }`.

### useAccountEffect

Side effects on session transitions, with no re-render: `onConnect` (once per
session, when the account is available), `onDisconnect` and `onPartyChanged`.
A wallet switch from A to B keeps the session store `connected`, and still fires
`onDisconnect` for A and then `onConnect` for B, also when both wallets use the
same party. The store reports the switch as `session:switched`.

### useWallets

Get available wallets (registry + discovered native CIP-0103).

```typescript
function useWallets(): {
  wallets: WalletInfo[];
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
}
```

`error` is the last wallet-list failure, cleared once a list loads; a failed
connect, signature or transaction never appears here. `refetch()` loads the list
again. The list loads independently of the saved session, so a slow restore never
holds the picker on "Loading wallets...".

### useConnect

Connect to a wallet with loading and error state.

```typescript
function useConnect(): {
  connect: (options?: ConnectOptions) => Promise<Session | null>;
  isConnecting: boolean;
  error: Error | null;
  reset: () => void;
}
```

### useDisconnect

Disconnect from the current wallet.

```typescript
function useDisconnect(): {
  disconnect: () => Promise<void>;
  isDisconnecting: boolean;
  error: Error | null;
}
```

### useSignMessage

Sign an arbitrary message.

```typescript
function useSignMessage(): {
  signMessage: (params: SignMessageParams) => Promise<SignedMessage | null>;
  isSigning: boolean;
  error: Error | null;
}
```

### useSignTransaction

Sign a transaction.

```typescript
function useSignTransaction(): {
  signTransaction: (params: SignTransactionParams) => Promise<SignedTransaction | null>;
  isSigning: boolean;
  error: Error | null;
}
```

### useSubmitTransaction

Submit a signed transaction.

```typescript
function useSubmitTransaction(): {
  submitTransaction: (params: SubmitTransactionParams) => Promise<TxReceipt | null>;
  isSubmitting: boolean;
  error: Error | null;
  outcome: 'rejected' | 'failed' | 'unknown' | null;
  hasUnresolved: boolean;
  acknowledgeUnknown: () => void;
}
```

After an `unknown` outcome the transaction may still commit, so `hasUnresolved`
is true and every later call returns `null` without reaching the wallet (with an
`UNRESOLVED_TRANSACTION` error) until `acknowledgeUnknown()` is called, once the
app has checked on the ledger that it did not commit. `useTransactionFlow`
tracks and reconciles such outcomes for you.

### useRegistryStatus

Get registry health status with manual refresh.

```typescript
function useRegistryStatus(): {
  status: RegistryStatus | null;
  refresh: () => Promise<void>;
}
```

### useWalletIcons

Access wallet icon overrides provided via `PartyLayerKit`.

```typescript
function useWalletIcons(): Record<string, string>
```

### useTheme

Access the current theme. Falls back to `lightTheme` if no `ThemeProvider` present.

```typescript
function useTheme(): PartyLayerTheme
```

---

## Theme System

PartyLayer supports light, dark, and auto themes. Pass a preset string or a custom `PartyLayerTheme` object.

```typescript
interface PartyLayerTheme {
  mode: 'light' | 'dark';
  colors: {
    primary: string;         // Brand color (#FFCC00)
    primaryHover: string;    // Hover variant (#E6B800)
    background: string;      // Page background
    surface: string;         // Card/surface background
    text: string;            // Primary text
    textSecondary: string;   // Secondary text
    border: string;          // Border color
    success: string;         // Success state
    successBg: string;       // Success background
    error: string;           // Error state
    errorBg: string;         // Error background
    warning: string;         // Warning state
    warningBg: string;       // Warning background
    overlay: string;         // Modal backdrop
  };
  borderRadius: string;      // Default: '10px'
  fontFamily: string;        // System font stack
}
```

**Usage:**

```tsx
// Preset
<PartyLayerKit theme="dark" ...>

// Auto (follows OS preference)
<PartyLayerKit theme="auto" ...>

// Custom
<PartyLayerKit theme={{
  mode: 'dark',
  colors: { primary: '#7C3AED', ...darkTheme.colors },
  borderRadius: '16px',
  fontFamily: 'Inter, sans-serif',
}} ...>
```

---

## Telemetry

Opt-in, privacy-safe telemetry for monitoring SDK usage.

```typescript
interface TelemetryConfig {
  /** Enable telemetry (default: false, fully opt-in) */
  enabled: boolean;
  /** Metrics backend URL */
  endpoint?: string;
  /** Sampling rate: 0.0 to 1.0 (default: 1.0) */
  sampleRate?: number;
  /** App identifier (SHA-256 hashed for privacy) */
  appId?: string;
  /** Include origin in metrics (default: false, hashed) */
  includeOrigin?: boolean;
  /** Batch size before flush (default: 10) */
  batchSize?: number;
  /** Auto-flush interval in ms (default: 30000) */
  flushIntervalMs?: number;
  /** Network identifier */
  network?: NetworkId;
}
```

**Metrics tracked:**
- `wallet_connect_attempts` / `wallet_connect_success`: Connection success rate
- `sessions_created` / `sessions_restored`: Session lifecycle
- `registry_fetch` / `registry_cache_hit` / `registry_stale`: Registry health
- `error_*`: Error counts by code

**Privacy guarantees:**
- All telemetry is opt-in (disabled by default)
- App IDs and origins are SHA-256 hashed
- No PII fields allowed in payloads (walletAddress, partyId, email, etc. are forbidden)
- Payload validation prevents accidental PII leaks

---

## Types

### Core Types

```typescript
type NetworkId = 'devnet' | 'testnet' | 'mainnet' | (string & {});
type WalletId = string;
type PartyId = string;

interface Session {
  sessionId: SessionId;
  walletId: WalletId;
  partyId: PartyId;
  network: NetworkId;
  createdAt: number;
  expiresAt?: number;
  origin: string;
  capabilitiesSnapshot: CapabilityKey[];
  metadata?: Record<string, string>;
  networkMismatch?: { expected: string; actual: string };
  /** false: the wallet did not report a network; `network` is the dApp's, assumed */
  networkReported?: boolean;
}

interface WalletInfo {
  walletId: WalletId;
  name: string;
  capabilities: CapabilityKey[];
  icons?: { sm?: string; lg?: string };
  website?: string;
  adapter: { packageName: string; versionRange: string };
}
```

See [Quick Start Guide](./quick-start.md) for usage examples.
