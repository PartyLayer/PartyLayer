# Wallet Adapter Contract

> **Compatibility reference:** New wallets must use the generic CIP-0103 paths;
> `packages/adapters` is closed to new wallet packages. Historical starter/copy
> examples below apply only to maintaining existing compatibility integrations.
> dApp developers should use the [one-command kit setup](https://partylayer.xyz/docs/quick-start).
> Wallet providers should follow the [generic provider guide](https://partylayer.xyz/docs/generic-bridge).

**References:**
- [OpenRPC dApp API spec](https://github.com/hyperledger-labs/splice-wallet-kernel/blob/main/api-specs/openrpc-dapp-api.json)
- [Wallet Integration Guide](https://docs.digitalasset.com/integrate/devnet/index.html)

This is the existing WalletAdapter contract reference for advanced application integrations. New wallet teams should use CIP-0103 Path A or Path B in [the generic bridge guide](generic-bridge.md); no new PartyLayer-specific adapter package is needed. Ordinary dApps use the default wallet catalog without manual registration.

## WalletAdapter Interface

All adapters must implement the `WalletAdapter` interface from `@partylayer/core`.

### Required Properties

- `walletId: WalletId` - Unique wallet identifier
- `name: string` - Display name

### Required Methods

#### getCapabilities()

Returns array of supported capabilities.

```typescript
getCapabilities(): CapabilityKey[]
```

#### detectInstalled()

Reports what a wallet's presence actually is.

```typescript
detectInstalled(): Promise<AdapterDetectResult>

interface AdapterDetectResult {
  /** @deprecated read `availability` — see below for why this misleads */
  installed: boolean;
  availability?: Availability;
  reason?: string;
}

type Availability =
  | { kind: 'installed' }                     // probed, and present
  | { kind: 'not-installed'; install?: string } // probed, and absent
  | { kind: 'no-local-install' }              // QR / popup / relay: nothing to probe
  | { kind: 'unknown'; reason?: string };     // the probe failed or timed out
```

**Read `availability`, not `installed`.** `installed` remains for source
compatibility and is exactly `availability.kind === 'installed'`.

##### Four of twelve adapters probe anything real

This is the fact the split exists for, and it is easy to forget and then
rediscover as a surprise. Measured from shipped source:

| Adapter | Evidence it probes | Answers |
|---|---|---|
| `console` | postMessage probe to the extension | `installed` / `not-installed` / `unknown` |
| `nightly` | `window.nightly?.canton` — **and it announces**, see below | `installed` / `not-installed` |
| `send` | `canton:announceProvider` + `window.canton` | `installed` / `not-installed` |
| `GenericAnnounceAdapter` | presence by construction — it only exists if an announce arrived | `installed` |
| `loop` | **nothing** — QR + WebSocket | `no-local-install` |
| `cantor8` | **nothing** — hosted web wallet | `no-local-install` |
| `bron` | **nothing** — OAuth remote signer | `no-local-install` |
| `walletconnect` | **nothing** — relay | `no-local-install` |
| `walley` (vendor) | `typeof window.open === 'function'` — true in any browser | derived, vendor not called |
| `cauri` (vendor) | `Promise.resolve(true)` | derived, vendor not called |
| `oneswap` (vendor) | `typeof window !== 'undefined'` | derived, vendor not called |
| `GenericDiscoveryAdapter` | derives from `discovery-adapter` transport | `no-local-install` |

The eight that probe nothing are not defective adapters — a QR wallet, a hosted
popup, a relay and an OAuth service have no local artefact to look for. They
previously answered `installed: true`, meaning "reachable", and the picker read
it as "installed". Cantor8 is not an extension at all: its tile said installed,
and clicking it opened a tab.

The three vendor `detect()` implementations are quoted above because they are
constants. `GenericDiscoveryAdapter` therefore does **not** call them and derives
the answer from the registry's `discovery-adapter` transport instead — see
`GenericDiscoveryAdapter.detectInstalled`, which is the single place that rule is
applied.

##### Correction: Nightly does BOTH

An earlier survey classified Nightly by its wire protocol — a non-CIP-0103
callback interface at `window.nightly.canton` — and concluded from that it does
not participate in `canton:announceProvider` discovery. **That was wrong.**

Observed on a real browser with the extension installed, by dispatching
`canton:requestProvider` and listening for replies:

```
{ id: 'nightly', name: 'Nightly', target: 'nightly', icon: 'data:image/svg+xml;base64,…' }
```

Nightly injects **and** announces. The lesson generalises past this one wallet:
**how a wallet is DISCOVERED is independent of the protocol it speaks once
connected**, and inferring one from the other produces confident wrong answers.
That independence is why `connect` is its own registry field rather than being
derived from anything else.

The practical consequence is a duplicate picker row. An announce carrying a
wallet's id is bridged back to its registry entry by `providerDetection` — which
Console and Send carry, and which is why they announce without duplicating.
Nightly has none, so nothing mapped its announce back to its entry and a
`browser:ext:nightly` twin was minted beside it. The identity-bridge fallback in
`aggregateAnnouncedWallets` covers exactly that gap: the **seven** wallets whose
`providerDetection` matchers have not been observed and are therefore absent.

It is also surface-dependent, which raises rather than lowers its severity: the
trigger is dispatching `canton:requestProvider`, which is ordinary announce
discovery. Most dApps do it. Our kit demo happens not to, which is the only
reason the duplicate is invisible there.

##### Known mismatch: Cantor8 classifies as `scan` but opens a tab

Cantor8's registry entry carries `installation.scriptTag`, so
`classifyWalletTransport` returns `scan` and the picker's subtitle reads "Scan to
connect". Cantor8 does not present a QR — connecting opens a tab on its hosted
URL. The subtitle is therefore still wrong for this one wallet, in a smaller way
than "installed" was.

This is a **registry-data fix, queued with the D5 / D6 registry work** (the
entries also lack `providerDetection`, and the schema cannot express the
`transfer`, `ledgerApi`, `popup` or `restore` capabilities). Recorded here so it
does not fall between pull requests.

#### connect()

Establishes connection to wallet.

```typescript
connect(
  ctx: AdapterContext,
  opts?: { timeoutMs?: number; partyId?: PartyId }
): Promise<AdapterConnectResult>
```

#### disconnect()

Disconnects from wallet.

```typescript
disconnect(ctx: AdapterContext, session: Session): Promise<void>
```

### Optional Methods

These should only be implemented if the wallet supports them:

- `restore()` - Restore session (if supported)
- `signMessage()` - Sign arbitrary messages
- `signTransaction()` - Sign transactions
- `submitTransaction()` - Submit transactions
- `on()` - Subscribe to adapter events

## AdapterContext

Provided to all adapter methods:

```typescript
interface AdapterContext {
  appName: string;
  origin: string;
  network: NetworkId;
  logger: LoggerAdapter;
  telemetry?: TelemetryAdapter;
  registry: RegistryClientAdapter;
  crypto: CryptoAdapter;
  storage: StorageAdapter;
  timeout: (ms: number) => Promise<never>;
  abortSignal?: AbortSignal;
}
```

## Error Mapping

All external errors must be mapped using:

```typescript
import { mapUnknownErrorToPartyLayerError } from '@partylayer/core';

try {
  // Wallet SDK call
} catch (err) {
  throw mapUnknownErrorToPartyLayerError(err, {
    walletId: this.walletId,
    phase: 'connect', // or 'signMessage', 'signTransaction', etc.
    transport: 'injected', // or 'popup', 'deeplink', 'remote'
  });
}
```

## Capability Guards

Use helper functions to check capabilities:

```typescript
import { capabilityGuard, installGuard } from '@partylayer/core';

// Check installation
await installGuard(adapter);

// Check capabilities
capabilityGuard(adapter, ['signMessage', 'signTransaction']);
```

## Built-in Adapters

The full default catalog combines existing adapters, CIP-0103 announced providers, and reviewed official SDKs loaded lazily through the generic bridge. It is selected automatically by network and channel. Vala is listed on Devnet and Mainnet and marked beta; WalletConnect uses `config.walletConnect`, and Bron uses `config.bron`.

OneSwap's hosted profile is independently implemented inside the existing SDK and
loads through that same bridge. Its incompatible older-core vendor package is a
development-only protocol oracle; it is not a runtime dependency. See the
[compatibility matrix](wallet-cip0103-matrix.md).

`getBuiltinAdapters()` is the synchronous legacy subset: Loop and Cantor8. It does not enumerate the full catalog. It is for a client that passes its own `adapters` list, which does not run the registry loaders. Omit `adapters` for the recommended defaults, use `additionalAdapters` to extend them, or supply `adapters` only when deliberately replacing them.

The default client registers neither `LoopAdapter` nor `NightlyAdapter`. It connects Loop through Loop's own CIP-0103 provider (`@fivenorth/loop-sdk`, loaded on demand) on the generic discovery path, and Nightly through the generic announce path on Canton Mainnet. Both classes are still exported from `@partylayer/sdk` but are deprecated:

- To keep the old Loop path during the deprecation window, pass `new LoopAdapter()` in `adapters` or `additionalAdapters`. It shadows the default path, and the two never both initialize Loop on one page: whichever initializes Loop first owns it until the page reloads.
- Remove `NightlyAdapter`. Nightly 1.51.54 no longer has `createTransferCommand` or `submitTransactionCommand`, so its submit and transfer fail. Passing it still shadows the generic path.
- A session saved by the bundled `LoopAdapter` or `NightlyAdapter` is signed out once after the upgrade (`session:expired`). For Loop the reconnect is silent: Loop keeps its own stored authorization, so connecting again shows no QR, and the new session then restores on reload. Nightly starts disconnected after every reload, so its reconnect needs the user's approval in Nightly, as before.

The default client loads Cantor8's adapter on demand, the first time it lists wallets or restores a session and the registry offers Cantor8 on the client's network, so apps that never show Cantor8 do not download it. Until then `client.getAdapter('cantor8')` returns `undefined`.

`ConsoleAdapter` is still exported from `@partylayer/sdk` but is deprecated: the default client connects Console through the generic CIP-0103 announce path. If you need its mobile QR mode, import it from `@partylayer/adapter-console` and pass it in `adapters`.

`SendAdapter` is deprecated the same way: Send Connect speaks CIP-0103 natively, and the default client connects it through the generic announce path. Remove it from `adapters` or `additionalAdapters`.

### Nightly

The default client connects the [Nightly Wallet](https://nightly.app) extension through official CIP-0103 announce discovery. Nightly announces `{ id: 'nightly', target: 'nightly' }`; the registry entry asks the SDK to use that announce channel (`announceChannel`) and not to treat Nightly's pushed `failed` as final (`pushedFailureNotFinal`). Nightly reports only Canton Mainnet.

```typescript
// No adapter to register: Nightly is listed when the extension announces on Mainnet
const client = createPartyLayer({
  network: 'mainnet',
  app: { name: 'My dApp' },
});

const wallets = await client.listWallets();
```

Nightly has no transfer method: build a transfer as Ledger commands and send it with `submitTransaction`.

## See Also

- [Console Wallet Adapter Guide](./wallets/console.md)
- [Loop Wallet Adapter Guide](./wallets/loop.md)
