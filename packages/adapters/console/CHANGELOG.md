# @partylayer/adapter-console

## 0.5.8

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/core@0.21.0

## 0.5.7

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0

## 0.5.6

### Patch Changes

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0

## 0.5.5

### Patch Changes

- a357766: `ConsoleAdapter` now refuses to load Console's SDK, with a clear error, when PartyLayer's generic Console mobile path has already loaded Console's newer SDK on the same page. The two SDK versions keep their mobile relay session in the same browser storage and draw their QR code in the same element, so they cannot run on one page. Nothing changes for an app that does not use the generic Console mobile path, which no registry channel offers yet; use one Console integration per page, or reload before switching.

  The mobile relay session also outlives the page. While PartyLayer's generic Console mobile path may have one stored on the site, it keeps the `partylayer:console-mobile:relay-session` localStorage marker, and `ConsoleAdapter` refuses to load Console's SDK while that marker is set, because the older SDK would pick the stored session up and send every call, extension calls included, to the phone. Disconnecting Console mobile clears the marker. The adapter does not delete the stored session itself, since the user may still want it.

- c3f92ca: `ConsoleAdapter.submitTransaction` reports an answer that does not prove the outcome as `SUBMISSION_OUTCOME_UNKNOWN` instead of a definite `TRANSPORT_ERROR` or `WALLET_REFUSED`: a `status: false` or missing acknowledgement, a network drop, or an error whose text reads like a refusal, once the commands reached the wallet. Only the wallet's explicit 4001 stays a definite refusal.
- 0e27d78: The `ConsoleAdapter` (the opt-in Console integration; the default Console path is not affected) no longer restores a saved session when the wallet is now on another account or reports another network. Before, a signature the wallet made as the new account could be returned under the saved party.
- 1280896: `ConsoleAdapter.requestTransfer` reports Console's definite answers as definite again, so the client no longer turns them into `SUBMISSION_OUTCOME_UNKNOWN`. A transfer the user declines (the wallet answers `status: false` and signs nothing) rejects with `USER_REJECTED` and `submitted: false`. A failure the wallet reports for the command this call signed rejects with `TRANSPORT_ERROR` carrying `transactionStatus: 'failed'` and the command id, and emits one `tx:status` `failed`. A failure that can only be matched by command id, not by this call's signature, and a missing answer stay `SUBMISSION_OUTCOME_UNKNOWN`: they may belong to another attempt or the transfer may still have been sent.
- 12bdfca: `ConsoleAdapter.requestTransfer` now reports a transfer the wallet approved but that cannot be tied to a Canton update id as `SUBMISSION_OUTCOME_UNKNOWN` instead of `TRANSPORT_ERROR`: when the wallet reports no command id, reports no execution in time, or reports execution without a `1220…` update id. Such a transfer may have committed and must not be resent. A reported update id that is not a Canton update id is no longer returned as one.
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

## 0.5.4

### Patch Changes

- 84ae308: `ConsoleAdapter.on()` now returns a real unsubscribe. The Console SDK's event listeners cannot be removed, so the adapter installs each vendor stream once and fans events out to its own handlers; unsubscribing removes the handler, so rebinding a session no longer leaks a listener.
- da52afb: Preserve Ledger API query and path arguments when forwarding wallet requests.
  Use the pinned Console SDK's serialized proxy request and the connected
  session's network for its direct Ledger API method.
  Validate WalletConnect's nested connection status and both reported networks
  when restoring an existing session.
- 2c5381a: Verify live Vala and Cauri sessions after hosted approval, and allow cancelled
  wallet connections to be retried. Reuse Loop's native CIP-0103 provider across
  client recreation. Preserve Ledger API query parameters and distinguish
  transaction failures, submission acknowledgements, and ledger update IDs.
  Discard stale React wallet discovery, approval and Console transport results.
  Expose Console’s native Ledger API and pass ledger request bodies, paths and
  queries through the official Walley provider.
  Keep Walley's reviewed ledger capability available when restoring a wallet
  session from an earlier cached catalog.
- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0

## 0.5.3

### Patch Changes

- 9e08855: Pin the legacy Console integration to Console dApp SDK 2.2.8 so clean installs use the tested callback-first event API. The default Console integration continues to use CIP-0103 discovery.
- Updated dependencies [9e08855]
  - @partylayer/core@0.16.3

## 0.5.2

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0

## 0.5.1

### Patch Changes

- c130fc4: Correct SDK README examples to include the required application configuration. Show Send's Mainnet kit integration and explicit compatibility setup without duplicate registration, and document Bron's application-owned OAuth/API requirements. These complete examples now compile against the public package declarations in the documentation gate.

## 0.5.0

### Minor Changes

- Remove the unsupported sign-only capability. The vendor's `submitCommands` signs
  and sends; `signTransaction` now rejects without calling it. Applications that
  intend to submit must use `submitTransaction` explicitly.
- Submission acknowledgements no longer mislabel signatures as ledger transaction
  hashes. Wait for a ledger update before displaying confirmation.

### Patch Changes

