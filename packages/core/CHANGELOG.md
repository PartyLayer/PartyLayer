# @partylayer/core

## 0.21.0

### Minor Changes

- 7277ab7: WalletConnect support is now a separate install, so apps that do not offer it no longer download WalletConnect's packages or meet their license.

  If you use WalletConnect, install `@partylayer/adapter-walletconnect` and change `walletConnect={{ projectId }}` to `walletConnect={walletConnect({ projectId })}`, with `walletConnect` imported from that package. Apps that do not use WalletConnect change nothing. See https://partylayer.xyz/docs/migration#react-4-0.

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.

## 0.20.0

### Minor Changes

- c61df72: A wallet ledger proxy that refuses reads for too many requests is now reported as `RATE_LIMITED` (`RateLimitedError`), on every wallet.

  Wallet reads (`client.ledgerApi`, `useLedgerApi`, `createWalletLedgerReader`, the holdings hooks) go through the connected wallet's own ledger proxy, which may rate limit them. Until now such a refusal reached the app as `TRANSPORT_ERROR`, and on the `asProvider()` bridge path as `INSUFFICIENT_TRAFFIC`, which told users to top up traffic they did not need.
  - New error code `RATE_LIMITED` and class `RateLimitedError` (`retryable: true`), exported from `@partylayer/core` and `@partylayer/sdk`. `details.rpcCode` and `details.httpStatus` keep what the wallet reported. Nothing was read or written and the session stays connected. PartyLayer never retries it.
  - Recognised signals, read from the shipped wallet SDKs: CIP-0103 `-32005`, which 5N Loop's SDK and the reference CIP-0103 transport send for an HTTP 429 and which the Console, Send, Supanova and Vala SDKs define or pass through from the wallet; and an HTTP 429 named in the SDK's error message (Walley, Cauri, Supanova). An HTTP 413 sent as `-32005` is not a rate limit. A wrapped error is read through its `cause`.
  - `toPartyLayerError` (`@partylayer/provider`) maps a bare `-32005` answering a method that dispatches no command to `RATE_LIMITED` (an HTTP 413 to `INVALID_REQUEST`). Answering `prepareExecute`, `prepareExecuteAndWait` or an unnamed method it stays `INSUFFICIENT_TRAFFIC`, and on submissions nothing changes in the SDK either.
  - Remote wallets (`createRemoteWalletAdapter`): an HTTP 429 is CIP-0103 `-32005`, as the reference transport sends it, and a rate limited restore keeps the saved session instead of dropping it.
  - Concurrent identical wallet ledger reads for the same session (any GET, and the active-contracts, completions and update-by-id POST reads) are sent to the wallet once and every caller gets the answer. Only the in-flight request is shared: nothing is cached, and writes, other sessions and other networks are never shared.
  - `@partylayer/react-native` bundles the SDK client, so its headless client gets the same `RATE_LIMITED` reporting and read sharing.

## 0.19.0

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

## 0.18.0

### Minor Changes

