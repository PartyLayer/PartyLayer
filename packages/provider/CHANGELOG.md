# @partylayer/provider

## 0.8.2

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/core@0.21.0

## 0.8.1

### Patch Changes

- df43322: `toPartyLayerError` maps a bare `-32002` (resource unavailable) answering a method that sends no command, such as `connect`, `ledgerApi` or `signMessage`, to `TRANSPORT_ERROR` instead of `WALLET_NOT_INSTALLED`. Wallets and the reference dApp SDK use `-32002` when the wallet, or a proxy in front of it, is unavailable or a request timed out, so telling users to install a wallet they already have was wrong. `WALLET_NOT_INSTALLED` still comes back when the error carries `data.originalCode: 'WALLET_NOT_INSTALLED'`. A bare `-32002` answering `prepareExecute` or `prepareExecuteAndWait` is unchanged: its outcome stays unknown.

- c61df72: A wallet ledger proxy that refuses reads for too many requests is now reported as `RATE_LIMITED` (`RateLimitedError`), on every wallet.

  Wallet reads (`client.ledgerApi`, `useLedgerApi`, `createWalletLedgerReader`, the holdings hooks) go through the connected wallet's own ledger proxy, which may rate limit them. Until now such a refusal reached the app as `TRANSPORT_ERROR`, and on the `asProvider()` bridge path as `INSUFFICIENT_TRAFFIC`, which told users to top up traffic they did not need.
  - New error code `RATE_LIMITED` and class `RateLimitedError` (`retryable: true`), exported from `@partylayer/core` and `@partylayer/sdk`. `details.rpcCode` and `details.httpStatus` keep what the wallet reported. Nothing was read or written and the session stays connected. PartyLayer never retries it.
  - Recognised signals, read from the shipped wallet SDKs: CIP-0103 `-32005`, which 5N Loop's SDK and the reference CIP-0103 transport send for an HTTP 429 and which the Console, Send, Supanova and Vala SDKs define or pass through from the wallet; and an HTTP 429 named in the SDK's error message (Walley, Cauri, Supanova). An HTTP 413 sent as `-32005` is not a rate limit. A wrapped error is read through its `cause`.
  - `toPartyLayerError` (`@partylayer/provider`) maps a bare `-32005` answering a method that dispatches no command to `RATE_LIMITED` (an HTTP 413 to `INVALID_REQUEST`). Answering `prepareExecute`, `prepareExecuteAndWait` or an unnamed method it stays `INSUFFICIENT_TRAFFIC`, and on submissions nothing changes in the SDK either.
  - Remote wallets (`createRemoteWalletAdapter`): an HTTP 429 is CIP-0103 `-32005`, as the reference transport sends it, and a rate limited restore keeps the saved session instead of dropping it.
  - Concurrent identical wallet ledger reads for the same session (any GET, and the active-contracts, completions and update-by-id POST reads) are sent to the wallet once and every caller gets the answer. Only the in-flight request is shared: nothing is cached, and writes, other sessions and other networks are never shared.
  - `@partylayer/react-native` bundles the SDK client, so its headless client gets the same `RATE_LIMITED` reporting and read sharing.

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0

## 0.8.0

### Minor Changes

