# @partylayer/adapter-send

## 1.2.16

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/provider@0.8.2
  - @partylayer/core@0.21.0

## 1.2.15

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0
  - @partylayer/provider@0.8.1

## 1.2.14

### Patch Changes

- Updated dependencies [a2530d6]
- Updated dependencies [973b6db]
  - @partylayer/provider@0.8.0
  - @partylayer/core@0.19.0

## 1.2.13

### Patch Changes

- 4bdcda1: A wallet `txChanged` that names no command id is no longer reported as a `tx:status`: it cannot be tied to any submission, and a pushed `failed` without a command id showed a failure next to the payment that committed. The announced-extension bridge, the WalletConnect and Send adapters drop it, as the discovery bridge already did, and the client never reports a failure that names no command. Send no longer turns a status it does not know into `failed`.
- 4117c7f: `SendAdapter` is deprecated. Send Connect speaks CIP-0103 natively, and `@partylayer/sdk`'s default client connects it through the generic announce path without this package. Remove it from `adapters` or `additionalAdapters`.
- 3f2734d: WalletConnect and Send now report a failed submit the same way as every other CIP-0103 wallet. A -32003 from the wallet is a definite failure (`transactionStatus: 'failed'`, a `tx:status failed`, and -32003 on `asProvider()`) instead of a transport error, and an ambiguous error after the request was sent is SUBMISSION_OUTCOME_UNKNOWN, so it is never shown as a failure that invites a resend.
- Updated dependencies [24f4e2d]
- Updated dependencies [9ec83a5]
- Updated dependencies [bedeae9]
- Updated dependencies [e0a3c60]
- Updated dependencies [d2b4bb2]
- Updated dependencies [3a3aca0]
- Updated dependencies [2aaa828]
- Updated dependencies [d2b4bb2]
- Updated dependencies [7388d5a]
- Updated dependencies [f5600c8]
- Updated dependencies [9ec83a5]
- Updated dependencies [a51c5c5]
- Updated dependencies [a51c5c5]
- Updated dependencies [199197c]
- Updated dependencies [bcb50f5]
- Updated dependencies [7a44e16]
- Updated dependencies [952f878]
- Updated dependencies [9ec83a5]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [0ac3527]
- Updated dependencies [8a78056]
  - @partylayer/provider@0.7.1
  - @partylayer/core@0.18.0

## 1.2.12

### Patch Changes

- 1abd768: Send and WalletConnect read `prepareExecuteAndWait` results through core's shared receipt contract. A result with no update id after the wallet accepted the command is now an acknowledgement (no invented id) instead of a failure that invited a resubmit; an explicit `failed`/`rejected` status (any case) or a top-level `error` is terminal; a different command id is `SUBMISSION_OUTCOME_UNKNOWN`; a UUID is never an update id.
- da52afb: Preserve Ledger API query and path arguments when forwarding wallet requests.
  Use the pinned Console SDK's serialized proxy request and the connected
  session's network for its direct Ledger API method.
  Validate WalletConnect's nested connection status and both reported networks
  when restoring an existing session.
- Updated dependencies [b2afa50]
- Updated dependencies [fb850b6]
- Updated dependencies [1bdfc91]
- Updated dependencies [2049393]
- Updated dependencies [4f778a4]
- Updated dependencies [16c83aa]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/provider@0.7.0
  - @partylayer/core@0.17.0

## 1.2.11

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0
  - @partylayer/provider@0.6.2

## 1.2.10

### Patch Changes

- c130fc4: Correct SDK README examples to include the required application configuration. Show Send's Mainnet kit integration and explicit compatibility setup without duplicate registration, and document Bron's application-owned OAuth/API requirements. These complete examples now compile against the public package declarations in the documentation gate.

## 1.2.9

### Patch Changes

- Preserve valid wallet-reported ledger completion offsets in transaction receipts.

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

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0
  - @partylayer/provider@0.6.1

## 1.2.8

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0
  - @partylayer/provider@0.6.0

## 1.2.7

### Patch Changes

- Updated dependencies [f7ee857]
- Updated dependencies [4309023]
- Updated dependencies [4309023]
  - @partylayer/provider@0.5.2
  - @partylayer/core@0.13.0

## 1.2.6

### Patch Changes

- 17466dc: Fix Send session restore against current Send builds. `restore()` read a flat `status.isConnected`, but current Send (Sigilry 2.0.0 and later) nests the flag under `status.connection.isConnected`, as the adapter's own constants already noted, so restore returned null on every reload and silently forced a reconnect. It now reads `status.connection?.isConnected` with the flat field as a fallback, so it works against both current and older builds. `SendStatusResponse` gains an optional `connection` field and marks `isConnected` optional to model both shapes.

