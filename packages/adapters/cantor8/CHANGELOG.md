# @partylayer/adapter-cantor8

## 0.6.5

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/core@0.21.0

## 0.6.4

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0

## 0.6.3

### Patch Changes

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0

## 0.6.2

### Patch Changes

- bd458aa: Cantor8 connect now ends when the user closes the wallet window, with `USER_REJECTED`, instead of waiting for the connect timeout, and the connect deadline's abort signal closes the window and releases the connection. A window the browser blocks is reported as `POPUP_BLOCKED` (for connect, message signing and submission) instead of `TRANSPORT_ERROR`, and a window closed before it loads is reported as `USER_REJECTED`.
- bd458aa: Cantor8 sessions now survive a reload only when they still work. After a reload the adapter re-checks the wallet's stored login (same party, not expired, still accepted by the wallet backend) without opening a window; otherwise the session is not restored, instead of showing connected while every call fails. Disconnect now also removes the wallet's stored login after a reload. Connect no longer silently reuses an expired or refused stored login: it opens the wallet window so the user can sign in and choose an account.
- b61c2cc: Cantor8 now reports the end of its session and a closed wallet window instead of waiting forever.
  - When the Cantor8 SDK ends a live session on its own (the stored login expires, or the wallet reports a disconnect), the adapter emits `sessionExpired`, so the client emits `session:expired`. The app's own `disconnect()` does not.
  - Closing the wallet window during `signMessage` ends the call with `USER_REJECTED`. Closing it during `submitTransaction` ends the call with `SUBMISSION_OUTCOME_UNKNOWN` and the command id: the wallet may already have executed the transaction, so confirm it on the ledger before retrying. Before, both calls stayed pending, because the SDK does not watch its window after it loads.

- bd458aa: Cantor8 transaction status events now carry the command id, so `tx:status` listeners and the transaction flow can match them to the submission. A transfer the wallet reports confirmed is reported `committed` with its ledger update id when the adapter finds the command in the party's ledger updates, and `submitted` otherwise; it is never reported committed without an update id. A `failed` status is forwarded only when the wallet backend reports the failure: the wallet SDK also reports `failed` when the status lookup answers "not found", which does not mean the transfer failed.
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

## 0.6.1

### Patch Changes

- a50ae97: Hosted and popup wallets now report a window the browser blocked as `POPUP_BLOCKED` (Vala, Walley, Cauri, Supanova, OneSwap, Bron, Cantor8), never as a user rejection or transport error; retry `connect` from a new click. A connect window closed before approval ends the attempt within about half a second as a user cancellation (OneSwap no longer reports it as a transport error). A transaction whose command the wallet may already hold is reported as `SUBMISSION_OUTCOME_UNKNOWN` instead of a rejection when its window closes or times out (Walley after delivery, Cauri after the command was created, OneSwap after dispatch). Supanova accepts CAIP-2 network ids such as `canton:devnet`, confirms an approved connection with `status` within 15 seconds instead of waiting indefinitely, and closes its approval window on teardown.
- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0

## 0.6.0

### Minor Changes

- 9e08855: Support Cantor8 message signing through its official SDK. Send the exact challenge and connected party to the wallet and reject stale, changed or malformed signing results.

### Patch Changes

- Updated dependencies [9e08855]
  - @partylayer/core@0.16.3

## 0.5.3

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0

## 0.5.2

### Patch Changes

- 64ac2e1: Update official discovery, Cantor8 and WalletConnect runtime dependencies after compatibility validation. Retain the separate pinned Canton SDK required by Walley's peer contract. The Devnet demonstration resolves complete registry asset capabilities with the upstream wallet SDK instead of constructing a stale AssetBody shape.

## 0.5.1

### Patch Changes

- c130fc4: Correct SDK README examples to include the required application configuration. Show Send's Mainnet kit integration and explicit compatibility setup without duplicate registration, and document Bron's application-owned OAuth/API requirements. These complete examples now compile against the public package declarations in the documentation gate.

## 0.5.0

### Minor Changes

- Keep command ids for correlation without presenting them as ledger transaction hashes. A submission acknowledgement alone is not ledger confirmation.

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

## 0.4.2

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0

## 0.4.1

### Patch Changes

- Updated dependencies [4309023]
  - @partylayer/core@0.13.0

## 0.4.0

### Minor Changes