- bedeae9: Redesigned connect button, wallet modal and account menu.
  - **Party ids** show as `hint::abcd…wxyz`: the hint plus fingerprint characters, never the hint alone, without the `1220` prefix every party shares. The new `formatPartyId` export (in `@partylayer/core`, re-exported by `@partylayer/react`) gives this short form, a screen-reader label and the full id. `truncatePartyId` is unchanged and now deprecated.
  - **Visible keyboard focus** on every control, and hover and press styles in one stylesheet instead of JavaScript handlers. The theme gains optional tokens (`focusRing`, network chip colours, badge colours, QR colours, `shadows`, `motion`, `modalWidth`, `zIndex`, `fontFamilyMono`); existing themes work unchanged.
  - **Primary buttons in the modal use the theme's `primaryForeground`**, so dark accents get readable labels.
  - **Mobile**: at 560px and below (or a touch screen up to 768px) the modal and the account menu become bottom sheets, with no backdrop blur and safe-area padding.
  - **Wallet list**: the last wallet used on this network is listed first, marked "Last used" (wallet id and network only, in `localStorage`; turn off with `rememberLastWallet={false}` on `PartyLayerKit` or `WalletModal`). Loading shows skeleton rows. A wallet that answers within 150 ms goes straight to its result without a connecting flash, and after 8 seconds a hint says where the request may be.
  - **QR pairing**: a Copy link button (only for a WalletConnect `wc:` link or an allowlisted wallet page). Custom-scheme links open in the same tab.
  - **Connected button**: a network chip on Devnet and Testnet (`showNetwork`), "Wrong network" in the normal font, the wallet's registry name for `connectedLabel="wallet"`, and a ring on the avatar while a transaction is waiting for approval or its outcome is unknown.
  - **Account menu**: Copy party ID (copies the full id), a callout when a transaction's outcome is unknown, and Disconnect asks for confirmation while a transaction is open, with "Stay connected" as the default.
  - **Screen readers**: the dialog is labelled by each view's heading, focus moves to that heading on every view change, and one polite live region announces loading, search results and copy feedback.
  - **Smaller initial bundle**: the wallet picker loads on demand (prefetched on hover, focus and idle). The initial connect surface drops from 29.9 kB to 23.2 kB gzip.
  - 25 new strings in all 14 languages.
  - **React Native**: pressing the connected `ConnectButton` opens an account sheet (network, Copy party ID through the new `onCopy` prop, Disconnect, Cancel) instead of disconnecting at once. Both sheets have top-only corners and a handle. Every chrome string can be translated with the new `messages` prop (`defaultMessages` holds the English), connect errors show per-code copy instead of the adapter's raw message, native wallets get a CIP-0103 badge, and `lastWalletStorage` lists the last connected wallet first.

- 3a3aca0: `OfficialProviderAdapter` gains an optional `requestTransfer(intent, { partyId, network })` member. A wallet on the generic discovery path that can build, show, sign and execute a transfer from an intent implements it, and the SDK's discovery bridge then offers `client.requestTransfer` and the `transfer` capability. Existing adapters are unaffected.
- 7388d5a: A wallet error whose JSON-RPC error object sits at `err.error` (`{ code, message, data }`, with no `code` of its own) now keeps its code. A -32003 is reported as a definite failure, 4100 and -32602 keep their meaning on `asProvider()` instead of becoming -32603, and an internal error after the request was sent is an unknown outcome. Core now exports the shared submit-error mapping (`mapSubmitError`, `unknownIfDispatched`, `isTransactionRejected`) and the reader `jsonRpcError`, so every CIP-0103 submit path applies the same rules.

### Patch Changes

- 9ec83a5: `connect()` without a `walletId` no longer picks the first catalog wallet whether or not it is installed. It connects the first wallet present on the page (an installed extension, or a wallet that announced itself), and never a popup or QR wallet the user did not choose. When none is present it rejects with `WalletNotInstalledError` (`WALLET_NOT_INSTALLED`, `details.reason: 'no_installed_wallet'`) whose message says to pass a `walletId` from `listWallets()` or to show a wallet picker. `WalletNotInstalledError` takes an optional third argument with a custom `message` and extra `details`.

  Every error class listed in the error reference is now exported from `@partylayer/sdk`: `NetworkMismatchError`, `InsufficientTrafficError`, `SynchronizerError`, `WalletRefusedError`, `TransactionRejectedError` and `InvalidRequestError` no longer require installing `@partylayer/core`.

