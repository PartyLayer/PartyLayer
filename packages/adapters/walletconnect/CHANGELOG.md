# @partylayer/adapter-walletconnect

## 0.6.0

### Minor Changes

- 7277ab7: WalletConnect support is now a separate install, so apps that do not offer it no longer download WalletConnect's packages or meet their license.

  If you use WalletConnect, install `@partylayer/adapter-walletconnect` and change `walletConnect={{ projectId }}` to `walletConnect={walletConnect({ projectId })}`, with `walletConnect` imported from that package. Apps that do not use WalletConnect change nothing. See https://partylayer.xyz/docs/migration#react-4-0.

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/core@0.21.0

## 0.5.6

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0

## 0.5.5

### Patch Changes

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0

## 0.5.4

### Patch Changes

- 0147710: The WalletConnect and Nightly adapters honour the connect abort signal (the client's connect deadline, or a newer connect). An already-canceled connect opens nothing; an aborted one stops waiting at once, WalletConnect tears its pairing and modal down, and an approval that still arrives afterwards is disconnected instead of being left half-connected.
- 4bdcda1: A wallet `txChanged` that names no command id is no longer reported as a `tx:status`: it cannot be tied to any submission, and a pushed `failed` without a command id showed a failure next to the payment that committed. The announced-extension bridge, the WalletConnect and Send adapters drop it, as the discovery bridge already did, and the client never reports a failure that names no command. Send no longer turns a status it does not know into `failed`.
- 92fe73e: `client.disconnect()` with WalletConnect emits `session:disconnected` again, not `session:expired`. The official adapter reports the same `statusChanged` with `isConnected: false` during the app's own disconnect as it does when the wallet ends the session, and the adapter now ignores it while its own disconnect runs. A disconnect done in the wallet is still reported as `session:expired`.
- 8a78056: WalletConnect setup is easier to get right. WalletConnect still needs your application's own project id from https://dashboard.reown.com; PartyLayer does not ship a shared one.
  - In a development build (`NODE_ENV=development`), the SDK now logs one console warning when the wallet catalog offers WalletConnect but no usable project id is configured. The warning says how to enable it. Production builds stay silent, and so does an app that passes its own `adapters`.
  - An empty or whitespace project id, or example text such as `YOUR_PROJECT_ID`, now counts as no project id. WalletConnect stays hidden instead of contacting the relay with an id that cannot work. A real id is trimmed before use.
  - `new WalletConnectAdapter()` now throws `WalletConnectSetupError` for such ids. Its `issue` is `not-configured`, `empty-project-id` or `placeholder-project-id`, and its message explains the fix. Before, it threw a plain `Error`, and only for an empty string.
  - New `getWalletConnectSetup(config)` returns `{ status: 'ready', projectId }` or `{ status: 'needs-setup', issue, message, setupUrl }`, so a custom picker can show the same guidance.

- 578f2af: A disconnect done in the wallet now ends the PartyLayer session. When the user removes the dApp session in the mobile wallet, the official CIP-0103 adapter reports `statusChanged` with `connection.isConnected: false`; the adapter now maps that to `sessionExpired`, so the client emits `session:expired` instead of staying connected while every call fails.
- 3f2734d: WalletConnect and Send now report a failed submit the same way as every other CIP-0103 wallet. A -32003 from the wallet is a definite failure (`transactionStatus: 'failed'`, a `tx:status failed`, and -32003 on `asProvider()`) instead of a transport error, and an ambiguous error after the request was sent is SUBMISSION_OUTCOME_UNKNOWN, so it is never shown as a failure that invites a resend.
- Updated dependencies [9ec83a5]
- Updated dependencies [bedeae9]
- Updated dependencies [e0a3c60]
- Updated dependencies [d2b4bb2]
- Updated dependencies [3a3aca0]
- Updated dependencies [2aaa828]
- Updated dependencies [d2b4bb2]
- Updated dependencies [7388d5a]
- Updated dependencies [9ec83a5]
- Updated dependencies [bcb50f5]
- Updated dependencies [9ec83a5]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [8a78056]
  - @partylayer/core@0.18.0

## 0.5.3

### Patch Changes

- 1abd768: Send and WalletConnect read `prepareExecuteAndWait` results through core's shared receipt contract. A result with no update id after the wallet accepted the command is now an acknowledgement (no invented id) instead of a failure that invited a resubmit; an explicit `failed`/`rejected` status (any case) or a top-level `error` is terminal; a different command id is `SUBMISSION_OUTCOME_UNKNOWN`; a UUID is never an update id.
- da52afb: Preserve Ledger API query and path arguments when forwarding wallet requests.
  Use the pinned Console SDK's serialized proxy request and the connected
  session's network for its direct Ledger API method.
  Validate WalletConnect's nested connection status and both reported networks
  when restoring an existing session.
- ca0acfb: WalletConnect now proposes the chain ids Canton wallets register: `canton:devnet`, `canton:testnet` and `canton:mainnet`. It used to propose `canton:da-devnet` and the like, which no Canton wallet registers, so pairing failed on every network. Canton WalletConnect chain ids are wallet-defined: if your wallet uses another id, set `chainId`, and a wallet reporting that chain counts as being on your configured network.

  The session's network now comes from the wallet (`status`, the primary account, or `getActiveNetwork`), so a wallet on another network raises `session:networkMismatch`. A transaction the wallet reports as `rejected` reaches `tx:status` as `rejected`, and a status the adapter does not know is no longer reported as `failed`.

- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0

## 0.5.2

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0

## 0.5.1

### Patch Changes

- 64ac2e1: Update official discovery, Cantor8 and WalletConnect runtime dependencies after compatibility validation. Retain the separate pinned Canton SDK required by Walley's peer contract. The Devnet demonstration resolves complete registry asset capabilities with the upstream wallet SDK instead of constructing a stale AssetBody shape.

## 0.5.0

### Minor Changes

- Use the reviewed official Canton dApp SDK 1.8.0. Reject explicitly declined
  connections, empty primary accounts and mismatched signature responses. Recheck
  the live primary party, recognized network, connection state and expiry before
  adopting a restored relay session. Real wallet/relay acceptance remains separate.

- 0ebd598: Stop reporting wallets as installed when nothing was installed.

  `detectInstalled()` could only answer yes or no, and eight of twelve adapters had
  no honest way to answer it — a QR wallet, a hosted popup, a relay and an OAuth
  service have no local artefact to probe. They answered `true`, meaning
  "reachable", and the picker read it as "installed". Cantor8 is not an extension
  at all: its tile said installed, and clicking it opened a tab.

  `AdapterDetectResult` gains `availability`, which says what presence actually is:
  `installed`, `not-installed` (probed and absent, with an install URL),
  `no-local-install` (QR / popup / relay — nothing to probe), or `unknown` (the
  probe failed or timed out, which is not proof of absence). `installed` is
  deprecated in its JSDoc, still populated, and exactly
  `availability.kind === 'installed'`, so no consumer breaks.

  **The false `true` was load-bearing.** `installGuard` read `installed` and threw
  `WalletNotInstalledError` on false — so returning the truth would have blocked
  connect for every wallet that has nothing to install. Making the adapters honest
  broke connect for all of them until the guard was changed to ask its real
  question: not "is it installed" but "do we already know this cannot work", which
  only `not-installed` answers yes to. That coupling is why this is one contract
  change rather than eight independent bug fixes.

  Vendor `detect()` is no longer called for `discovery-adapter` wallets. All three
  implementations are constants (`walley`: `window.open` exists; `cauri`:
  `Promise.resolve(true)`; `oneswap`: `typeof window !== 'undefined'`), so awaiting
  them bought no information while adding an async hop to the picker's render path
  and a dependency on three third parties answering honestly. A `discovery-adapter`
  transport IS the answer; the rule is applied in exactly one place.

  The picker's subtitles for the two wallets measured causing real harm now say
  what a click will do: "Scan to connect — nothing to install" and "Opens in a
  popup — nothing to install".

  `docs/adapters.md` records which adapters probe what, and one mismatch still
  outstanding: Cantor8 classifies as `scan` but opens a tab, a registry-data fix
  queued with the D5/D6 registry work.

### Patch Changes

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0

## 0.4.0

### Minor Changes

- a0292e5: **These calls now throw where they previously returned a value:**
  - **`ConsoleAdapter.connect`** — when the wallet reports no party id.
  - **`ConsoleAdapter.signTransaction`** — when the wallet returns no signature. Note this call _never_ failed before: it generated a hash on every invocation regardless of what the wallet said.
  - **`ConsoleAdapter.submitTransaction`** — when the wallet returns no signature.
  - **`NightlyAdapter.submitTransaction`** — when the wallet approves but reports neither an update id nor a signature.
  - **`WalletConnectAdapter.submitTransaction`** — when `prepareExecuteAndWait` returns no update id.

  This is a runtime behaviour change, not an addition, and it is the first thing to plan for. A call site that has never handled an error from these will now need to. The version is a minor because these packages are pre-1.0, not because the change is additive.

  In every one of those cases the value returned instead was manufactured by our adapter — it never came from the wallet — so code relying on it was relying on something that was never true. Nothing that returned a real value changes.

  Stop returning invented values when the wallet reports none. Adapters now fail instead.

  Seven sites across four adapters manufactured data to fill required fields:

  |                                          | Was                                                                 | Now                                                                   |
  | ---------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------- |
  | `ConsoleAdapter.connect`                 | `party-<now>` when the wallet returned no party id                  | throws                                                                |
  | `ConsoleAdapter.signTransaction`         | `tx_<now>_<random>` **on every call**, whatever the wallet returned | the wallet's signature, or throws                                     |
  | `ConsoleAdapter.submitTransaction`       | `tx_<now>` when no signature came back                              | the wallet's signature, or throws                                     |
  | `NightlyAdapter.submitTransaction`       | `tx_<now>_<random>` when neither updateId nor signature came back   | throws; `updateId` now reported when real                             |
  | `LoopAdapter.submitTransaction`          | `updateId: submission_id ?? command_id`                             | reads the SDK's real `update_id`, and **omits** the field when absent |
  | `WalletConnectAdapter.submitTransaction` | the literal string `'pending'` as a `transactionHash`               | throws, matching the Send adapter                                     |

  Two were not fallbacks at all: `ConsoleAdapter.signTransaction` generated a hash on every successful call, and `LoopAdapter` reported a submission id as an update id unconditionally. Both were wrong on the happy path. Every one of these is our own adapter code, not the wallet's.

  **The `ConsoleAdapter` party id is the one to look at first.** A session carrying a fabricated party is not degraded, it is broken — every later call acts as a party that does not exist, and the failure surfaces far from its cause. It now fails at connect.

  **The Loop adapter now reports a real update id.** `RunTransactionResponse.update_id` was always in the Loop SDK's response and our adapter never read it, reaching for `submission_id` instead. A submission id identifies the request, not the committed update. Where no update id exists the field is now omitted rather than substituted, so a caller can tell "no update id" from "here is one".

  **What this does not fix.** `TxReceipt.transactionHash` and `SignedTransaction.transactionHash` are required fields, so an adapter with no hash to give has nowhere to put nothing. `ConsoleAdapter` still reports a signature and `LoopAdapter` a command id under that name — real values the wallets issued, but not transaction hashes. Correcting the label means making those fields optional, which is a published-interface change and its own decision. What these adapters no longer do is invent the value.

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0

## 0.3.10

### Patch Changes

- Updated dependencies [4309023]
  - @partylayer/core@0.13.0

## 0.3.9

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1

## 0.3.8

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0

## 0.3.7

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.11.0

## 0.3.6

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0

## 0.3.5

### Patch Changes

- eeaddad: Fix `ledgerApi` wallet divergence so one call works across all wallets. The SDK
  boundary (`LedgerApiParams`) accepts a friendly superset, `requestMethod` in
  either case (plus `PATCH`) and `body` as a JSON string **or** a plain object, and
  each adapter normalizes to what its wallet requires:
  - **CIP-0103 `window.canton` RPC wallets**, Send, Console, Nightly,
    WalletConnect, and the SDK announce bridge, get a **lower-case** verb + an
    **object** body, per the canonical CIP-0103 OpenRPC `LedgerApiRequest` schema
    (splice-wallet-kernel). `CIP0103LedgerApiRequest` is corrected to this shape.
  - **Loop** (Loop SDK adapter) and **Bron** (REST proxy) get a **JSON-string**
    body.

  New `@partylayer/core` helpers: `normalizeLedgerMethodLower` +
  `ledgerApiBodyToObject` (the CIP-0103 wallets); `normalizeLedgerMethodUpper` +
  `ledgerApiBodyToString` are retained for Loop/Bron.

  The CIP-0103 provider bridge forwards the verb case and the body type (string or
  object) unchanged to the active wallet's adapter. It no longer `String()`-s an
  object body into `"[object Object]"`. Generic docs/examples use the canonical
  `/v2/state/active-contracts` endpoint (Loop aliases the older `/v2/state/acs`).

  No on-wire change for valid Loop/Bron callers or for Send callers already passing
  valid input; lower-case + object is the CIP-0103 contract itself, so it cannot
  break a conformant wallet.

- Updated dependencies [eeaddad]
  - @partylayer/core@0.9.1

## 0.3.4

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0

## 0.3.3

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0

## 0.3.2

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0

## 0.3.1

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0

## 0.3.0

### Minor Changes

- 9642aee: feat(adapter-walletconnect): derive the WalletConnect CAIP-2 chain from the configured network (ctx.network); explicit chainId still overrides

  The official dapp-sdk adapter's `chainId` is now derived from the
  PartyLayer-configured network (`ctx.network` → `toCAIP2Network`, e.g. 'mainnet'
  → 'canton:da-mainnet') instead of being left unset (which let dapp-sdk default
  to devnet). Precedence: explicit `config.chainId` > derived-from-network >
  unset. The memoized official adapter rebuilds when the resolved chain changes
  (live network switch); same-chain reuse is preserved, and callers without a
  network (signMessage/ledgerApi) never tear down an active session. An invalid
  custom network leaves the chain unset (defensive). Backward-compatible: pass an
  explicit `chainId` to pin a chain regardless of the configured network.

- 32c6c1c: feat: report the wallet's effective network in session.network (enables network-mismatch detection)

  `connect()` now sets `session.network` to `status.network?.networkId ??
account.networkId ?? ctx.network`. A1 already constrains the requested WC chain;
  this makes the session truthful so the SDK can also catch a post-connect network
  divergence. Unchanged when the wallet is on the configured network.

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
  - @partylayer/core@0.5.0

## 0.2.0

### Minor Changes

- e43863b: Add `@partylayer/adapter-walletconnect`: an opt-in PartyLayer `WalletAdapter`
  that wraps the official `@canton-network/dapp-sdk` `WalletConnectAdapter`, so
  dApps can connect Canton wallets over WalletConnect (hosted/mobile wallets, e.g.
  Nightly mobile).
  - Wraps (does not reimplement) the official adapter: SIWX, the `canton_` method
    mapping, `session_event` handling, and restore all come from dapp-sdk.
  - Config: `projectId` (required), `metadata`, `onUri` (wire to the connect
    modal's QR UI), optional `signInWithCanton`/`onSignInWithCanton`. `chainId` is
    left unset by default (request the `canton` namespace per the Canton WC spec).
  - **Opt-in:** NOT in `getBuiltinAdapters()`. Apps enable it by registering it via
    `config.adapters` and installing the optional `@walletconnect/sign-client` +
    `@walletconnect/types` peers.
  - **Lazy:** the dapp-sdk barrel (which statically imports `@walletconnect/sign-client`)
    is loaded only via dynamic `import()` inside `connect()`/`restore()`; importing
    this package's entry pulls neither dapp-sdk nor sign-client, so non-WC
    consumers' webpack/Next builds are unaffected.

  Runtime deps: `@partylayer/core` + `@canton-network/dapp-sdk`. `@walletconnect/*`
  are optional peers.

  Pending (separate step): live WC E2E against a real Canton WC wallet + real
  `projectId`.

### Patch Changes

- 53b1714: WalletConnect / QR-only wallets now show a scannable QR **in the connect modal**
  out of the box (no integrator wiring), with a mobile deep-link, and the official
  dapp-sdk blank `about:blank` popup is suppressed.
  - **core / sdk:** add an optional `onDisplayUri(uri)` callback to the adapter
    `connect()` options and to `ConnectOptions`. Adapters call it with a
    pairing/display URI (e.g. a WalletConnect `wc:` URI) the moment one is
    produced, before approval; the connect UI uses it to render a QR / deep-link.
    Backward-compatible (optional).
  - **adapter-walletconnect:** the official adapter's `onUri` is now always
    wrapped so the pairing URI is fanned out to BOTH the integrator's
    `config.onUri` AND the per-connect `onDisplayUri`. No hand-wiring needed. The
    adapter also narrowly intercepts the official adapter's blank
    `window.open('', 'wallet-popup')` during connect (no config flag exists to
    disable it) and restores `window.open` afterward.
  - **react:** the modal renders the WC QR itself. `handleWalletClick` passes
    `onDisplayUri` for non-dual (QR-only / remote-signer) wallets and enters the
    QR view only once a URI actually arrives (wallets that draw their own QR are
    unaffected). QR generated via `qrcode` (new dependency). Copy is
    wallet-agnostic for the generic WalletConnect entry ("Scan with your Canton
    wallet" / "Open wallet"). The dual-transport (Console) extension + placeholder
    QR-fallback flow is unchanged.

- dd6932c: Fix: implement the `signMessage` and `ledgerApi` methods that the adapter
  already declared in `getCapabilities()` but never implemented.

  Previously the adapter listed `signMessage` and `ledgerApi` as capabilities
  while providing no corresponding methods, so `client.signMessage(...)` /
  `client.ledgerApi(...)` threw `CapabilityNotSupportedError` in
  `@partylayer/sdk`. The request never reached the wallet. Both now delegate to
  the official `@canton-network/dapp-sdk` adapter (mirroring `submitTransaction`):
  - `signMessage` → `canton_signMessage` (`SignMessageParams { message }` →
    `SignedMessage { signature, partyId, message, … }`).
  - `ledgerApi` → `canton_ledgerApi` (proxies a JSON Ledger API request; response
    normalized to `{ response: string }`).

  `signTransaction` intentionally still throws (Canton WalletConnect fuses
  sign-and-submit. Use `submitTransaction` → `canton_prepareSignExecute`).
  A capability/method integrity test now asserts every method-capability has a
  working method, to catch this class of mismatch.

- Updated dependencies [53b1714]
  - @partylayer/core@0.4.0