## 1.2.5

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1
  - @partylayer/provider@0.5.1

## 1.2.4

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0
  - @partylayer/provider@0.5.0

## 1.2.3

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @partylayer/core@0.11.0
  - @partylayer/provider@0.4.0

## 1.2.2

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0
  - @partylayer/provider@0.3.2

## 1.2.1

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
  - @partylayer/provider@0.3.1

## 1.2.0

### Minor Changes

- a3f2ea4: Fix the announce-discovery race: a wallet that announces (`canton:announceProvider`) **after** the one-shot request window, or on inject before any request, was missed, surfacing as `Wallet "…" did not announce`.
  - **@partylayer/provider** (additive): new `subscribeAnnouncedProviders(onProvider, opts)`, a PERSISTENT (EIP-6963-style) announce subscription that captures late and inject-time announces until the returned unsubscribe runs, and `waitForAnnouncedProvider(predicate, { timeoutMs })`, which resolves the moment a matching announce arrives (vs a fixed window). The existing one-shot `discoverAnnouncedProviders` / `discoverProviders` are **unchanged**.
  - **@partylayer/sdk** (patch): the client mounts one persistent accumulator at construction (read by `aggregateAnnouncedWallets`, torn down in `destroy()`), so a late/inject-time announce surfaces in `listWallets()`. No public API change.
  - **@partylayer/adapter-send** (minor): `SendProvider` resolves its channel via resolve-on-arrival (`waitForProvider`), so a late Send announce is no longer missed. Detect and connect now use **split bounds** mirroring the EIP-6963 reactive-readiness model: `detectInstalled`/`isInstalled` waits ~1000ms (best-effort readiness, won't stall the UI when Send is absent; the persistent accumulator self-corrects a later announce), while the deliberate connect/request path waits 3000ms. New `SendProviderOptions.detectTimeoutMs` (default 1000) alongside `announceTimeoutMs` (default 3000). The legacy `SendProviderOptions.discover` hook is **kept (deprecated)**, wrapped for backward compatibility.

  Both the Send connect path and the generic announce path now benefit from the shared persistent primitive. Listeners are removed on teardown (no leak).

### Patch Changes

- Updated dependencies [a3f2ea4]
  - @partylayer/provider@0.3.0

## 1.1.5

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0
  - @partylayer/provider@0.2.6

## 1.1.4

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0
  - @partylayer/provider@0.2.5

## 1.1.3

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0
  - @partylayer/provider@0.2.4

## 1.1.2

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0
  - @partylayer/provider@0.2.3

## 1.1.1

### Patch Changes

- 27e5b68: A2 incident fix: correct Send's extension-id data. Live diagnostics + Console
  Wallet's own extension source proved `lpnfhpbpmlobjlgkdmnjieeihjmihhjd` is
  **Console's** id, not Send's; it was wrongly held in `SEND_PRODUCTION_EXTENSION_ID`
  / `SEND_KNOWN_EXTENSION_IDS` / `SEND_BUILTIN_DETECTION`, so Console's announce
  matched Send's accepted ids → a Send click could bind Console's channel and open
  Console (the original swap). Send's id set is now its own id
  (`ldmohiccoioolenadmogclhoklmanpgi`) only. Exported symbol NAMES are unchanged;
  only the values are corrected (`SEND_LEGACY_EXTENSION_ID` is now a deprecated
  alias of the production id).
- Updated dependencies [27e5b68]
- Updated dependencies [76972de]
  - @partylayer/provider@0.2.2

## 1.1.0

### Minor Changes

- 32c6c1c: feat: report the wallet's effective network in session.network (enables network-mismatch detection)

  `connect()` now sets `session.network` to `status.network?.networkId ??
account.networkId ?? ctx.network` (prefer the wallet-reported network), so the
  SDK's `networkEnforcement` can detect a wallet/dApp network mismatch for Send.
  Unchanged when the wallet is on the configured network.

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
- Updated dependencies [9642aee]
  - @partylayer/core@0.5.0
  - @partylayer/provider@0.2.1

## 1.0.4

### Patch Changes

- 6103d32: Fix: Send is now found/connectable even when another wallet (Console) owns the
  shared `window.canton` slot.

  Send is announce-only: it advertises via `canton:announceProvider` and routes
  RPCs over the splice postMessage `target` channel; it does NOT inject
  `window.canton`. The previous transport bound `window.canton` and guarded by
  `kernel.id`, so when Console owned the slot, `detectInstalled()` reported
  "kernel.id does not match Send" and Send was unconnectable.

  `SendProvider` now:
  - detects Send via `discoverAnnouncedProviders` from `@partylayer/provider`
    (matching the announce id against the registry `ProviderDetection`
    `provider.id` matchers ∪ `SEND_KNOWN_EXTENSION_IDS`), and
  - routes every RPC through the announced `target` extension-channel provider.

  `detectInstalled()` is installed iff Send announces (independent of who owns
  `window.canton`); its reason text no longer references `window.canton`/`kernel.id`.
  The full public `SendProvider` surface is preserved (additive optional
  `SendProviderOptions` constructor argument). Adds `@partylayer/provider` as a
  dependency (both published). No other adapter is affected.

  Note: the splice extension (sync) transport has no inbound push-event channel,
  so `on('txChanged')` remains best-effort (tx results come from
  `prepareExecuteAndWait`'s response); `on`/`off` are preserved over the channel
  event bus.

- Updated dependencies [42c862d]
- Updated dependencies [c18a275]
- Updated dependencies [53b1714]
  - @partylayer/provider@0.2.0
  - @partylayer/core@0.4.0

## 1.0.3

### Patch Changes

- Republish 1.0.2 with the workspace protocol expanded to a concrete npm range. The 1.0.2 tarball was published with `vanilla npm publish`, which does not expand `workspace:^` literals. The resulting `package.json` on npm declared `"@partylayer/core": "workspace:^"`, causing dependency resolution to fail for external consumers. This release uses `pnpm publish` so the range expands correctly to `^0.3.1`.

  No source code changes: same detection logic as 1.0.2.

## 1.0.2

### Patch Changes

- Add production Send Canton wallet extension ID (`lpnfhpbpmlobjlgkdmnjieeihjmihhjd`) and the `status.provider.id` matcher path to the built-in detection rules. The previous detection (kernel-based matchers + legacy Chrome Web Store listing ID) is retained as a defensive fallback. Fixes the "Send not found" error in dApp connect modals when the Send extension is installed.

  Adds `SEND_KNOWN_EXTENSION_IDS`, `SEND_PRODUCTION_EXTENSION_ID`, and `SEND_LEGACY_EXTENSION_ID` named exports. `SEND_KERNEL_ID` retained as a `@deprecated` alias for source-compat.

- Updated dependencies
  - @partylayer/core@0.3.1

## 1.0.1

### Patch Changes

- Repair the `@partylayer/core` dependency reference.

  `1.0.0` was published declaring `@partylayer/core@^0.2.7`, but its compiled
  bundle imports `matchesProviderDetection` and `ProviderDetection`, symbols
  that only exist in `@partylayer/core@0.3.0+`. External consumers of `1.0.0`
  saw build failures during bundler resolution (Vite/Rollup). This release
  pins the dependency to the correct core range.

- Updated dependencies
  - @partylayer/core@0.3.0

## 1.0.0

### Major Changes

- First stable release of the Send Canton Wallet adapter.

  The adapter ships as a CIP-0103 native adapter and exposes the Send wallet's `window.canton` provider through PartyLayer's standard `WalletAdapter` interface. Capabilities: `connect`, `disconnect`, `restore` (silent `status` probe: no popup on page reload), `signMessage` (passkey-signed via WebAuthn-PRF), `submitTransaction` (via `prepareExecuteAndWait`; receipt populated from `tx.payload.updateId`), `ledgerApi` (full Sigilry passthrough), `events` (`txChanged` bridged to PartyLayer's `tx:status` channel), and `injected` discovery on `window.canton`.

  `signTransaction` is intentionally not declared and throws `CapabilityNotSupportedError` pointing at `submitTransaction`. Send fuses sign-and-submit through `prepareExecuteAndWait`, so a standalone sign step would mislead callers.

  Detection runs through the registry's `providerDetection` rules so the adapter can be added to the ecosystem through a registry JSON update without an SDK code change. A built-in matcher mirror (`SEND_BUILTIN_DETECTION`) ships as a defensive fallback for adapter-only installs where the registry fetch has not yet completed. Parity between the registry rule and the built-in mirror is verified by a test in the adapter's vitest suite.

  Structured JSON-RPC errors are mapped onto the canonical PartyLayer error taxonomy (`UserRejectedError` for code 4001, `TransportError` for transport-level codes, `CapabilityNotSupportedError` for unsupported-method codes), so existing error-handling branches in dApp code continue to work without modification.

### Changed

- SEND_INSTALL_URL value changed from a direct extension store URL to https://sigilry.org. dApps surfacing the installUrl field to users will now route through the Send wallet's homepage rather than a direct extension installation page.