- e0a3c60: Console's network labels (`CANTON_NETWORK_DEV`, `CANTON_NETWORK_TEST`, `CANTON_NETWORK`) now convert to the canonical CAIP-2 id (`canton:da-devnet`, …) in `toCAIP2Network`, and a label already written as `canton:CANTON_NETWORK_DEV` compares equal to its environment. A Console transaction record or ledger read is no longer refused as belonging to another network, so a committed payment no longer ends `unknown` and blocks the next send.
- d2b4bb2: A wallet error with CIP-0103 code 4100 (unauthorized) now maps to `SESSION_EXPIRED` instead of `TRANSPORT_ERROR`. An app can tell a session the wallet no longer holds apart from a network failure and ask the user to reconnect. The wallet's own message is kept.
- 2aaa828: A CIP-0103 4100 (unauthorized) wallet error now maps consistently. It is recognised when the code sits at `error.code` as well as `code`, and it is a `SessionExpiredError`, so `instanceof SessionExpiredError` holds. During connect, where no session exists yet, 4100 keeps its earlier mapping, so a hosted wallet that never became ready no longer reads as "Session expired". `SessionExpiredError` also accepts an optional wallet message, cause and details.
- d2b4bb2: Network comparison accepts the short environment names `canton:dev`, `canton:test` and `canton:main` (and bare `dev`, `test`, `main`) as Devnet, Testnet and Mainnet. A wallet that reports one of them no longer triggers a network mismatch on the matching network. Any other unknown name is still treated as unrecognized.
- 9ec83a5: A wallet that rejects with a plain JSON-RPC object (`{ code: 4001, message }`, not an `Error`) is now mapped by its code, exactly as an `Error` carrying that code. Closing a wallet's connect window that answers this way is `USER_REJECTED` ("cancelled"), not `INTERNAL_ERROR` "Unknown error in connect". This holds for every phase (connect, restore, signing, submit, ledger reads, transfers) and for a code nested at `err.error.code`. `4200` / `-32601` now map to `CAPABILITY_NOT_SUPPORTED`. An ambiguous code after a transaction was sent still reports an unknown outcome.
- bcb50f5: A session now says when its network was assumed rather than reported. A generic CIP-0103 wallet that reports no network (nothing, or `canton:unknown`), and is not tied to one by its host, gets `networkReported: false` on its `Session`. Its `network` is then the dApp's configured network, not something the wallet confirmed. With `networkEnforcement: 'strict'` on mainnet, such a connect is refused with `NETWORK_MISMATCH` (`actual: 'unreported'`). The wallet ledger reader now asks such a wallet for its network again before each read, and refuses the read when the wallet names another network.
- 9ec83a5: The published type declarations now compile in a project with `exactOptionalPropertyTypes: true` and `skipLibCheck: false`. `WalletAdapter.supportsNetwork` and `WalletAdapter.requestTransfer` may be `undefined`, and the generic announce and discovery adapters no longer fail to implement `WalletAdapter` there.
- b10757a: `TransactionToast` (React and Vue) no longer shows "Transaction failed" for a timeout, transport, session or internal error: those prove nothing about the ledger, so the toast shows the unknown outcome and asks the user to check before sending again. Core exports the classifier it uses, `submissionErrorOutcome(error)`, which returns `rejected`, `failed` (proven not committed) or `unknown`.
- 9ec83a5: A transaction the wallet or the ledger definitively rejected (CIP-0103 `-32003`, or the wallet's explicit failed or rejected result) is now `TransactionRejectedError` with code `TRANSACTION_REJECTED`, instead of `TRANSPORT_ERROR` with "please try again" advice. It is still a definite failure: `details.transactionStatus` stays `'failed'`, `tx:status` reports `failed`, and PartyLayer never submits it again on its own. A `-32003` whose message names exhausted traffic is `InsufficientTrafficError`. If you matched `code === 'TRANSPORT_ERROR'` together with `details.transactionStatus === 'failed'`, match `TRANSACTION_REJECTED` instead.

  A malformed transfer intent, such as a numeric `amount`, is now `InvalidRequestError` (`INVALID_REQUEST`, `details.submitted: false`) instead of `TRANSPORT_ERROR`: nothing was sent.

- 8a78056: WalletConnect setup is easier to get right. WalletConnect still needs your application's own project id from https://dashboard.reown.com; PartyLayer does not ship a shared one.
  - In a development build (`NODE_ENV=development`), the SDK now logs one console warning when the wallet catalog offers WalletConnect but no usable project id is configured. The warning says how to enable it. Production builds stay silent, and so does an app that passes its own `adapters`.
  - An empty or whitespace project id, or example text such as `YOUR_PROJECT_ID`, now counts as no project id. WalletConnect stays hidden instead of contacting the relay with an id that cannot work. A real id is trimmed before use.
  - `new WalletConnectAdapter()` now throws `WalletConnectSetupError` for such ids. Its `issue` is `not-configured`, `empty-project-id` or `placeholder-project-id`, and its message explains the fix. Before, it threw a plain `Error`, and only for an empty string.
  - New `getWalletConnectSetup(config)` returns `{ status: 'ready', projectId }` or `{ status: 'needs-setup', issue, message, setupUrl }`, so a custom picker can show the same guidance.

## 0.17.0

### Minor Changes

- 2049393: One receipt contract for every wallet result: `normalizeWalletReceipt()` and `assertReceiptCorrelation()` in core. Status is compared case-insensitively; `failed`/`rejected` or a top-level `error` is a terminal `TransportError` with `details.transactionStatus`. `updateId` is set only from a Canton update id (`1220` + 64 hex); a UUID is never one, and any other wallet value is kept as opaque `reportedUpdateId`. A wallet result whose command id differs from the request, or that names two update ids, is now `SUBMISSION_OUTCOME_UNKNOWN` (was `TRANSPORT_ERROR`) with `commandId`, `reportedCommandId` and `updateId`/`updateIds` in `details`.
- cc15ac6: Add `POPUP_BLOCKED` (`PopupBlockedError`) and `SUBMISSION_OUTCOME_UNKNOWN` (`SubmissionOutcomeUnknownError`). A blocked approval window is no longer reported as a user rejection, and a transaction whose outcome is unknown is no longer reported as rejected or failed. Never resubmit on `SUBMISSION_OUTCOME_UNKNOWN`; confirm on the ledger instead.
- f76ab93: A wallet on another network than the app is now reported instead of silently accepted. Announced, discovery and native-owned wallets read their network from `status`, the primary account and, when those name none, `getActiveNetwork`. Console's labels are understood: `CANTON_NETWORK_DEV` is devnet, `CANTON_NETWORK_TEST` is testnet and `CANTON_NETWORK` is mainnet, so a Console on mainnet now raises `session:networkMismatch` in a devnet app, on the announce path and through `ConsoleAdapter` alike. A network the SDK cannot map is kept as the wallet reported it, so the mismatch is raised instead of the session claiming the app's network. Only a wallet that reports no network at all (or `canton:unknown`) records the app's network. A hosted wallet opened on the registry host for that network is bound to it by the host, so it needs no warning: Walley reports `canton:unknown` on every host (`dev.walley.cc`, `staging.walley.cc`, `walley.cc`) and is recorded on the network whose host it used. Any other such wallet records the app's network with a logged warning.

  `@partylayer/core` adds `resolveReportedNetwork` and `isUnknownNetworkReport` for reading a wallet's reported network the same way.

### Patch Changes

- 2c5381a: Verify live Vala and Cauri sessions after hosted approval, and allow cancelled
  wallet connections to be retried. Reuse Loop's native CIP-0103 provider across
  client recreation. Preserve Ledger API query parameters and distinguish
  transaction failures, submission acknowledgements, and ledger update IDs.
  Discard stale React wallet discovery, approval and Console transport results.
  Expose Console’s native Ledger API and pass ledger request bodies, paths and
  queries through the official Walley provider.
  Keep Walley's reviewed ledger capability available when restoring a wallet
  session from an earlier cached catalog.

## 0.16.3

### Patch Changes

- 9e08855: List Loop on Testnet only when the SDK and registered adapter support it. Preserve the Devnet and Mainnet list for clients using the existing registry contract.

## 0.16.2

### Patch Changes

- 5f4527d: Recognize Send Connect’s Canton Devnet, Testnet and Mainnet identifiers in network comparisons. Preserve the wallet-reported identifier and enforce different-network boundaries.

## 0.16.1

### Patch Changes

- 97a4b15: Generate session IDs with platform cryptographic entropy and fail closed when it is unavailable. Add an optional secure random-bytes hook for native crypto adapters without platform WebCrypto; encryption keys and hardware handles are never session identifiers.

## 0.16.0

### Minor Changes

- 6163ee3: Add account-aware HoldingV2 reads alongside unchanged V1 APIs, typed V2 transfer
  records and actor-group eligibility, exact account-separated balances and a
  server-allowlisted V1/V2 application participant read preset.

  Complete the explicitly configured legacy OAuth callback path with same-origin
  popup/state/PKCE checks, cancellation and validated token responses. Browser
  client secrets and non-PKCE browser authorization are rejected. Vendor endpoint
  contracts and live wallet acceptance remain independently validated.

  Remove an unnecessary dynamic core-module import from the initial SDK bundle
  without changing origin-allowlist enforcement.

## 0.15.1

### Patch Changes

- Keep error classification and Loop resource normalization linear in untrusted input length. Preserve supported error wording, timeout extraction and route matching.

## 0.15.0

### Minor Changes

- Add optional ledger-reported `TxReceipt.completionOffset`, allowing complete
  transaction events without synthesizing an offset or relabeling command ids.

- Add the server-safe `@partylayer/core/amounts` helper for exact decimal token
  sums, and centralize the shared Holding/Lock/reference types without changing
  their existing React API shapes. Ordinary wallet client bundles do not import
  authentication or amount helpers unless needed.

- Add server-safe Canton application authentication challenge/message helpers and
  verification orchestration with exact origin/identity/time binding and atomic
  nonce consumption. Require application-owned signature AND party-key authorization;
  do not infer an algorithm or trust a client-submitted public key.

- 817d357: Stop deriving what we require of other people's wallets from what this SDK speaks.

  `CIP0103_MANDATORY_METHODS` was `Object.values(CIP0103_METHODS)`. That coupled two
  things which are not the same: the CIP-0103 surface this SDK speaks, and the
  surface we hold other people's wallets to.

  The distinction started mattering the moment the SDK learned a method the
  standard does not define. `prepareExecuteAndWait` is declared in the RpcTypes map
  published by `@canton-network/core-wallet-dapp-rpc-client` (read at 1.11.0) and is
  absent from the specification's synchronous method table. Two adapters here call
  it, because one call returning the executed transaction is easier to build a UI
  around than a void call plus an event subscription.

  So `CIP0103_METHODS` now declares it, with a comment naming its upstream source
  and its absence from the spec so nobody removes it to "match the standard".

  `CIP0103_MANDATORY_METHODS` is now an explicit list of the specification's ten,
  written out rather than derived. It is the yardstick: the conformance suite we
  publish iterates it, and a wallet vendor reads the resulting report as a list of
  their obligations. Deriving it would have put our extension into that report as
  their requirement, which is us telling another team the standard demands
  something it does not. That is the same class of error as the wallet-support
  claim retracted in CONTRIBUTING.md, and it travels further because it arrives as
  a test result rather than as prose.

  `cip0103-mandatory-methods.test.ts` fails if the two are recoupled. Its fixture
  of the spec's ten is written out independently of both constants, so it can
  actually disagree with them; a fixture derived from what it checks would pass
  whatever the code did.

  **Observable to importers.** `CIP0103_MANDATORY_METHODS` goes from eleven entries
  to ten, and `CIP0103_METHODS` gains one. Nothing in this repository depended on
  the two being equal, but anyone importing either sees the shape change.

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

- 8e08da9: Stop reporting registry verification that did not happen.

  Four defects in the signature path, all currently inert because nothing
  configures `registryPublicKeys`, and all of which would have shipped broken on
  the day signing is enabled.

  **A 304 bypassed verification entirely.** On `304 Not Modified` the client
  returned the cached registry without checking anything, and when the signature
  fetch failed it fabricated `{ algorithm: 'ed25519', signature: '',
keyFingerprint: '' }` and returned it as though all was well. Once keys are
  configured most requests are 304s, so the unverified path would have been the
  common one rather than an edge case.

  A 304 now means only what it says: the served bytes are the ones our ETag names.
  That is enough to reuse a cache entry we already verified, and not enough to
  call an unverified entry verified. The client only offers `If-None-Match` when
  the entry it would revalidate is one it could legitimately reuse, so an
  unverified entry causes a full body to be fetched and checked.

  **`verified: true` was hardcoded.** Both the cache write and the status update
  set it unconditionally, so `RegistryStatus.verified` reported true even in dev
  mode where no key is configured and the signature is never requested. It is a
  public field the docs tell people to read. It now reflects what actually
  happened, including `false` in dev mode.

  **A missing signature was indistinguishable from an outage.** Both produced the
  fabricated empty signature above. They are now separate outcomes: a `404` or
  `410` raises the new `RegistrySignatureMissingError` (a deployment state:
  signing not published for this channel), while an unreachable or failing
  endpoint raises `RegistryFetchFailedError` (an outage). Either way, a client
  holding a previously verified entry keeps serving it rather than going dark, so
  the first CDN blip after enabling signing cannot take wallet discovery down.

  **A failed verification was silently swallowed.** The refresh error handler fell
  back to the last known good entry for every error, including
  `RegistryVerificationFailedError`. That is the one case signature checking
  exists to catch, and swallowing it left the app working and the operator
  uninformed, which is the same as not checking. It now propagates.

  The manifest and its signature are also fetched as a unit and verified against
  the bytes that call received, rather than fetched independently. The two were
  served with different `max-age` values, so a client could pair a fresh manifest
  with a stale signature and fail verification on a pair that is valid at the
  origin. The CDN header is corrected too, but fetching them together is what
  stops the class of bug returning if a header drifts again.

  `SignatureOutcome` is exported: a discriminated union whose verified variants
  are not constructible without having run the check, so no path can express
  success it did not earn.

### Patch Changes

- 2e07185: Give the registry a field for how a wallet connects, and four capabilities it could not express.

  One overloaded signal was answering three independent questions: how a wallet is
  DISCOVERED, how its SDK is LOADED, and how it CONNECTS. `installation.scriptTag`
  says how the SDK is loaded, and it was read as "scan" — which is right for Loop
  and wrong for Cantor8, script-loaded but opening a popup.

  `connect: ('injected' | 'popup' | 'relay')[]` is now its own field. The shapes
  came from surveying all ten wallets rather than from the one that prompted it,
  and that ordering paid: Loop and WalletConnect are BOTH `relay` — a QR scanned by
  a phone app and a mobile pairing — so a popup-versus-scan flag would have been
  wrong for two wallets on day one. Their shared subtitle reads "Connect from
  another device", because the axis is where the connection happens, not what the
  UI looks like.

  ORDER IS PREFERENCE ORDER, and it has a reader: `connect[0]` is what the picker
  tries first, and `preferInstalled: false` — the modal's "Try mobile" affordance —
  advances to the next entry. Console is `['injected', 'relay']`. That preference
  already exists; it is hardcoded in Console's adapter today, and this is where it
  belongs instead.

  `transfer`, `ledgerApi`, `popup` and `restore` are now expressible.
  `walletInfo.capabilities` could never contain them, so
  `listWallets({ requiredCapabilities: ['transfer'] })` matched zero wallets while
  every adapter implemented `requestTransfer` — two capability gates reading
  contradictory sources.

  Also fixed: `installHints.deepLinkScheme` was populated from
  `installation.scriptTag`, putting an npm package name in a field meaning
  `loop://`, while `installation.deeplink` was never mapped at all. Both halves
  corrected. Nothing read the field, so it was inert — wrong value, right value
  dropped, and it would have shipped broken the day something read it.

  No registry entries change here. The data follows once this is published, so no
  client sees entries declaring a schema it does not understand.

- 882752f: Mark `MockTransport` `@deprecated`, and say why it is being kept.

  Adapters used to accept a `useMockTransport` flag that swapped this class in
  beneath them. That flag was removed in `703a645` (the Cantor8 rebuild on its real
  SDK); the class outlived its only caller and now has no consumers in this
  repository outside its own test. `docs/transports.md` went on instructing
  consumers to pass the removed option, which is corrected in the same change.

  The deprecation is a signpost, not a scheduled removal. `MockTransport`
  implements `openConnectRequest`, `openSignRequest` and `pollJobStatus` — the
  popup and deep-link surface, which is exactly the transport family no end-to-end
  test currently reaches, since the demo's `window.canton` provider fixture cannot
  get there by construction. If that gap is closed, this is the building block.

  The JSDoc states all three facts — entry point removed, no consumers today,
  retained deliberately — because a deprecation that does not say why something is
  still there becomes the next thing someone deletes without checking. No runtime
  behaviour changes and the type signature is unchanged.

## 0.14.0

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

## 0.13.0

### Minor Changes

- 4309023: Add the SynchronizerError class and the SYNCHRONIZER_ERROR error code to the error taxonomy.

## 0.12.1

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.

## 0.12.0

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

- 482ec3e: Add the React Native compatibility layer (phase A), a headless package built on the
  framework-agnostic core.

  Core: the deep link transport's two platform primitives, opening a URL and subscribing
  to inbound callbacks, are now supplied through a DeepLinkPlatform rather than assumed.
  The browser platform is the default, so existing consumers behave exactly as before,
  and DeepLinkTransport accepts an optional platform in its constructor. New exports:
  DeepLinkPlatform, DeepLinkCallback, createBrowserDeepLinkPlatform. Nothing is removed
  or renamed.

  New package @partylayer/react-native: a React Native DeepLinkPlatform built on the
  Linking API, an AsyncStorage backed SessionStorage, and a headless client factory that
  wires the sdk with device session persistence. No UI components in this phase; those and
  an Expo demo follow later. Tested with the React Native modules mocked, since CI has no
  React Native runtime.

### Patch Changes

- d132cf3: Structured logging with levels and correlation ids, silent by default.

  The SDK now follows the library convention that a kit stays silent unless the
  application opts in. The default logger is a no-op, so with no logger configured the
  client prints nothing. To restore console output, pass `logger: console`; verbosity is
  then set with the new `logLevel` config (`debug`, `info`, `warn`, `error`, or
  `silent`, defaulting to `info`). Filtering happens centrally in the client, so
  adapters never filter themselves.

  Every log line now carries a machine readable payload `{ event, correlationId?, ...safe
fields }`, and every emitted event produces one structured log line at a mapped level.
  A correlation id is generated at the start of connect, session restore, signTransaction,
  and submitTransaction, and threaded through that operation's logs and events so a
  multi step flow can be traced end to end. Log payloads follow the same privacy rules as
  telemetry: no raw party ids, session ids, transaction hashes, or origins.

  The LoggerAdapter interface is unchanged, so a dApp passing plain `console` keeps
  working. Behavior change to note: an app that relied on the previous automatic console
  output must now pass `logger: console` to see logs.

  Also fixes three user visible strings that contained an em dash (a log message, an
  error message, and a scaffold template subtitle).

## 0.11.0

### Minor Changes

- Add optional payout preapproval fields (`hasPreapproval` and `utilityPreapprovalAdmins`) to the session and account types, a fund safety signal from the wallet so consumers can tell whether a payout to a party lands directly. Additive and backward compatible.

## 0.10.0

### Minor Changes

- 4850140: Add cost types (CostEstimation, PaidTrafficCost, TrafficCost) for CIP-0104 cost visibility.

  These types live in core's source (cost.ts, re-exported from index) and are used by
  @partylayer/react and @partylayer/vue, but they were never published, so the published
  core lacked them. Consumers that type-check strictly (skipLibCheck off) hit TS2305 when
  importing react or vue. This minor bump publishes the cost types. The change is purely
  additive: new exports only, nothing removed or changed.

## 0.9.1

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

## 0.9.0

### Minor Changes

- 5546a90: Add `AdapterNotRegisteredError`: an actionable, catchable error when connecting to a popup/remote (`transport: 'discovery-adapter'`) wallet whose app-supplied provider adapter was never registered.

  Previously `connect({ walletId: 'walley' })` for a known-but-unwired discovery wallet threw a bare `WalletNotFoundError` ("Wallet 'walley' not found"), conflating a config gap with a missing wallet. Now the SDK throws `AdapterNotRegisteredError` (code `ADAPTER_NOT_REGISTERED`) with a generic, registry-derived message that tells you how to wire it: `adapters: [{ providerId, create }]`. Distinct from `WalletNotFoundError` so higher-level UIs (e.g. PartyLayerKit) can catch it specifically. Scoped strictly to `discovery-adapter` entries; truly-unknown wallets still throw `WalletNotFoundError`. Maps to JSON-RPC `INVALID_PARAMS` on the provider surface.

## 0.8.0

### Minor Changes

- bef0ac6: `detectNetworkMismatch` no longer fails open on unrecognized networks. Previously it returned `null` (no mismatch) whenever either side was not a well-known Canton CAIP-2 id, so a wallet reporting an unknown network (e.g. `canton:unknown`, as popup/remote wallets like Walley do) could silently restore/transact against a DIFFERENT configured network.

  New rule: normalize both (short→CAIP-2 where possible) then compare: EQUAL ⇒ no mismatch (including two equal unrecognized values, protecting a legitimate same-network restore), UNEQUAL ⇒ mismatch (including a recognized network vs an unrecognized-but-different one). Unparseable inputs fall back to a raw equality comparison, so an exotic-but-different network can never slip through. This is the generic safety half of the restore network-gate fix.

  Also adds `isRecognizedNetwork(networkId)`: whether a value normalizes to a well-known Canton network (mainnet/testnet/devnet/local); `canton:unknown`, other namespaces, and unparseable values return false. Used by the SDK bridge to decide whether to trust a wallet-reported network.

## 0.7.0

### Minor Changes

- 3285ed8: Add `OfficialAdapterFactory` (+ `isOfficialAdapterFactory` guard) and the `NetworkHosts` type for generic, network-driven host resolution of discovery-adapter wallets.

  An official ProviderAdapter (e.g. Walley) seals its `host` at construction (`private host`, no setter), so a pre-built instance cannot be re-pointed at another network's host. `OfficialAdapterFactory` is the `create(host)` form the generic bridge uses to construct the official adapter with a host resolved from registry data at connect time, so an app writes `<PartyLayerKit network="mainnet">` and never hardcodes a URL. `NetworkHosts` (`Partial<Record<NetworkId, string>>`) is the network→host mapping that lives as DATA in a wallet's registry entry. Both additive; the pre-constructed `OfficialProviderAdapter` instance form is unchanged.

## 0.6.0

### Minor Changes

- 6efe375: Add the `OfficialProviderAdapter` duck-type + `isOfficialProviderAdapter` guard and the `AdapterTransport` registry vocabulary.

  These let the generic SDK layer host an app-supplied official `@canton-network/core-wallet-discovery` `ProviderAdapter` (e.g. a popup/remote wallet like Walley) by structural shape. We never import `@canton-network/*` and there is no wallet-specific adapter package. `AdapterTransport` (`'injected' | 'announce' | 'discovery-adapter'`) is the additive registry marker for how a wallet's provider is obtained.

- adaff8e: Add the `OfficialProvider` interface and loosen `OfficialProviderAdapter.provider()`/`restore()` to return it (was `CIP0103Provider`). The official `@canton-network` `Provider<RpcTypes>` types `request` as generic over its own method literals, which is not structurally assignable to the string-method `CIP0103Provider.request`, so the stricter type prevented passing a real official adapter (e.g. `new WalleyAdapter()`) without a cast. `OfficialProvider` is loose enough that a real official adapter satisfies it; the bridge treats it as a `CIP0103Provider` at the call site (it only ever calls `request({ method, params })`).

## 0.5.0

### Minor Changes

- 9642aee: feat(core): add CAIP-2 network utilities (CANTON_NETWORKS, toCAIP2Network, fromCAIP2Network, isValidCAIP2)

  These moved from @partylayer/core's consumer (@partylayer/provider) into core so
  the lower adapter layer can derive a WalletConnect CAIP-2 chain from a
  PartyLayer NetworkId without an illegal upward import. Additive. Provider
  re-exports them unchanged.

- 2c4c10c: feat(core): NetworkMismatchError + detectNetworkMismatch + Session.networkMismatch
  - `NetworkMismatchError` (code `NETWORK_MISMATCH`, public `expected`/`actual`).
  - `detectNetworkMismatch(expected, actual)`: conservative: returns the
    normalized `{expected, actual}` only for a confident, recognized,
    DIFFERENT-network mismatch; `null` otherwise (never a false positive).
  - Optional `Session.networkMismatch?: { expected; actual }` (additive).

## 0.4.0

### Minor Changes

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

## 0.3.1

### Patch Changes

- Generalize `readField` in detection logic to read any top-level object on the status response, not just `kernel.*`. This is backward-compatible: existing `kernel.*` matchers continue to behave identically; this only enables matchers to also target `provider.*` and other future field paths in wallet status responses. Backward compatibility is enforced by a new parity test suite covering every status shape existing adapters can encounter.

## 0.3.0

### Minor Changes

- Promote CIP-0103 wallet-detection utilities to the public API surface.

  The following symbols were already imported by `@partylayer/registry-client`
  and `@partylayer/adapter-send` internally, but were not declared as exports
  in any published version of `@partylayer/core`:
  - `matchesProviderDetection`, `isCip0103Native`
  - `findMatchingWallet`, `findMatchingWalletInfo`, `deriveGenericWalletName`
  - type-only: `ProviderDetection`, `ProviderMatcher`, `Cip0103Support`,
    `Cip0103StatusForDetection`

  This release makes them part of the stable public API. No exports removed;
  fully backward-compatible with 0.2.x.

## 0.2.6

### Patch Changes

- fix: resolve workspace:\* protocol in published packages and add ledgerApi support

## 0.2.4

### Patch Changes

- Update repository URLs and metadata for public release. Add README documentation for all packages.

## 0.2.2

### Patch Changes

- Update GitHub repository URLs to cayvox/CantonConnect

## 0.2.1

### Patch Changes

- Add comprehensive README documentation for npm package pages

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