- 5a13fea: Stop reporting a timed-out extension probe as a confident "not installed".

  Read from the vendor's published source rather than assumed:
  `@console-wallet/dapp-sdk`'s `checkExtensionAvailability()`
  (`dist/esm/requests/checkAvailability.js`, byte-identical in 2.2.8, 2.2.9 and
  2.2.10-beta.1) resolves `{ status: 'notInstalled' }` on its 1000ms timeout and
  its outer `catch` returns that value — it never throws. It also writes that
  verdict to a module-level cache with no invalidation and no reset export, and its
  type admits only `'installed' | 'notInstalled'`, so the vendor cannot express
  "did not answer in time" at all.

  This adapter handled the timeout in a `catch`, which the vendor never triggers.
  The `{ kind: 'unknown' }` branch added for exactly this case was unreachable, and
  one slow probe made the picker claim the extension was absent for the life of the
  page — with an Install link, for an extension the user already has. Reloading was
  the only recovery.

  A `notInstalled` answer is now treated as unproven and confirmed with one
  `status()` call, which the SDK also exports, which is not cached, and which
  rejects rather than resolving a verdict. Three outcomes instead of two: it
  answers (installed), it rejects (absent), or our own 2500ms budget expires
  (`unknown`, saying so). The budget is ours because the vendor's is not
  configurable, and 1000ms is shorter than the 5000ms its own `status()` allows —
  which is why a cold MV3 service-worker start loses the race.

  The confirming probe is not cached on our side, deliberately: caching a negative
  is the defect, and a user can install the extension without reloading the page.
  The cost is one bounded probe per detect when the vendor says `notInstalled`.

  The test that covered this mocked `checkExtensionAvailability` REJECTING —
  a shape the vendor never produces — so it passed while the real path was
  unreachable. It is replaced by three cases fed the shape the vendor actually
  returns; all three fail against the previous code.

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

- fbda51f: Add `requestTransfer`, a typed transfer method where the wallet performs the interactive submission.

  An application passes an intent — receiver, amount, instrument and its issuing admin, optional metadata and deadline. The wallet builds the command from it, prepares it against its own validator, decodes and displays it, obtains the user's approval, signs, executes, and returns the real ledger update id. The application never holds the prepared transaction and never sees the hash before the user does.

  This exists so that a transfer does not have to be routed through `ledgerApi`. A generic proxy pointed at the interactive-submission endpoints is a request to sign arbitrary bytes: the wallet cannot decode what was asked for, so it cannot render a meaningful confirmation, so the user approves a hash. `ledgerApi` is unchanged, and this method sits alongside it.

  New in `@partylayer/core`:
  - `TransferIntent`, `TransferResult`, `TokenInstrumentId`
  - `toTransferIntent()` and `TRANSFER_INTENT_FIELDS` — the field allowlist every adapter builds its wallet request through, so a caller-supplied option cannot reach a wallet
  - `WalletAdapter.requestTransfer?()` — optional; a wallet that cannot both return a real update id and show an explicit user approval does not implement it
  - `CapabilityKey` gains `'transfer'`; `ErrorMappingContext.phase` gains `'requestTransfer'`

  New in `@partylayer/sdk`:
  - `PartyLayerClient.requestTransfer()`, which narrows the intent through the allowlist before any adapter sees it and throws `CapabilityNotSupportedError` when the active wallet does not implement it

  Additive throughout: no existing method signature, adapter contract, or published interface changes. Ask before calling with `session.capabilitiesSnapshot.includes('transfer')`, or require it at connect with `connect({ requiredCapabilities: ['transfer'] })`.

  `TransferResult.updateId` is required and always real. An adapter that cannot obtain one throws rather than substituting a command id, a submission id, a signature, or a generated string.

  Implemented natively by three adapters, each mapping the intent onto its wallet's own typed transfer:
  - **Console** — `submitCommands`, with the update id read from the `txChanged` stream and correlated to the call by signature. Requires `executeBefore`, and carries `meta` only as a single `memo`; both are refused rather than silently dropped.
  - **Nightly** — `createTransferCommand` + `submitTransactionCommand`. The only one of the three that carries the instrument's issuing admin through to the wallet.
  - **Loop** — the SDK's `transfer()` in `wait` mode, which is where `RunTransactionResponse.update_id` is populated.

  Each declares the `transfer` capability. Every other adapter reports it absent, so a dApp can ask before offering the action. The per-adapter integration status is in docs/typed-transfer-support.md.

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0

## 0.3.19

### Patch Changes

- Updated dependencies [4309023]
  - @partylayer/core@0.13.0

## 0.3.18

### Patch Changes

- 17466dc: Bump `@console-wallet/dapp-sdk` to `^2.2.8` (from `^2.1.5`), resolving a stale lockfile pin. The 2.1.5 to 2.2.8 range is additive features and fixes with no breaking changes to the SDK surface the adapter calls (`status`, `submitCommands`, `signMessage`, connection-status), verified against the SDK's bundled changelog.

## 0.3.17

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1

## 0.3.16

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0

## 0.3.15

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.11.0

## 0.3.14

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0

## 0.3.13

### Patch Changes

- fix(adapter-console): signMessage uses base64 ({ message: { base64 } } per Console extension + dapp-sdk 2.1.5) and connect network resolution falls back to ctx.network for unrecognized wallet networks (isRecognizedNetwork).

## 0.3.12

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

## 0.3.11

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0

## 0.3.10

### Patch Changes

- 46ccf16: Fix an SSR crash: lazy-load the Console Wallet SDK so importing `@partylayer/adapter-console` on the server no longer eagerly initializes the SDK's localforage storage (which throws "No available storage method found" with no IndexedDB/localStorage).

  The static value import of `@console-wallet/dapp-sdk` is replaced by a promise-cached dynamic import (`getConsoleWallet()`) that loads the SDK once, lazily, on first browser use. **Behavior-preserving, no public API change:** `on()` keeps its synchronous `(): () => void` signature (the subscription registers one microtask later via the cached import; events arrive via async postMessage, so none are missed). Fixes the localforage error logged by any SSR consumer (Next.js App Router, the demo).

## 0.3.9

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0

## 0.3.8

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0

## 0.3.7

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0

## 0.3.6

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
  - @partylayer/core@0.5.0

## 0.3.5

### Patch Changes

- Updated dependencies [53b1714]
  - @partylayer/core@0.4.0

## 0.3.4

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
