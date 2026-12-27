# @partylayer/adapter-nightly

## 0.3.8

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/core@0.21.0

## 0.3.7

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0

## 0.3.6

### Patch Changes

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0

## 0.3.5

### Patch Changes

- 6bba0a2: Deprecated. `@partylayer/sdk`'s default client connects Nightly (extension 1.51.54 and later) through the generic CIP-0103 announce path on Canton Mainnet, without this package. Extension 1.51.54 no longer has `createTransferCommand` or `submitTransactionCommand`, so this adapter's submit and transfer do not work against it. Remove `NightlyAdapter` from `adapters`/`additionalAdapters`. The README and the class's JSDoc say so; behaviour is unchanged.
- 0147710: The WalletConnect and Nightly adapters honour the connect abort signal (the client's connect deadline, or a newer connect). An already-canceled connect opens nothing; an aborted one stops waiting at once, WalletConnect tears its pairing and modal down, and an approval that still arrives afterwards is disconnected instead of being left half-connected.
- d086f8e: `NightlyAdapter.signMessage` rejects an approval that carries no signature with `TRANSPORT_ERROR` instead of returning an empty signature.
- 8f2ffeb: Nightly no longer advertises the `events` capability. Its injected interface emits no transaction or session events, so an app that requires `events` is no longer offered a wallet that cannot deliver them.
- 1280896: Nightly failures before anything reaches the wallet for submission (not connected, account changed, the wallet could not build the transfer command) now carry `submitted: false`, so `requestTransfer` and `submitTransaction` report them as definite `TRANSPORT_ERROR`s instead of `SUBMISSION_OUTCOME_UNKNOWN`. Nightly's error answer to a submission now rejects with `SUBMISSION_OUTCOME_UNKNOWN` (with the command id when known) instead of `TRANSPORT_ERROR`: it can come after the wallet sent the command, so it must not be resent blindly.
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

## 0.3.4

### Patch Changes

- 127185f: A Nightly transfer the wallet approved is no longer reported as failed when the account changes afterwards: the post-approval account check that discarded the update id is gone (the pre-submit checks stay). Approval without an update id is now `SUBMISSION_OUTCOME_UNKNOWN`, not a plain failure. `submitTransaction` reads results through core's shared receipt contract and keeps the application's command id. Ledger API is advertised only when the provider has a `ledgerApi` method; a generic `request` alone no longer counts.
- da52afb: Check the installed Nightly provider for Ledger API transport on connection and
  session restoration. Preserve path and query arguments on ledger requests.
  Require the active Nightly party to match the saved session before restoring
  or requesting a signature, transfer or ledger read.
- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0

## 0.3.3

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0

## 0.3.2

### Patch Changes

- c130fc4: Correct SDK README examples to include the required application configuration. Show Send's Mainnet kit integration and explicit compatibility setup without duplicate registration, and document Bron's application-owned OAuth/API requirements. These complete examples now compile against the public package declarations in the documentation gate.

## 0.3.1

### Patch Changes

- Return an unconfirmed submission acknowledgement when approval includes no ledger update id. Do not mislabel a signature as a transaction hash.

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

- 8cb0f09: Report what the wallet actually said, and hold the connect deadline you set.

  Two defects in one place. `mapUnknownErrorToPartyLayerError` classified errors by
  scanning their prose, and both the refusal branch and the timeout branch drew the
  wrong conclusion from it.

  **A wallet refusing is no longer reported as the user cancelling.** Any message
  containing `rejected`, `denied`, `cancelled` or `canceled` collapsed into
  `USER_REJECTED`. Nightly declining because the tab was unfocused — "Connect
  request rejected - tab is not active" — told the dApp the user had clicked
  cancel, when no prompt had been shown at all. Classification now prefers
  structured signals (EIP-1193 `4001`, `err.name`), then phrasing that names the
  user; anything else that reads as a refusal becomes the new `WALLET_REFUSED`
  code, carrying the wallet's own words in `message` and `details.originalMessage`.

  **A timeout now reports the deadline that actually elapsed.** `context.timeoutMs`
  took precedence over the figure already present in the message, so a connect that
  ran the full two minutes was reported as "timed out after 30000ms" — the SDK held
  two independent defaults, `120000` at the race and `30000` in the catch block that
  formatted the error. There is now one exported `DEFAULT_CONNECT_TIMEOUT_MS`, the
  message's own number wins over context, and an unknown deadline says "timed out"
  rather than inventing "after 0ms".

  **A timeout now cancels.** `Promise.race` never stopped the loser, so a connect
  that had timed out kept its popup, QR overlay or socket live and could still
  complete against a caller that had given up. `connect()` receives an
  `AbortSignal` that fires when the deadline does. Adapters that ignore it behave
  exactly as before.

  The Nightly adapter had the same shape internally: its protocol names the
  outcome (`sign_request_rejected`) and it degraded that to prose for the mapper to
  recognise, with a comment noting the word "rejected" was load-bearing. All three
  sites now throw the typed error where the type is known, so a Nightly decline no
  longer depends on string matching to be classified correctly.

  `WALLET_REFUSED` is additive. Code branching on `USER_REJECTED` for a genuine
  cancellation is unaffected; code that was relying on `USER_REJECTED` to catch
  wallet-side refusals should now also handle `WALLET_REFUSED`.

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0

## 0.3.0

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

## 0.2.21

### Patch Changes

- Updated dependencies [4309023]
  - @partylayer/core@0.13.0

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

## 0.2.15

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0

## 0.2.14

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0

## 0.2.13

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0

## 0.2.12

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0

## 0.2.11

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
  - @partylayer/core@0.5.0

## 0.2.10

### Patch Changes

- Updated dependencies [53b1714]
  - @partylayer/core@0.4.0

## 0.2.9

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