- 973b6db: Breaking: the CIP-0103 provider (`client.asProvider()`, `createProviderBridge`, `PartyLayerProvider`) now answers exactly as the CIP-0103 OpenRPC definition (openrpc-dapp-api.json 0.5.0) and the reference `@canton-network/dapp-sdk` 1.12.0 do.
  - `signMessage` returns `{ signature }` instead of a bare string. Migration: replace `const sig = await provider.request({ method: 'signMessage', ... })` with `const { signature } = await provider.request(...)`. `client.signMessage()` and `useSignMessage` are unchanged.
  - `ledgerApi` on the provider returns the parsed response body on every path; `client.ledgerApi()` keeps `{ response: string }`.
  - `connect`, `isConnected` and `status.connection` include `isNetworkConnected`; `disconnect` and `prepareExecute` return `null`. Calling `connect` while connected no longer logs in again.
  - `connected` is no longer synthesized: only an asynchronous wallet emits it, with a `StatusEvent`. `PartyLayerProvider` reads that payload and is connected after an async login.
  - A disconnected `statusChanged` reports the wallet's own status, with PartyLayer's reason in `connection.reason`.
  - Every event a wallet pushes on an extension channel is forwarded, including `messageSignature`; a failed `txChanged` keeps the wallet's `error`.
  - Error codes: `-32003` maps to `TRANSACTION_REJECTED` for every method, `-32004` to `CAPABILITY_NOT_SUPPORTED`, `-32000`/`-32602`/`-32600`/`-32700` to `INVALID_REQUEST`, and `TIMEOUT` to `-32002` with `data.originalCode: 'TIMEOUT'`.
  - `canton:requestProvider` is dispatched with `detail: {}`; announce metadata reads `status.provider.id` and a string `network.ledgerApi`.
  - On a user disconnect, the page-global `splice_discovery_client_session` hint is cleared when it names that wallet.
  - `@partylayer/core` CIP-0103 types follow the OpenRPC definition; PartyLayer's preapproval fields move to `PartyLayerAccountExtension`.

### Patch Changes

- a2530d6: The CIP-0103 conformance runner now checks what the standard defines, and the test wallets answer as a real CIP-0103 wallet does.
  - `@partylayer/conformance-runner`: every result and event payload is validated against the CIP-0103 OpenRPC definition (`openrpc-dapp-api.json` 0.5.0, vendored with its source commit). A method that needs a session must answer 4100 or 4900 before connecting, and an unknown method 4200 or -32601. The transaction lifecycle runs only with `options.prepareExecuteParams`, a command the wallet can execute; without one it is reported as skipped, never as passed. `signed` is no longer required. The report adds `skipped` and `openRpcVersion`. Breaking for callers that relied on the lifecycle passing without a command: pass `prepareExecuteParams`.
  - `@partylayer/testing`: `announceMockWallet` and `mockWalletInjectionScript` answer `SPLICE_WALLET_EXT_READY` with `SPLICE_WALLET_EXT_ACK`, so the reference `@canton-network/dapp-sdk` lists them as it lists a real extension. `mockWalletInjectionScript` returns `{ signature }`, the full `ConnectResult`, the parsed Ledger API body, 4100 before connecting and -32602 for a `prepareExecute` without `commands`.
  - `@partylayer/provider`: the bridge refuses a `prepareExecute` without a `commands` array with -32602, before anything is signed or sent.
  - `@partylayer/sdk`: when a wallet ends the session itself, `asProvider()` reports the wallet's own disconnected `statusChanged`, as the reference SDK does.

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0

## 0.7.2

### Patch Changes

- 0098f63: README fixes: relative links that returned 404 on npmjs.com are absolute. The React Native README now says it covers 4.x and explains the 3.0 and 4.0 majors (they follow the `@partylayer/sdk` peer range).

## 0.7.1

### Patch Changes