- 2646186: Fix Cantor8 availability: a hosted popup is always reachable, so detect reports available instead of waiting for an in-page announcement that never comes.

  Cantor8 is a hosted popup wallet (it opens wallet.dev.digik.cantor8.tech through its SDK), so nothing runs in the dApp page to announce over the SDK's `c8#provider_discovery` event. The previous `detectInstalled` subscribed to that event and waited, so it always timed out and reported the wallet permanently unavailable, which hid Cantor8 from the picker. Detection now follows the same gateway contract the official ProviderAdapter path uses (the one Walley connects through): a hosted popup is reachable wherever it can be opened, so detect reports available and the real availability check happens at connect, when the popup opens.

  The `detectTimeoutMs` config option is removed, since detection no longer waits.

  Note: this is implemented against Cantor8's published SDK (`@cantor8/wallet-connect-sdk`), not yet verified against their live product; a full end to end run still needs the real Cantor8 wallet.

## 0.3.0

### Minor Changes

- 703a645: Rebuild the Cantor8 adapter on the wallet's own SDK, `@cantor8/wallet-connect-sdk` (0.4.0). The previous adapter (published at 0.2.20) was a non-functional `cantor8://` deep-link stub that threw "Cantor8 vendor not configured" on connect. It now drives the real popup + postMessage protocol: `connect` reads the party from `getAccounts()`, `submitTransaction` maps to `signAndExecute`, `disconnect` and transaction-status events (`txChanged`, surfaced via `on('txStatus')`) map to real SDK methods, and `detectInstalled` uses the wallet's own `c8#provider_discovery` event instead of a user-agent sniff that mislabeled this desktop popup wallet as mobile. The SDK supports devnet and mainnet only.

  Cantor8 has no arbitrary-message signing, so `signMessage` now fails with `CapabilityNotSupportedError` rather than the stub's fabricated deep-link signature. It is not simulated, not routed through a transaction method, and does not silently succeed.

  BREAKING for `@partylayer/adapter-cantor8`:
  - Removed the `Cantor8VendorConfig` and `Cantor8VendorModule` types (the deep-link vendor abstraction).
  - `Cantor8AdapterConfig` no longer has `vendorModule`, `vendorConfig`, or `useMockTransport`; it now has `dappUrl?` and `detectTimeoutMs?`.
  - Removed `signTransaction` and `restore`; added `submitTransaction`, `on`, and the `Cantor8SubmitPayload` type.
  - `signMessage` now rejects instead of returning a value.

  A consumer upgrading who imported the removed vendor/deep-link types or called `signTransaction` will get a compile error; anyone who called `signMessage` will now get a clear capability error instead of a fake success. This is intended: the wallet has no message signing, and the previous stub could not connect at all.

  The mapping and discovery are unit-tested against a mock of the SDK; a live connect/submit run requires the actual Cantor8 wallet. This change adds a runtime dependency on `@cantor8/wallet-connect-sdk` (zero-dependency, MIT), lazily imported to stay SSR-safe.

## 0.2.20

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1

## 0.2.19

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0

## 0.2.18

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.11.0

## 0.2.17

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0

## 0.2.16

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0

## 0.2.15

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0

## 0.2.14

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0

## 0.2.13

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0

## 0.2.12

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
  - @partylayer/core@0.5.0

## 0.2.11

### Patch Changes

- Updated dependencies [53b1714]
  - @partylayer/core@0.4.0

## 0.2.10

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.3.0

## 0.2.5

### Patch Changes

- fix: resolve workspace:\* protocol in published packages and add ledgerApi support
- Updated dependencies
  - @partylayer/core@0.2.6

## 0.2.4

### Patch Changes

- Update repository URLs and metadata for public release. Add README documentation for all packages.
- Updated dependencies
  - @partylayer/core@0.2.4

## 0.2.2

### Patch Changes

- Update GitHub repository URLs to cayvox/CantonConnect
- Updated dependencies
  - @partylayer/core@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.2.1

## 0.2.0

### Minor Changes

- Initial public release of CantonConnect SDK.

  CantonConnect provides a WalletConnect-like experience for Canton Network dApps, enabling seamless integration with multiple Canton wallets through a unified API.

  Features:
  - Support for Console Wallet, 5N Loop, Cantor8, and Bron wallets
  - React hooks and components for easy integration
  - TypeScript support with full type definitions
  - Secure session management with encrypted storage
  - Event-driven architecture for real-time updates

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.2.0