- 24f4e2d: A wallet's Ledger API error now keeps its JSON-RPC code on the provider bridge (`client.asProvider()`) for app-supplied and bespoke adapters. Before, a 4100 scope refusal came out as 4900 "disconnected", and 4900, 4200 and -32602 came out as -32603 "internal error". The PartyLayer error code is unchanged; the wallet's code is kept as `details.walletRpcCode`.
- 7388d5a: A wallet error whose JSON-RPC error object sits at `err.error` (`{ code, message, data }`, with no `code` of its own) now keeps its code. A -32003 is reported as a definite failure, 4100 and -32602 keep their meaning on `asProvider()` instead of becoming -32603, and an internal error after the request was sent is an unknown outcome. Core now exports the shared submit-error mapping (`mapSubmitError`, `unknownIfDispatched`, `isTransactionRejected`) and the reader `jsonRpcError`, so every CIP-0103 submit path applies the same rules.
- f5600c8: Tabs of one origin now show the same session. When another tab connects a different session, switches wallet or logs out, the client follows it through its default browser storage: its own session ends locally (`session:disconnected` with `reason: 'other_tab'`, and no wallet disconnect, since the wallet connection may be the one the other tab now uses), then the other tab's session is restored without a wallet prompt, even after a logout in this tab. A tab never writes or clears the stored session while following, so a tab that is behind cannot delete a newer tab's session, and a session it cannot restore stays stored for the tab that owns it. The provider bridge forwards `other_tab`, and the session store ends the session without reconnecting, clearing or broadcasting. `PartyLayerKit`'s other tab no longer shows a stale account after a disconnect or a switch.
- a51c5c5: Announced browser-extension wallets are no longer cut off after 30 seconds while the user approves. `connect` has no channel deadline: the caller's own `connect({ timeoutMs })` or abort signal ends the wait, instead of a fixed 30 s limit. `signMessage`, `prepareExecute` and `prepareExecuteAndWait` wait up to 10 minutes (`EXTENSION_APPROVAL_TIMEOUT_MS`), so a slow approval (unlock, then a passkey) is no longer reported as a timeout while the extension still shows it, and an extension that died mid-request still ends the call. That ceiling, `destroy()`, and the new `abortPending()` end a pending request marked as delivered, so a submission they interrupt is reported as outcome unknown, never as failed. Silent reads keep the 30 s limit, also marked as delivered.
- a51c5c5: The provider bridge now passes `walletId`, `timeoutMs`, `signal`, `preferInstalled` and `onDisplayUri` from `connect` params to the client. `useSession().connect({ walletId })` (React and Vue) and `store.connect({ walletId })` connect the wallet that was asked for, instead of the first wallet in the list, and can be cancelled with a signal.
- 199197c: `toPartyLayerError` maps a bare -32603 or 4900 answering `prepareExecute` / `prepareExecuteAndWait` to `SUBMISSION_OUTCOME_UNKNOWN`, as the SDK's own submit paths do, instead of `INTERNAL_ERROR` / `SESSION_EXPIRED`.
- 7a44e16: The session store follows wallet switches, logouts and late answers more accurately:
  - A switch from one wallet to another made through the client is now one party change. It emits `party:changed` and calls `onInvalidate`, with no `disconnected` status in between and no reconnect scheduled. Before, it looked like a disconnect followed by a new connect.
  - A logout made through the client's `disconnect()` (for example the React Native connect button) is now broadcast to the other tabs and never reconnects.
  - A party or network message from another tab is ignored when this tab already shows that value or is not connected. Before, it could emit a duplicate `party:changed`, or give a disconnected tab a network.
  - A restore that answers after the user started a connect or a disconnect no longer overwrites that state.
  - A reconnect attempt in flight stops when the user connects or disconnects.
  - A first visit with no saved session no longer shows `reconnecting`.
  - The provider bridge passes the reason a session ended on as `reason` on `statusChanged`, and forwards `allowWallets` and `requiredCapabilities` from `connect` params to the client.

- 952f878: A browser extension that announced itself on the page but does not answer the silent `status` read before `connect` is no longer reported as `WALLET_NOT_INSTALLED`, which made apps tell the user to install a wallet they have. It is now a retryable `TIMEOUT` with `details.reason: 'extension_not_responding'` and a message asking the user to open the extension and try again. The extension channel also waits 5 seconds instead of 3 (`EXTENSION_LIVENESS_TIMEOUT_MS`), so an extension whose service worker starts cold is less likely to miss it.
- 9ec83a5: A transaction the wallet or the ledger definitively rejected (CIP-0103 `-32003`, or the wallet's explicit failed or rejected result) is now `TransactionRejectedError` with code `TRANSACTION_REJECTED`, instead of `TRANSPORT_ERROR` with "please try again" advice. It is still a definite failure: `details.transactionStatus` stays `'failed'`, `tx:status` reports `failed`, and PartyLayer never submits it again on its own. A `-32003` whose message names exhausted traffic is `InsufficientTrafficError`. If you matched `code === 'TRANSPORT_ERROR'` together with `details.transactionStatus === 'failed'`, match `TRANSACTION_REJECTED` instead.

  A malformed transfer intent, such as a numeric `amount`, is now `InvalidRequestError` (`INVALID_REQUEST`, `details.submitted: false`) instead of `TRANSPORT_ERROR`: nothing was sent.

- 0ac3527: Connecting to a browser extension that announced itself but no longer answers (disabled, removed, or updated while the page stayed open) now fails within about 3 seconds as `WALLET_NOT_INSTALLED`, with a message saying the extension is not responding. Before, the click waited for the whole connect deadline (two minutes by default) and then reported a timeout. Before `connect`, the extension channel sends a silent `status` read; any answer, an error included, lets the connect go ahead as before. The new `livenessTimeoutMs` option of `createExtensionChannelProvider` sets that wait.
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

## 0.7.0

### Minor Changes

- b2afa50: The provider bridge supports `prepareExecuteAndWait`: it submits once and returns the executed transaction when the wallet reports a ledger update id, otherwise it throws `SUBMISSION_OUTCOME_UNKNOWN` and never resubmits. `session:expired` now produces a disconnected `statusChanged`, and a wallet that reports a different command id no longer causes a second `failed` event.
- 16c83aa: `toPartyLayerError` takes an optional `{ method }`. A `-32002` error without `data.originalCode` from `prepareExecute`, `prepareExecuteAndWait`, or an unknown method now maps to `SUBMISSION_OUTCOME_UNKNOWN` (a `SubmissionOutcomeUnknownError`) instead of the definite `WALLET_NOT_INSTALLED`: CIP-0103 wallets use `-32002` when a submission's outcome is unconfirmed, so it may still commit and must not be sent again. Other methods keep the previous mapping. Pass the request's method to get it. For the same methods, a bare `-32000` now maps to `SUBMISSION_OUTCOME_UNKNOWN` instead of the retryable `TIMEOUT`, and a bare `-32003` maps to a definite `TRANSPORT_ERROR` with `details.transactionStatus: 'failed'` (the same error the forward map sends out as `-32003`) instead of `USER_REJECTED`. An error that carries `data.originalCode` now comes back with that PartyLayer code (a blocked window stays `POPUP_BLOCKED`), except that a `TIMEOUT` answering a submission comes back as `SUBMISSION_OUTCOME_UNKNOWN` and a `-32003` whose details say the transaction failed stays a `TRANSPORT_ERROR` failure, never `USER_REJECTED`.

### Patch Changes

- fb850b6: The CIP-0103 bridge emits one `executed` or `failed` per command id. Console and Cantor8 report `executed` themselves and the receipt reported it again, so dApps saw `pending, executed, executed`.
- 1bdfc91: The CIP-0103 bridge no longer forwards a `txChanged` event that names no command id. It used the event's ledger update id as the `commandId` instead, so a dApp could match the event to the wrong command.
- 4f778a4: The CIP-0103 bridge now reports transaction outcomes with the codes CIP-0103 wallets use. A submission whose outcome is unknown is `-32002` (was `-32603`), so a dApp no longer mistakes it for an internal error it may retry; `data.originalCode` stays `SUBMISSION_OUTCOME_UNKNOWN`, and `toPartyLayerError` maps it back to the same code. A transaction the wallet or ledger reported failed is `-32003` Transaction Rejected (was `-32603`). A user rejection before submission stays `4001`.
- 2c5381a: Verify live Vala and Cauri sessions after hosted approval, and allow cancelled
  wallet connections to be retried. Reuse Loop's native CIP-0103 provider across
  client recreation. Preserve Ledger API query parameters and distinguish
  transaction failures, submission acknowledgements, and ledger update IDs.
  Discard stale React wallet discovery, approval and Console transport results.
  Expose Console’s native Ledger API and pass ledger request bodies, paths and
  queries through the official Walley provider.
  Keep Walley's reviewed ledger capability available when restoring a wallet
  session from an earlier cached catalog.
- cc15ac6: Add `POPUP_BLOCKED` (`PopupBlockedError`) and `SUBMISSION_OUTCOME_UNKNOWN` (`SubmissionOutcomeUnknownError`). A blocked approval window is no longer reported as a user rejection, and a transaction whose outcome is unknown is no longer reported as rejected or failed. Never resubmit on `SUBMISSION_OUTCOME_UNKNOWN`; confirm on the ledger instead.
- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0

## 0.6.3

### Patch Changes

- 9e08855: Keep discoverable wallets visible in beta, preserve their announced names and icons, and combine dual registrations when the announced provider's status confirms the same installed wallet identity.
- Updated dependencies [9e08855]
  - @partylayer/core@0.16.3

## 0.6.2

### Patch Changes

- Reject malformed provider request envelopes and parameter shapes with numeric
  CIP-0103 errors before calling a wallet or opening an extension channel. Apply
  the same validation to the native provider and the client compatibility bridge.

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0

## 0.6.1

- Forward same-window, same-origin, target-scoped wallet notifications through
  extension channels. Attach listeners lazily, release idle listeners, pool SDK
  channels per target and support explicit teardown of pending RPCs.

### Patch Changes

- Route combined-only transaction wallets directly to submission. Keep separate
  signing for wallets that advertise it, bind submission to the same session and
  reject duplicate pending command ids. Emit signed/executed events only from
  actual signature metadata and ledger update/offset evidence. Lost submit
  responses remain unknown; never retry or manufacture failed/completed events.
  A disconnected bridge no longer invents an active Devnet network.

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0

## 0.6.0

### Minor Changes

- 9e8ca31: **Breaking, and one value changes meaning rather than merely appearing.**

  **`transactionHash` is now optional**, so an adapter with no honest value omits it. If you read `receipt.transactionHash` or `signed.transactionHash`, you must handle `undefined`.

  **On Loop, `receipt.updateId` has changed meaning.** It previously held `submission_id ?? command_id` — a submission id identifies the request, not the committed update. It now holds the Loop SDK's real `update_id`, and is **omitted when that is absent**. So a consumer reading `receipt.updateId` on Loop who previously always got a string may now get `undefined`, and the string they got before did not mean what its name said. This is a value quietly changing meaning, not a field appearing, so it will not show up as a type error at the point that matters.

  **Grep your own code for `String(receipt.transactionHash)`.** Now that the field is optional, that renders the literal text `"undefined"` — it compiles, it is not a type error, and it reaches your UI looking like ordinary output. Template interpolation (`` `${receipt.transactionHash}` ``) and string concatenation do the same. Three such sites existed inside this repository and are fixed here; yours are yours to find.

  ## Why this is breaking, by the rules

  `docs/releasing.md` lists "Changing method signatures (parameters, return types)" as a breaking change. `TxReceipt.transactionHash` and `SignedTransaction.transactionHash` go from `TransactionHash` to `TransactionHash | undefined`, so every consumer reading them must now handle absence. It is a breaking change and is described as one here.

  `@partylayer/react` (2 → 3) and `@partylayer/vue` (1 → 2) take major bumps for it. `@partylayer/core`, `@partylayer/sdk` and `@partylayer/provider` are pre-1.0 and take minor bumps: a jump to 1.0.0 would announce a stability commitment this change does not warrant, and 0.x already sets the expectation that a minor can break. Read the change, not the number.

  Also optional, for the same reason and from the same source: `TxStatusUpdate.txId` (core) and `TxStatusEvent.txId` (sdk).

  ## Who is affected

  The compiler enumerated this, not a grep. Every site that had to change:
  - `@partylayer/sdk` — the three `tx:status` emissions in `client.ts` (sign, submit, transfer)
  - `@partylayer/provider` — `BridgeableClient`'s structural type, and the `signed` / `executed` CIP-0103 payloads
  - `@partylayer/react` and `@partylayer/vue` — the `TransactionToast` detail line

  If you read `receipt.transactionHash`, you now need to handle `undefined`. If you want a ledger identifier, prefer `receipt.updateId`: it is the ledger's own id for the committed update, and several wallets report a real one while having no hash at all.

  **Watch for `String(receipt.transactionHash)`.** That pattern compiles fine and renders the literal text `"undefined"` — a new placeholder created by the very change that removed the old ones. Three such sites existed inside this repository and are fixed here; check yours.

  ## The finding this comes from

  **A required field with no honest value is a defect factory.**

  Nine sites across five adapters manufactured a transaction hash: `tx_<now>_<random>`, `tx_<now>`, `'pending'` (three times), `''`, a command id, a signature. Not one of them was a fallback anybody designed. Every one existed because the type demanded a value the code path could not produce, and the adapter had nowhere to put nothing.

  Two of the nine were found only while making this change — in our Bron adapter, which an earlier survey of this exact problem had missed because they were ternaries rather than `??` chains. That is the argument in miniature: fixing the sites one at a time finds the ones you already know how to look for, and leaving the field required guarantees the next adapter writes a tenth.

  ## Also fixed here
  - **`BronAdapter`** omits `transactionHash` instead of reporting the word `'pending'` as one (two sites).
  - **`LoopAdapter`** omits it instead of reporting the command id under it. The command id is still reported as `commandId`, which is true of it. A real value under a wrong name is the same error as a fabricated one for anyone reading the field by its name.

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0

## 0.5.2

### Patch Changes

- f7ee857: Injected discovery accepts an optional list of extra window global paths, so a wallet at its own dedicated global can be found. Announce discovery tolerates alternate id shapes (providerId, id, info.uuid, info.rdns, first non-empty wins) and adds a development-only warning, deduped per event shape, when an announce cannot be consumed. The warning never throws, never blocks discovery, and is silent in production.
- 4309023: Widen the internal error code map to a Partial record so the new core SYNCHRONIZER_ERROR code compiles and falls through to the INTERNAL_ERROR default; no existing mapping changes.
- Updated dependencies [4309023]
  - @partylayer/core@0.13.0

## 0.5.1

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1

## 0.5.0

### Minor Changes

- d7317a5: Classify insufficient traffic errors with their own code.

  Traffic exhaustion already reached the kit through the wallet mediated path and was
  flattened into a transport error. It now has its own `INSUFFICIENT_TRAFFIC` code with an
  `InsufficientTrafficError` class. The generic error mapper recognizes the strings Canton
  actually produces (`insufficient traffic` and `AboveTrafficLimit`, case insensitively),
  checked before the rejection branch since Canton's real rejection string contains the
  word rejected. On the Provider surface the code maps to the existing, spec sanctioned
  `-32005` (limit exceeded), which was defined but unused, so no proprietary code is
  introduced. The Loop adapter's `PaymentRequiredError` (402) is re-pointed from transport
  to `INSUFFICIENT_TRAFFIC`, keeping every detail field.

  Synchronizer failures stay out of the taxonomy because they are dApp mediated (Model 2):
  they surface inside the dApp's own ledger and registry calls, not the wallet path. That
  boundary is now documented in the error codes reference.

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0

## 0.4.0

### Minor Changes

- Carry the wallet's payout preapproval signal through to the account exposed by the session hooks.

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.11.0

## 0.3.2

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0

## 0.3.1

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

## 0.3.0

### Minor Changes

- a3f2ea4: Fix the announce-discovery race: a wallet that announces (`canton:announceProvider`) **after** the one-shot request window, or on inject before any request, was missed, surfacing as `Wallet "…" did not announce`.
  - **@partylayer/provider** (additive): new `subscribeAnnouncedProviders(onProvider, opts)`, a PERSISTENT (EIP-6963-style) announce subscription that captures late and inject-time announces until the returned unsubscribe runs, and `waitForAnnouncedProvider(predicate, { timeoutMs })`, which resolves the moment a matching announce arrives (vs a fixed window). The existing one-shot `discoverAnnouncedProviders` / `discoverProviders` are **unchanged**.
  - **@partylayer/sdk** (patch): the client mounts one persistent accumulator at construction (read by `aggregateAnnouncedWallets`, torn down in `destroy()`), so a late/inject-time announce surfaces in `listWallets()`. No public API change.
  - **@partylayer/adapter-send** (minor): `SendProvider` resolves its channel via resolve-on-arrival (`waitForProvider`), so a late Send announce is no longer missed. Detect and connect now use **split bounds** mirroring the EIP-6963 reactive-readiness model: `detectInstalled`/`isInstalled` waits ~1000ms (best-effort readiness, won't stall the UI when Send is absent; the persistent accumulator self-corrects a later announce), while the deliberate connect/request path waits 3000ms. New `SendProviderOptions.detectTimeoutMs` (default 1000) alongside `announceTimeoutMs` (default 3000). The legacy `SendProviderOptions.discover` hook is **kept (deprecated)**, wrapped for backward compatibility.

  Both the Send connect path and the generic announce path now benefit from the shared persistent primitive. Listeners are removed on teardown (no leak).

## 0.2.6

### Patch Changes

- 5546a90: Add `AdapterNotRegisteredError`: an actionable, catchable error when connecting to a popup/remote (`transport: 'discovery-adapter'`) wallet whose app-supplied provider adapter was never registered.

  Previously `connect({ walletId: 'walley' })` for a known-but-unwired discovery wallet threw a bare `WalletNotFoundError` ("Wallet 'walley' not found"), conflating a config gap with a missing wallet. Now the SDK throws `AdapterNotRegisteredError` (code `ADAPTER_NOT_REGISTERED`) with a generic, registry-derived message that tells you how to wire it: `adapters: [{ providerId, create }]`. Distinct from `WalletNotFoundError` so higher-level UIs (e.g. PartyLayerKit) can catch it specifically. Scoped strictly to `discovery-adapter` entries; truly-unknown wallets still throw `WalletNotFoundError`. Maps to JSON-RPC `INVALID_PARAMS` on the provider surface.

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0

## 0.2.5

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0

## 0.2.4

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0

## 0.2.3

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0

## 0.2.2

### Patch Changes

- 27e5b68: A2 (G4): `discoverAnnouncedProviders` now routes the default announce→provider
  factory to `target ?? id` (canonical provider.md: `target` defaults to `id` when
  omitted). An announce without an explicit `target` still binds the announcing
  wallet's own extension channel. Never a shared/undefined slot.
- 76972de: A2.1: `discoverProviders` now resolves injected (`window.canton` scan) entries to
  their REAL identity and tags `identityResolved` (additive):
  - when a sync `provider.id` or a `status().provider.id` probe yields a real id,
    the entry's `id` IS that id (not the `'canton'` scan path id) and
    `identityResolved: true`, so the SDK identity-bridge matches the right wallet
    (e.g. Console's bare slot status() → `lpnf…` → bridges to console);
  - when neither resolves (identity-less bare slot), the entry keeps the path id
    and is `identityResolved: false` so consumers drop it.

  Announce-discovered entries are always `identityResolved: true` (the announce id
  is the real id). Fixes the live phantom "Canton Wallet" (`browser:ext:canton`)
  listing on partylayer.xyz post-A2, which came from the path id `'canton'` leaking
  through as a wallet identity.

## 0.2.1

### Patch Changes

- 9642aee: refactor(provider): re-export CAIP-2 utils from @partylayer/core (no API change)

  `CANTON_NETWORKS`, `toCAIP2Network`, `fromCAIP2Network`, `isValidCAIP2` now live
  in @partylayer/core; provider re-exports them so its public surface and
  bridge.ts imports are unchanged.

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
  - @partylayer/core@0.5.0

## 0.2.0

### Minor Changes

- 42c862d: Add `canton:announceProvider` (EIP-6963-style) wallet discovery.

  Some Canton wallets (notably **Send**) do not reliably expose `window.canton`:
  when another wallet (e.g. Console) owns the single `window.canton` slot, the
  announce wallet was missed. Discovery now ALSO listens for the
  `canton:announceProvider` handshake, so announce wallets are found regardless
  of who owns `window.canton`.

  New additive exports on `@partylayer/provider`:
  - `discoverAnnouncedProviders(options?)`: dispatches `canton:requestProvider`
    and resolves each `canton:announceProvider` reply to a working CIP-0103
    provider.
  - `discoverProviders(options?)`: merges the existing synchronous
    `window.canton` scan with announce results, **deduped by stable provider id**
    (a wallet reachable both ways, e.g. Console, appears exactly once). The
    injected entry's stable id is resolved sync-id → capped read-only `status()`
    probe (`provider.id`, no popup) → path id, since live `window.canton`
    (Console) exposes no top-level `id`; announce entries are keyed by their own
    id and are NOT status-probed, so an offline announce wallet (Send) never
    blocks discovery. The direct `window.canton` provider wins the dedup over the
    announce shim.
  - `createExtensionChannelProvider` only accepts responses posted on the page's
    own `window` and (when available) matching origin.
  - `createExtensionChannelProvider(options?)`: a self-contained CIP-0103
    provider over the splice-wallet `target` postMessage channel (the transport
    for announce wallets). `discoverAnnouncedProviders` uses it by default;
    `options.createProvider` is injectable to substitute another implementation.
  - `DiscoveredProvider.icon?` (new optional field) and the `AnnouncedWallet`,
    `AnnounceDiscoveryOptions`, `ExtensionChannelOptions` types.

  The `target` postMessage handshake is implemented natively (mirroring the
  splice-wallet protocol) rather than via `@canton-network/dapp-sdk`: that
  package's single bundled entry statically imports `@walletconnect/sign-client`
  (an uninstalled optional peer), which breaks every downstream webpack/Next
  build that pulls `@partylayer/provider` into its graph, so it is deliberately
  NOT a dependency. No external runtime dependency is added.

  `discoverInjectedProviders()` (the `window.canton` scan) is unchanged, as is
  its return type. No behavior change to existing discovery, `adapter-send`, or
  any other adapter.

- c18a275: Add framework-agnostic session React hooks (Step 6b), additively.
  - **@partylayer/react**: new `useAccount()` and `useAccountEffect()` hooks
    (wagmi parity) backed by the `@partylayer/session` core via
    `useSyncExternalStore` (SSR-safe). `PartyLayerProvider` now creates and
    shares a `SessionStore` (CIP-0103 provider + a new SSR-safe
    `createLocalStorage()` adapter), running `init()` on mount and `destroy()`
    on unmount. The existing `useSession` hook is **unchanged** (still
    SDK-layer, returns `Session | null`); the two coexist until the M2 react v2
    unification.
  - **@partylayer/provider**: export the existing `BridgeableClient` type
    (`export type { BridgeableClient }`), additive, no runtime change.

  All changes are additive and backward-compatible (no existing export removed,
  renamed, retyped, or behaviorally changed).

  NOTE: `@partylayer/react` now depends on `@partylayer/session` via
  `workspace:^`. `@partylayer/session` is still private (0.1.0) and publishes at
  the M1 cut: **do not publish `@partylayer/react` until `@partylayer/session`
  is published; both go out together at M1.**

### Patch Changes

- Updated dependencies [53b1714]
  - @partylayer/core@0.4.0

## 0.1.7

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.3.0

## 0.1.3

### Patch Changes

- fix: resolve workspace:\* protocol in published packages and add ledgerApi support
- Updated dependencies
  - @partylayer/core@0.2.6

## 0.1.1

### Patch Changes

- Update repository URLs and metadata for public release. Add README documentation for all packages.
- Updated dependencies
  - @partylayer/core@0.2.4
