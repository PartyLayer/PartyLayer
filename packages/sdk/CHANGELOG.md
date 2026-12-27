# @partylayer/sdk

## 0.27.0

### Minor Changes

- 7277ab7: WalletConnect support is now a separate install, so apps that do not offer it no longer download WalletConnect's packages or meet their license.

  If you use WalletConnect, install `@partylayer/adapter-walletconnect` and change `walletConnect={{ projectId }}` to `walletConnect={walletConnect({ projectId })}`, with `walletConnect` imported from that package. Apps that do not use WalletConnect change nothing. See https://partylayer.xyz/docs/migration#react-4-0.

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/provider@0.8.2
  - @partylayer/core@0.21.0
  - @partylayer/adapter-bron@0.7.5
  - @partylayer/adapter-cantor8@0.6.5
  - @partylayer/adapter-console@0.5.8
  - @partylayer/adapter-loop@0.7.4
  - @partylayer/adapter-nightly@0.3.8
  - @partylayer/adapter-send@1.2.16
  - @partylayer/registry-client@0.8.4

## 0.26.0

### Minor Changes

- c61df72: A wallet ledger proxy that refuses reads for too many requests is now reported as `RATE_LIMITED` (`RateLimitedError`), on every wallet.

  Wallet reads (`client.ledgerApi`, `useLedgerApi`, `createWalletLedgerReader`, the holdings hooks) go through the connected wallet's own ledger proxy, which may rate limit them. Until now such a refusal reached the app as `TRANSPORT_ERROR`, and on the `asProvider()` bridge path as `INSUFFICIENT_TRAFFIC`, which told users to top up traffic they did not need.
  - New error code `RATE_LIMITED` and class `RateLimitedError` (`retryable: true`), exported from `@partylayer/core` and `@partylayer/sdk`. `details.rpcCode` and `details.httpStatus` keep what the wallet reported. Nothing was read or written and the session stays connected. PartyLayer never retries it.
  - Recognised signals, read from the shipped wallet SDKs: CIP-0103 `-32005`, which 5N Loop's SDK and the reference CIP-0103 transport send for an HTTP 429 and which the Console, Send, Supanova and Vala SDKs define or pass through from the wallet; and an HTTP 429 named in the SDK's error message (Walley, Cauri, Supanova). An HTTP 413 sent as `-32005` is not a rate limit. A wrapped error is read through its `cause`.
  - `toPartyLayerError` (`@partylayer/provider`) maps a bare `-32005` answering a method that dispatches no command to `RATE_LIMITED` (an HTTP 413 to `INVALID_REQUEST`). Answering `prepareExecute`, `prepareExecuteAndWait` or an unnamed method it stays `INSUFFICIENT_TRAFFIC`, and on submissions nothing changes in the SDK either.
  - Remote wallets (`createRemoteWalletAdapter`): an HTTP 429 is CIP-0103 `-32005`, as the reference transport sends it, and a rate limited restore keeps the saved session instead of dropping it.
  - Concurrent identical wallet ledger reads for the same session (any GET, and the active-contracts, completions and update-by-id POST reads) are sent to the wallet once and every caller gets the answer. Only the in-flight request is shared: nothing is cached, and writes, other sessions and other networks are never shared.
  - `@partylayer/react-native` bundles the SDK client, so its headless client gets the same `RATE_LIMITED` reporting and read sharing.

### Patch Changes

- df43322: Fixes for wallet reads and telemetry under rate limits and outages:
  - Remote wallets (`createRemoteWalletAdapter`): a saved session is no longer dropped at reload when the wallet still accepts it but reports its network as down (`isNetworkConnected: false`, for example while its ledger is rate limited). The restore is retried later, as after an offline reload, and no `session:expired` is emitted.
  - `createWalletLedgerReader`: when `confirmTransaction` or `resolveCommand` cannot read the ledger end during the completions search (rate limited, or no answer), the result is `unknown` with a reason that says so, instead of `failed` or "No completion for this command yet". A wallet that does not serve the ledger end at all behaves as before.
  - `MetricsTelemetryAdapter` (`telemetry: { enabled: true, endpoint }`): it posts only when there are new events, instead of sending the same totals on every interval; a refused post (such as an HTTP 429) keeps the events for the next one; and an adapter destroyed right after it was created no longer leaves a timer posting in the background.

- Updated dependencies [c61df72]
- Updated dependencies [c61df72]
  - @partylayer/adapter-bron@0.7.4
  - @partylayer/core@0.20.0
  - @partylayer/provider@0.8.1
  - @partylayer/adapter-cantor8@0.6.4
  - @partylayer/adapter-console@0.5.7
  - @partylayer/adapter-loop@0.7.3
  - @partylayer/adapter-nightly@0.3.7
  - @partylayer/adapter-send@1.2.15
  - @partylayer/adapter-walletconnect@0.5.6
  - @partylayer/registry-client@0.8.3

## 0.25.0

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

- 8918206: `@partylayer/sdk` no longer depends on `@canton-network/dapp-sdk` 0.24.0. Nothing in the SDK imports it; it was pinned only to satisfy a peer that the bundled Walley SDK declares and does not import. npm and pnpm still install that peer for Walley, so nothing changes at runtime.
- Updated dependencies [a2530d6]
- Updated dependencies [973b6db]
  - @partylayer/provider@0.8.0
  - @partylayer/core@0.19.0
  - @partylayer/adapter-send@1.2.14
  - @partylayer/adapter-bron@0.7.3
  - @partylayer/adapter-cantor8@0.6.3
  - @partylayer/adapter-console@0.5.6
  - @partylayer/adapter-loop@0.7.2
  - @partylayer/adapter-nightly@0.3.6
  - @partylayer/adapter-walletconnect@0.5.5
  - @partylayer/registry-client@0.8.2

## 0.24.1

### Patch Changes

- fa1a742: A wallet switch in one tab is now followed by the other tabs. Before, with a CIP-0103 wallet (announced extension or discovery wallet), the other tab dropped to disconnected and asked its old wallet to disconnect. It now ends its old session locally, with no wallet disconnect, and restores the new wallet's session without a prompt. A logout in another tab also no longer sends a disconnect from this tab.
- d97c827: The wallet picker's "Detected" chip and "Last used" row now work as documented. `listWallets()` marks wallets that announced themselves in this browser (`metadata.announced: 'true'`), and an announced CIP-0103 extension outside the catalog is listed as a CIP-0103 native extension instead of a generic "Canton wallet". "Last used" now records every successful connection, including one made through `useConnect()` or the client, not only through the modal.
- Updated dependencies [0098f63]
  - @partylayer/provider@0.7.2

## 0.24.0

### Minor Changes

- 3a3aca0: The generic discovery bridge now reports what it can actually do:
  - An official adapter (or hosted-wallet profile) that implements the new optional `requestTransfer(intent, { partyId, network })` hook is offered as `client.requestTransfer` with the `transfer` capability; without the hook neither is offered. The hook receives only the allowlisted intent fields and the session's party and network. A result is committed only with a real Canton update id; a refusal (4001) is `rejected`, a definite ledger rejection (-32003) is `failed`, and any other failure after the wallet had the request is SUBMISSION_OUTCOME_UNKNOWN. While a transfer runs, the client holds a `failed` or `rejected` the wallet pushes for a command id it never dispatched or learned from an earlier transfer's answer (the transfer's own id is unknown until it answers), so the transfer has one terminal `tx:status`: its own answer, carrying the pushed command id when exactly one was pushed, or the pushed status when the answer has no verdict. Statuses for command ids the client dispatched pass through at once.
  - A factory-form wallet reports network support from its registry `networkHosts`, in any accepted network form, so it is offered on one of the entry's `additionalNetworks` only where it has a host.
  - `restore` is reported for the factory form and for an official adapter with its own `restore`; `events` only when the registry entry declares `capabilities.events: true`.
  - When the wallet's primary account reports `hasPreapproval` or `utilityPreapprovalAdmins`, the session carries them, on the discovery and announce bridges alike.
  - `GenericDiscoveryAdapter.supportsNetwork` and `GenericDiscoveryAdapter.requestTransfer` are now getters. `supportsNetwork` returns a function for the factory form and `undefined` otherwise; `requestTransfer` returns a function only when the official adapter implements the hook, so test it for a value rather than with `'requestTransfer' in adapter`. A subclass that declared `supportsNetwork(network)` as a method must declare it as a getter.

- 42feecd: The default client now connects Loop and Nightly through the generic CIP-0103 paths and no longer registers `LoopAdapter` or `NightlyAdapter`.
  - **Loop** connects through Loop's own CIP-0103 provider (`@fivenorth/loop-sdk` 0.18.0, loaded on demand) on the generic discovery path, on Devnet, Testnet and Mainnet. Until the registry entry names `adapter.networkHosts`, the SDK uses Loop's own wallet host for each network; a registry host map replaces them.
  - **Nightly** connects through official CIP-0103 announce discovery, on Canton Mainnet only: Nightly 1.51.54 reports no other network. It is listed as `nightly` once the registry's `nightly` entry moves to `transport: 'announce'`; until then an installed Nightly appears only as an unnamed announced-extension row.
  - **One-time reconnect.** A session saved by the bundled `LoopAdapter` or `NightlyAdapter` is signed out once on the first load after upgrading (`session:expired`). For Loop the reconnect is silent: Loop keeps its own stored authorization, so connecting again shows no QR, and the new session restores on later reloads. Nightly starts disconnected after every reload, so its reconnect needs the user's approval in Nightly, as before. A saved session for a wallet whose registry entry no longer lists the client's network (a Devnet or Testnet Nightly session) also ends once, instead of being kept for a retry.
  - **Capability changes.** Loop loses the `popup` capability (the picker still shows it as a QR or popup wallet); a `signed` transaction status is reported as `submitted` with the signature in `raw`; preapproval fields are absent because Loop's CIP-0103 account does not report them; Loop is not available while the registry is unreachable. `LoopAdapter.on('txStatus' | 'sessionExpired')` is replaced by the client's `tx:status` and `session:expired`. Nightly has no `transfer` capability: its CIP-0103 surface has no transfer method, so `requestTransfer` throws `CapabilityNotSupportedError`; build the transfer as Ledger commands and use `submitTransaction`. The bundled `NightlyAdapter`'s transfer already failed against Nightly 1.51.54.
  - **Fallback.** `LoopAdapter` and `NightlyAdapter` stay exported from `@partylayer/sdk`, marked deprecated. To keep the old Loop path during the deprecation window, pass `new LoopAdapter()` in `adapters` or `additionalAdapters`: it shadows the default path, and the two never both initialize Loop on one page. `getBuiltinAdapters()` now returns `[LoopAdapter, Cantor8Adapter]`; Nightly reaches every client, including one with its own `adapters` list, through the announce path.
  - The generic discovery bridge accepts `defaultNetworkHosts` (and a default wallet loader can return them), used only while the registry entry names no `networkHosts`.

### Patch Changes

- 7c29035: A registry announce entry can now set `adapter.config.announceChannel: true` so the SDK talks to that wallet only over the target channel it announced, even when the wallet also owns `window.canton`. Over the channel, wallet errors keep their JSON-RPC codes: a failure after the wallet had a command is reported as SUBMISSION_OUTCOME_UNKNOWN instead of a plain transport error, and a submit the wallet never answers ends at the 10-minute approval limit instead of waiting forever. No published registry entry sets it yet, so current wallets connect exactly as before.
- 765997d: `asProvider()` refuses `executeTransaction`, `signTransaction` and `prepareTransaction` (4200) on a native CIP-0103 wallet instead of passing them straight through. They are not CIP-0103 methods, and sent directly they skipped the in-flight guard, `tx:status` and the unknown-outcome rules. Use `prepareExecute` or `prepareExecuteAndWait`.
- 24f4e2d: A wallet's Ledger API error now keeps its JSON-RPC code on the provider bridge (`client.asProvider()`) for app-supplied and bespoke adapters. Before, a 4100 scope refusal came out as 4900 "disconnected", and 4900, 4200 and -32602 came out as -32603 "internal error". The PartyLayer error code is unchanged; the wallet's code is kept as `details.walletRpcCode`.
- 3fb3bee: Clicking the wallet whose saved session is still being restored now connects it. The abandoned silent probe used to tear down the wallet's connection right after the click had reused it, so a remote or hosted wallet's login window closed at once and the connect failed as a cancellation.
- c834058: Each client now remembers the command ids it handed to a wallet (up to 256, forgetting ids the wallet proved did not commit first), through `client.submitTransaction` and `asProvider()` alike. A second client, or a client created again, starts with an empty record. A second submit of a command id whose earlier call has not answered yet is refused before anything is sent, with SUBMISSION_OUTCOME_UNKNOWN (`-32002` through `asProvider()`). A definite refusal of a command id this client already submitted, where the earlier submission may have committed (for example `-32602` "Command ID was already used", a duplicate the ledger rejects as `-32003`, the user declining a second approval, or an explicit failed result through `asProvider()`), is now reported as SUBMISSION_OUTCOME_UNKNOWN with no terminal `tx:status`, instead of a failure that invites a resubmit under a new command id. A `failed` or `rejected` the wallet pushes for such a command id is not reported as its terminal status either. A pushed failure the client reports for a command id submitted once proves that submission did not commit, so a retry of the same id keeps its definite answers, unless the wallet also pushed a commit for it: a pushed commit makes the id one that may have committed, for good.
- 9ec83a5: `connect()` without a `walletId` no longer picks the first catalog wallet whether or not it is installed. It connects the first wallet present on the page (an installed extension, or a wallet that announced itself), and never a popup or QR wallet the user did not choose. When none is present it rejects with `WalletNotInstalledError` (`WALLET_NOT_INSTALLED`, `details.reason: 'no_installed_wallet'`) whose message says to pass a `walletId` from `listWallets()` or to show a wallet picker. `WalletNotInstalledError` takes an optional third argument with a custom `message` and extra `details`.

  Every error class listed in the error reference is now exported from `@partylayer/sdk`: `NetworkMismatchError`, `InsufficientTrafficError`, `SynchronizerError`, `WalletRefusedError`, `TransactionRejectedError` and `InvalidRequestError` no longer require installing `@partylayer/core`.

- 74fc545: A failed load of the official discovery client (for example a chunk that could not be fetched while the page was offline) no longer breaks every generic CIP-0103 wallet until the page is reloaded. The next connect or Retry loads it again.
- 342fc14: A typed transfer that a CIP-0103 discovery wallet rejects (-32003) or whose outcome is unknown now keeps the command id the wallet named in its error (`data.commandId`), so the failure or unknown outcome stays tied to that command and can be checked on the ledger.
- 4bdcda1: A wallet `txChanged` that names no command id is no longer reported as a `tx:status`: it cannot be tied to any submission, and a pushed `failed` without a command id showed a failure next to the payment that committed. The announced-extension bridge, the WalletConnect and Send adapters drop it, as the discovery bridge already did, and the client never reports a failure that names no command. Send no longer turns a status it does not know into `failed`.
- e9aa893: The discovery and announce bridges now hold a `failed` or `rejected` that the wallet pushes for a command id while a submit call for that command id is still running, through the bridge or through `asProvider()`. If the call ends with a terminal status of its own (the user's refusal, a definite failure or a committed receipt), that answer is reported once on `tx:status`. A wallet that pushes `failed` and then reports the user's refusal is therefore reported as `rejected`. The pushed status is delivered when the call ends without one, such as an acknowledgement without an update id, an unknown outcome, or an error such as 4100, 4900 or `-32602`. Only the command id of a running call is held, at most one status of each kind per id; statuses for other commands, and everything pushed while a submit without a command id runs, pass through at once. A held status whose call ended the session (4900) is still reported for that session, unless another session is already active. The client never reports a `failed` or `rejected` the wallet pushes for a command id it submitted again after an earlier submission may have committed, at any time: it may belong to the earlier attempt, so the calls' own results stand.
- 9d75806: The announce bridge, and the discovery bridge for a factory-form wallet (registry `networkHosts`), now send a query string written in a `ledgerApi` `resource` (for example `/v2/commands/completions?limit=1`) as the request's `query`, with keys passed in `query` winning. Wallets whose proxy rejects a query inside the resource now accept these reads. A wallet that ignores `query` (an adapter built on an older dapp SDK) receives no parameters for such a read, so a wallet instance passed to the discovery bridge still receives `resource` unchanged.
- 03fdd4d: Internal preparation for moving Console Wallet's mobile app (QR code or deep link) onto the generic CIP-0103 discovery path: the SDK now ships a Console mobile profile over the relay mode of Console's own SDK, loaded on demand from a private entry, with `@console-wallet/dapp-sdk` 3.0.0 pinned. No behaviour change: no registry channel lists the `console-mobile` wallet yet, so the default client neither lists nor loads the profile, and Console's SDK is only downloaded once that wallet is connected or restored.

  Known limitation of Console's SDK 3.0.0, to be verified live before the wallet is offered: it ends every mobile relay session about 300 seconds after pairing, in use or not. The profile reports this as the session ending, and a transaction in flight at that moment as an unknown outcome (confirm it on the ledger, do not resubmit), never as a failure. While the profile may have a relay session stored in the browser, it keeps a marker in localStorage (`partylayer:console-mobile:relay-session`) so the deprecated `ConsoleAdapter`, whose older Console SDK shares that storage, refuses to load instead of picking the session up.

- eb45852: Internal preparation for moving Loop onto the generic CIP-0103 discovery path: the SDK now ships a Loop profile over Loop's own CIP-0103 provider, loaded on demand from a private entry, with `@fivenorth/loop-sdk` pinned to the version the bundled Loop adapter uses. No behaviour change: the default client still connects Loop through the bundled `LoopAdapter`, and the published registry still routes Loop to it, so the new profile is not used yet.
- 083271a: A hosted wallet's transaction window that posted its approval message and then answered 4001 (or whose vendor then answered 4001) is now `SUBMISSION_OUTCOME_UNKNOWN` with `details.reason: 'window_approved'`, instead of a definite `USER_REJECTED`. The user had approved the transaction, so it may commit; reporting a refusal invited a second payment. A -32003 from the window stays a definite failure, and a 4001 before any approval stays a refusal.
- 4aa71d7: Hosted wallet windows (Walley, Cauri, Supanova and other guarded discovery wallets):
  - A transaction window is closed when its request ends with an error, so the user cannot approve a transaction after the app reported its outcome.
  - A refusal (4001) or a ledger rejection (-32003) that the window itself answered stays definite, even when the vendor replaces it with a generic -32603. A Walley "Reject" is now `USER_REJECTED` instead of an unknown outcome.
  - A Supanova transaction whose window was closed and whose outcome never arrives ends as `SUBMISSION_OUTCOME_UNKNOWN` after 60 seconds instead of waiting forever.

- 474388d: - A submission without a command id (through `client.submitTransaction` or `asProvider()`), or a typed transfer, that is identical to one still waiting for the wallet is refused before it is sent, as `SUBMISSION_OUTCOME_UNKNOWN` with `reason: 'identical_request_in_flight'`. A double click no longer pays twice on a wallet that signs without a prompt.
  - `tx:status` only moves forward for a command: a `pending` or `submitted` the wallet repeats after a later status is no longer reported.
- 7388d5a: A wallet error whose JSON-RPC error object sits at `err.error` (`{ code, message, data }`, with no `code` of its own) now keeps its code. A -32003 is reported as a definite failure, 4100 and -32602 keep their meaning on `asProvider()` instead of becoming -32603, and an internal error after the request was sent is an unknown outcome. Core now exports the shared submit-error mapping (`mapSubmitError`, `unknownIfDispatched`, `isTransactionRejected`) and the reader `jsonRpcError`, so every CIP-0103 submit path applies the same rules.
- a970155: Wallet ledger reader hardening:
  - `confirmTransaction` and `resolveCommand` count only a Canton update id (`1220…`) as proof of a commit. A command id or UUID given as the update id is treated as absent: the reader searches the completions after `beginExclusive`, or answers `unknown`, and no longer throws.
  - The completions search keeps paging past a page a proxy capped below `limit`, until it reaches the ledger end, and says so when the wallet's completions carry no offsets.
  - A committed completion of the command id is reported `committed` even when an earlier submission with the requested `submissionId` was rejected.
  - `confirmTransaction` accepts `completions: { limit, streamIdleTimeoutMs, maxPages }`.
  - `parseLedgerApiResponse`, `client.ledgerApiJson` and the reader throw a Canton JSON API error body or a JSON-RPC error envelope with its code instead of returning it as data, and the completions search accepts a newline-delimited JSON body.
  - A holdings snapshot skips empty elements and fails with `reason: 'reassignment_in_flight'` when a holding is moving between synchronizers, instead of a generic error.

- db1de80: A `ledgerApi` call the wallet refuses with 4100 no longer logs the user out. On a Ledger API read, 4100 means the wallet's token cannot reach that resource (a scope refusal), not that the session is over. The error is unchanged and keeps `details.walletRpcCode: 4100`, and the session stays active, so a reconcile that reads an out-of-scope endpoint no longer drops the wallet's transaction updates for other commands. A 4100 on a sign, submit or transfer call still ends the session once with `session:expired`, and a `ledgerApi` error that reports the session over without a 4100 still ends it.
- f5600c8: Tabs of one origin now show the same session. When another tab connects a different session, switches wallet or logs out, the client follows it through its default browser storage: its own session ends locally (`session:disconnected` with `reason: 'other_tab'`, and no wallet disconnect, since the wallet connection may be the one the other tab now uses), then the other tab's session is restored without a wallet prompt, even after a logout in this tab. A tab never writes or clears the stored session while following, so a tab that is behind cannot delete a newer tab's session, and a session it cannot restore stays stored for the tab that owns it. The provider bridge forwards `other_tab`, and the session store ends the session without reconnecting, clearing or broadcasting. `PartyLayerKit`'s other tab no longer shows a stale account after a disconnect or a switch.
- adfcfa1: Switching wallets in a custom picker works in one click. When the app aborts a pending connect to a generic CIP-0103 wallet (through the `signal` it passed) and starts a connect to another wallet in the same click, the second wallet now opens at once, inside the click. Before, the first attempt still counted as in progress: the second connect was refused as busy, or its window opened late and was blocked as `POPUP_BLOCKED`. A connect refused because another one is still open (`details.busy`) no longer emits an `error` event, since the pending connect goes on.
- 1e8336b: A connected wallet's `statusChanged` no longer starts an identity refresh when it reports only the wallet's network link (`isNetworkConnected: false`, `networkReason`) or the session's own network. Such a blip used to block writes and ledger reads with "Native wallet identity is being refreshed" until a new probe finished. `isConnected: false` still ends the session, and a status that reports another party, session user (compared with the user `status()` or an earlier status event named) or network is still probed.
- 4184ebf: OneSwap (hosted profile): a transaction approval is no longer cut off after 60 seconds by default; the request now waits up to 10 minutes, as for browser extensions. When the outcome is unknown, the error no longer reports the app's command id as the command's (OneSwap chooses its own, so the ledger cannot be searched by it): it carries `reason: 'wallet_assigned_command_id'` and the app's id as `requestCommandId`.
- 7fb9482: A commit the wallet pushed (with a Canton update id) now wins over any later error also for a request without a command id and for `requestTransfer`, where the wallet chooses the id. A -32003 or a refusal after it is `SUBMISSION_OUTCOME_UNKNOWN` with `reason: 'wallet_reported_commit'` and the pushed `commandId` and `updateId`, instead of a definite failure next to the pushed `committed` status.
- 4d2a197: A registry announce entry can now set `adapter.config.pushedFailureNotFinal: true` for a wallet that pushes `txChanged` `failed` from a catch-all on any error, including after the user signed. Such a push is then never reported as the command's terminal `tx:status` and never marks the command as not committed: the call's own answer decides, and a gateway timeout or a closed signing window after signing stays SUBMISSION_OUTCOME_UNKNOWN, so the app does not invite a second payment. No published registry entry sets it yet.
- 8433fe8: When a wallet refuses a call because it no longer accepts the session and the client ends that session (`session:expired`), the client now also releases the wallet's side of it, best effort: the adapter's `disconnect` runs, so a WalletConnect pairing or a native extension connection does not linger until the next connect replaces it.
- ff7c827: A remote wallet's approval window (`createRemoteWalletAdapter`) now closes whenever the wait for a transaction's outcome ends, including when it ends as `SUBMISSION_OUTCOME_UNKNOWN` after a timeout or a lost event stream. Before, the window could stay open, and approving it after the app had shown "unknown" would execute the command behind the app's back.
- 237a401: Adapters from `createRemoteWalletAdapter` now expose a read-only `configKey` naming the URL and networks they reach. `PartyLayerKit` includes it when it decides whether `adapters` or `additionalAdapters` changed, so editing a saved remote wallet URL under the same `id` builds a client that talks to the new URL. Before, the kit kept the client for the old URL.
- 861678b: `client.requestTransfer` now applies the receipt contract to the wallet's answer. Only a Canton update id (`1220…`) counts as a committed transfer: a transfer reported executed without one, and a wallet error with no verdict of its own after the request was sent, reject with SUBMISSION_OUTCOME_UNKNOWN instead of TRANSPORT_ERROR, so the app checks the ledger rather than offering a resend. A definite failure now emits exactly one terminal `tx:status` (`failed`, or `rejected` for a user refusal).
- fe871ad: `createWalletLedgerReader(...).resolveCommand` no longer reports `failed` from a rejected completion matched by command id alone. Such a rejection may belong to an earlier attempt of the same command id while a later attempt can still commit, so it is now `unknown`, carrying the ledger's reason. `failed` is returned only when a `submissionId` was given and matched, the same rule `confirmTransaction` follows.
- 8d876ee: A saved session for a wallet that answers but has no account, and says it is not connected (an extension that starts disconnected after a page reload), now ends once with `session:expired` and is removed from storage. Before, it was kept as if the wallet could not be reached and probed again on every wallet list, `online` and `visibilitychange`. A wallet that cannot answer at all still keeps the saved session for a later retry.
- 64f1519: A saved session is no longer deleted on reload just because its wallet could not be reached yet. Examples: the page woke up offline, the gateway was slow, an extension announced late, or the app registered the wallet's adapter (such as a saved remote wallet URL) after an `await`. The session stays saved and is restored silently once the wallet can be reached: when its adapter is registered, the extension announces, the wallet list is read again, or the page comes back online or becomes visible. Only the wallet's own answer that the session is over (not connected, another party or network, an unauthorized refusal) still ends it with `session:expired`.
- c9a1007: A saved session kept for a retry (its wallet could not be reached at load) is no longer probed again on every wallet-list read: re-reading the list retries it at most once every 5 seconds. A connect click no longer waits for such a silent probe that is still running (up to 10 seconds, long enough for a popup wallet to lose the click and be blocked): the probe is abandoned, the saved session stays saved, and the click reaches its wallet at once.
- b2a04b8: A wallet list read while no saved session is waiting for a retry no longer uses up the 5-second retry window. Before, the app's list on mount could stop a saved session from being restored when its wallet recovered and the user opened the picker within 5 seconds.
- 5ce72cc: The default client now loads the Cantor8 adapter on demand instead of bundling it. It is imported the first time the client lists wallets or restores a session and the registry offers Cantor8 on the client's network, so apps that never show Cantor8 no longer download it (about 2.4 kB gzip off the `createPartyLayer` bundle). Listing, connecting, restoring and session expiry work as before. One visible difference: `client.getAdapter('cantor8')` returns `undefined` until that first listing or restore. `getBuiltinAdapters()` still returns Loop, Cantor8 and Nightly.
- 5ce72cc: `ConsoleAdapter`, re-exported from `@partylayer/sdk`, is now marked deprecated and will be removed in a later minor release. The default client connects Console Wallet through the generic CIP-0103 announce path and never creates a `ConsoleAdapter`. If you rely on its mobile QR mode or its typed `requestTransfer`, import it from `@partylayer/adapter-console` and pass it in `adapters`.
- aa579b0: `client.disconnect()` now ends a submission or signing request that is still waiting on an announced browser extension, instead of leaving the call pending forever. The submission rejects with SUBMISSION_OUTCOME_UNKNOWN, never as failed, because the extension already had it and may still execute it.
- ea0e116: `client.disconnect()` resolves once the session has ended, even when the wallet's own revoke call fails (an expired token, an unreachable gateway, an error from the wallet window, or a call that never answers). Before, the session was already gone but the call threw, and React `useDisconnect` kept the error. The failure is now reported through the configured logger as a warning, and the wallet adapter's `release()` hook runs so a wallet clears the session it stored.
- f91be92: Export `configureWindowRules` and its `GenericWindowRules` type. An app that passes an official discovery factory in `adapters` can now turn off the closed-window rule for a wallet that approves outside its window: `configureWindowRules(factory, { closedWindow: false })`. Before, the rule was on for every such factory with no way to turn it off. The default is unchanged, and wallets PartyLayer ships keep their own rules.
- fa3af77: Popup and remote CIP-0103 wallets reached through the generic discovery bridge get the same window rules as the reviewed hosted wallets, with no wallet-specific code:
  - A blocked login window is `POPUP_BLOCKED`, not the vendor's own rejection.
  - A login window closed before approval ends the connect as `USER_REJECTED` after a short grace, instead of holding the picker until the vendor's own timeout. An approval message from the wallet's registry host keeps the attempt alive.
  - A connect that is cancelled, times out or fails closes the window it opened, for every discovery wallet. A cancelled or timed-out connect no longer leaves an approval window open that could still approve.
  - A transaction window that the wallet reports closed is `SUBMISSION_OUTCOME_UNKNOWN`, never a definite failure.

- d02605b: Hosted popup wallets (the OneSwap profile) no longer give up on a sign-in after 60 seconds. A connect now waits until the client's own `connect` deadline or cancellation ends it, and the window is then closed, so a slow sign-in (a passkey, an email code) connects instead of being dropped. When a request deadline passes, the approval window is closed, so nothing can be approved there after the app was told the request ended, and the error names the deadline that fired. A transaction cut off by its deadline is still `SUBMISSION_OUTCOME_UNKNOWN`: confirm it on the ledger and do not resubmit.
- 4117c7f: The `SendAdapter` re-export is marked deprecated. Send Connect speaks CIP-0103 natively and the default client already connects it through the generic announce path; remove `SendAdapter` from `adapters` or `additionalAdapters`. The export keeps working for one more minor.
- 22af733: `session:disconnected` now says why a session ended. It carries `reason: 'disconnect'` when the application called `disconnect()` and `reason: 'switched'` when another wallet's connection replaced the session; there is no reason when the wallet ended it. When a switch between two generic CIP-0103 wallets is refused for a network mismatch under `networkEnforcement: 'strict'`, the previous session's end is no longer reported as a switch, because no new session follows.
- 4fa887f: Ending a session is more reliable:
  - `disconnect()` always ends the session locally, even when the wallet cannot revoke it (for example its relay is unreachable). Before, the session stayed active and `disconnect()` threw. An expired session no longer gets stuck in the same way.
  - A session that passes its expiry time is reported once, as `session:expired` only, even when several reads notice it at the same moment. Before, it also emitted `session:disconnected`, and could emit `session:expired` twice.
  - A tab that ends its own older session no longer deletes a newer session another tab of the same site saved since.
  - With `networkEnforcement: 'strict'`, a connect refused for a network mismatch now also ends the connection on the wallet's side for app-supplied and bespoke adapters, so the next connect cannot silently reuse it.

- b93f45c: `session:connected` now carries a `reason`:
  - `connect` for a new connection;
  - `restore` for a saved session restored after a reload;
  - `accountChanged` or `networkChanged` when the wallet moved the session to another party or network;
  - `refreshed` when the wallet re-confirmed the same identity.

  Apps can now skip welcome messages and analytics on reloads. A network switch made inside a generic CIP-0103 wallet now also emits `session:networkMismatch`, as at connect and restore, so a wrong-network banner appears without waiting for the next call.

- 15cf41c: - When the wallet refuses a sign, submit, transfer or ledger call because it no longer accepts the session (4100 / `SESSION_EXPIRED`), the client ends that session once (`session:expired`) instead of keeping a dead session that makes every later call fail. A submit's own outcome is unchanged: a 4100 after the wallet signed is still `SUBMISSION_OUTCOME_UNKNOWN` for that call.
  - A sign, submit, transfer or ledger call with no connected wallet now throws a typed `SessionExpiredError` (`SESSION_EXPIRED`, `details.reason: 'no_active_session'`) instead of a plain `Error`. The message is unchanged.
- bcb50f5: A session now says when its network was assumed rather than reported. A generic CIP-0103 wallet that reports no network (nothing, or `canton:unknown`), and is not tied to one by its host, gets `networkReported: false` on its `Session`. Its `network` is then the dApp's configured network, not something the wallet confirmed. With `networkEnforcement: 'strict'` on mainnet, such a connect is refused with `NETWORK_MISMATCH` (`actual: 'unreported'`). The wallet ledger reader now asks such a wallet for its network again before each read, and refuses the read when the wallet names another network.
- ae60c63: A wallet that echoes the signed message base64-encoded (as a wallet asked for a base64 message may) is no longer refused with "Wallet signed an unexpected message". Any other echoed message is still refused.
- b7e173b: `client.signMessage` refuses a signature that arrives after the session it was requested for ended (an account switch the wallet reported, an expiry), with `SESSION_EXPIRED`, even when the caller did not pass `expectedSessionId`. A CIP-0103 signature names no account, so it could otherwise be reported as the new account's.
- 89c42b9: A refusal (4001), an unauthorized answer (4100) or a disconnect after the wallet reported a transaction signed is now `SUBMISSION_OUTCOME_UNKNOWN` (-32002 on `asProvider()`) also when the wallet chose the command id: `client.submitTransaction` without a command id (or with only `requestCommandId`), `asProvider()` `prepareExecute` / `prepareExecuteAndWait` without one, and `client.requestTransfer`. Before, the wallet's `signed` push named an id the client had never sent, so the refusal was reported as definite and invited a second payment. While such a request is waiting, a `signed` or committed push for an id the client does not know is taken as that request's; the error carries that command id when there was exactly one. The wallet's own -32003 stays a definite failure.
- 952f878: A browser extension that announced itself on the page but does not answer the silent `status` read before `connect` is no longer reported as `WALLET_NOT_INSTALLED`, which made apps tell the user to install a wallet they have. It is now a retryable `TIMEOUT` with `details.reason: 'extension_not_responding'` and a message asking the user to open the extension and try again. The extension channel also waits 5 seconds instead of 3 (`EXTENSION_LIVENESS_TIMEOUT_MS`), so an extension whose service worker starts cold is less likely to miss it.
- 9ec83a5: The published type declarations now compile in a project with `exactOptionalPropertyTypes: true` and `skipLibCheck: false`. `WalletAdapter.supportsNetwork` and `WalletAdapter.requestTransfer` may be `undefined`, and the generic announce and discovery adapters no longer fail to implement `WalletAdapter` there.
- 311bb3e: Under `networkEnforcement: 'strict'`, a write on a session whose network was assumed (`networkReported: false`) is now refused with `NETWORK_MISMATCH` also on devnet and testnet when the client has no native connection to ask the wallet for its network again (for example a custom adapter). Before, that path dispatched the write without any re-check.
- 1ee22f1: `client.submitTransaction` and `asProvider()` no longer report a definite failure for a transaction that may have committed:
  - When the wallet pushed `committed` with a Canton update id for the command and the call then fails (a refusal or -32003), the error is `SUBMISSION_OUTCOME_UNKNOWN` with that `updateId`, and the pushed `committed` stays the only terminal `tx:status`.
  - When the wallet pushed `signed` for the command and then refuses (4001), loses the session (4100) or disconnects (4900), the error is `SUBMISSION_OUTCOME_UNKNOWN` instead of `USER_REJECTED`, `SESSION_EXPIRED` or `TRANSPORT_ERROR`. The wallet's own -32003 stays a definite failure.
  - A network drop, timeout, disconnect or internal error after the request reached the wallet is `SUBMISSION_OUTCOME_UNKNOWN` (-32002 on `asProvider()`), as `requestTransfer` already reported it, instead of `TRANSPORT_ERROR`/`TIMEOUT` (-32603/-32000). Definite wallet answers (invalid params, unsupported method, refusal before signing) are unchanged.

- 3a2e43a: A connect that a newer connect or a `disconnect()` replaced now rejects with `USER_REJECTED` and `details.reason: 'superseded'`, and no `error` event is emitted for it. Before, it was a `TRANSPORT_ERROR` that apps showed as a failure, for example after a double click. A newer connect to a different wallet also ends the older attempt through its abort signal, so the older wallet's QR code, popup or prompt can close instead of staying open.
- e382bb0: Switching wallets with a hook no longer emits a client `error` event. The hook cancels its pending connect through the abort signal and starts the next one; that cancellation was reported as a `USER_REJECTED` `error` event, so apps that toast error events showed a cancellation the user never made. The cancelled call still rejects with `USER_REJECTED`. A cancellation with no newer connect still emits the event.
- 9ec83a5: `client.on` and `client.off` now infer the event from its name, so `client.on('session:connected', ({ session }) => …)` compiles under strict TypeScript and the handler's return value is ignored (`(e) => list.push(e)` is accepted). The explicit form `client.on<TxStatusEvent>('tx:status', …)` keeps working. New exported helper types: `PartyLayerEventType`, `PartyLayerEventOf` and `PartyLayerEventListener`.

  `connect({ walletId })`, `prepareConnect` and `allowWallets` accept plain strings such as `'console'`; `toWalletId` is no longer needed there.

- 9ec83a5: A transaction the wallet or the ledger definitively rejected (CIP-0103 `-32003`, or the wallet's explicit failed or rejected result) is now `TransactionRejectedError` with code `TRANSACTION_REJECTED`, instead of `TRANSPORT_ERROR` with "please try again" advice. It is still a definite failure: `details.transactionStatus` stays `'failed'`, `tx:status` reports `failed`, and PartyLayer never submits it again on its own. A `-32003` whose message names exhausted traffic is `InsufficientTrafficError`. If you matched `code === 'TRANSPORT_ERROR'` together with `details.transactionStatus === 'failed'`, match `TRANSACTION_REJECTED` instead.

  A malformed transfer intent, such as a numeric `amount`, is now `InvalidRequestError` (`INVALID_REQUEST`, `details.submitted: false`) instead of `TRANSPORT_ERROR`: nothing was sent.

- 0ac3527: Connecting to a browser extension that announced itself but no longer answers (disabled, removed, or updated while the page stayed open) now fails within about 3 seconds as `WALLET_NOT_INSTALLED`, with a message saying the extension is not responding. Before, the click waited for the whole connect deadline (two minutes by default) and then reported a timeout. Before `connect`, the extension channel sends a silent `status` read; any answer, an error included, lets the connect go ahead as before. The new `livenessTimeoutMs` option of `createExtensionChannelProvider` sets that wait.
- c278775: Vala: the transaction approval window is closed when the request ends without an outcome (the vendor's five-minute poll ends, or the poll fails), so the user cannot approve a command after the app reported its outcome as unknown.
- 8a78056: WalletConnect setup is easier to get right. WalletConnect still needs your application's own project id from https://dashboard.reown.com; PartyLayer does not ship a shared one.
  - In a development build (`NODE_ENV=development`), the SDK now logs one console warning when the wallet catalog offers WalletConnect but no usable project id is configured. The warning says how to enable it. Production builds stay silent, and so does an app that passes its own `adapters`.
  - An empty or whitespace project id, or example text such as `YOUR_PROJECT_ID`, now counts as no project id. WalletConnect stays hidden instead of contacting the relay with an id that cannot work. A real id is trimmed before use.
  - `new WalletConnectAdapter()` now throws `WalletConnectSetupError` for such ids. Its `issue` is `not-configured`, `empty-project-id` or `placeholder-project-id`, and its message explains the fix. Before, it threw a plain `Error`, and only for an empty string.
  - New `getWalletConnectSetup(config)` returns `{ status: 'ready', projectId }` or `{ status: 'needs-setup', issue, message, setupUrl }`, so a custom picker can show the same guidance.

- b2116d1: A write on a session whose network was assumed (`networkReported: false`, the wallet named no network at connect) now asks the wallet for its network again first, as the wallet ledger reader already did before a read. `submitTransaction`, `requestTransfer`, `signTransaction` and `prepareExecute` / `prepareExecuteAndWait` on `asProvider()` are refused with `NETWORK_MISMATCH` before anything is sent when the wallet now reports another network, and under `networkEnforcement: 'strict'` on mainnet while it still reports none. `networkReported` now follows the wallet's latest identity report after an account or network change, instead of keeping the value from connect.
- Updated dependencies [6bba0a2]
- Updated dependencies [6bba0a2]
- Updated dependencies [0147710]
- Updated dependencies [24f4e2d]
- Updated dependencies [bd458aa]
- Updated dependencies [bd458aa]
- Updated dependencies [b61c2cc]
- Updated dependencies [bd458aa]
- Updated dependencies [9ec83a5]
- Updated dependencies [bedeae9]
- Updated dependencies [a357766]
- Updated dependencies [c3f92ca]
- Updated dependencies [e0a3c60]
- Updated dependencies [0e27d78]
- Updated dependencies [1280896]
- Updated dependencies [12bdfca]
- Updated dependencies [d2b4bb2]
- Updated dependencies [3a3aca0]
- Updated dependencies [2aaa828]
- Updated dependencies [d2b4bb2]
- Updated dependencies [4bdcda1]
- Updated dependencies [7388d5a]
- Updated dependencies [e2aaf30]
- Updated dependencies [d2d3d10]
- Updated dependencies [f5600c8]
- Updated dependencies [d086f8e]
- Updated dependencies [8f2ffeb]
- Updated dependencies [1280896]
- Updated dependencies [9ec83a5]
- Updated dependencies [a51c5c5]
- Updated dependencies [a51c5c5]
- Updated dependencies [199197c]
- Updated dependencies [dd4bd97]
- Updated dependencies [4117c7f]
- Updated dependencies [bcb50f5]
- Updated dependencies [7a44e16]
- Updated dependencies [952f878]
- Updated dependencies [9ec83a5]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [0ac3527]
- Updated dependencies [92fe73e]
- Updated dependencies [8a78056]
- Updated dependencies [578f2af]
- Updated dependencies [3f2734d]
  - @partylayer/adapter-loop@0.7.1
  - @partylayer/adapter-nightly@0.3.5
  - @partylayer/adapter-walletconnect@0.5.4
  - @partylayer/provider@0.7.1
  - @partylayer/adapter-cantor8@0.6.2
  - @partylayer/core@0.18.0
  - @partylayer/adapter-console@0.5.5
  - @partylayer/adapter-send@1.2.13
  - @partylayer/registry-client@0.8.1
  - @partylayer/adapter-bron@0.7.2

## 0.23.0

### Minor Changes

- a8ec26d: `confirmTransaction` from `createWalletLedgerReader` can now settle submissions the wallet only acknowledged (Console's `{ submittedAt }`, a bare command id, or a null `prepareExecute` result). When the record has no update id but has the original command id and `beginExclusive` (the ledger end read before submitting), it finds the command's completion and confirms the update it names. A rejected completion is reported as `unknown` with the ledger's reason, never `failed`: found by command id alone, it may belong to an earlier attempt of the same command id while this one can still commit.
- 69815ae: Keep ledger reads scoped to the connected party. Support named ledger filters
  and wallets that require package names in holdings queries, while validating
  responses against the configured deployment. Reject conflicting update IDs and
  accept equivalent Canton network IDs in authorized application and React reads.
- cfdfd27: Popup and remote wallets on the discovery bridge (`GenericDiscoveryAdapter`) now report their own transaction events through `tx:status`. The bridge forwards each CIP-0103 `txChanged` event that names a command; an event without a command id is ignored, because it could belong to any transaction.
- db59186: `WalletTransactionReference.beginExclusive` takes the ledger end read with `readLedgerEnd()` before submitting. `confirmTransaction()` requires the transaction's offset to be greater than it, and event correlation (`verifyEvents`) now needs it, so an update id from an earlier identical transfer can no longer confirm a new one. `resolveCommand()` reports `failed` only for rejections that prove the command did not commit (INVALID_ARGUMENT, NOT_FOUND, PERMISSION_DENIED, FAILED_PRECONDITION); ALREADY_EXISTS, ABORTED and any other code leave the outcome `unknown`.
- f8d35f2: `WalletLedgerReader.resolveCommand()` reads `/v2/commands/completions` (bounded by pages and the caller's signal) and answers `committed`, `failed` or `unknown` for a command id after an uncertain submission. `confirmTransaction()` accepts an opt-in `verifyEvents` predicate for wallets that rewrite or hide the command id on the ledger; it is only consulted when the ledger command id differs from the requested one.
- f9a86cc: Add `parseLedgerApiResponse(value)` and `readLedgerOffset(value)`. They turn any wallet's `ledgerApi` answer into the JSON Ledger API body: a plain object, a JSON string, `{ response }` / `{ body }` / `{ result }` envelopes nested up to three levels, and envelopes that also carry `status`, `headers` or JSON-RPC fields. A non-2xx envelope, an ambiguous envelope or a conflicting offset throws. `readLedgerOffset` accepts `offset`, `Offset` or `ledgerEnd.offset` as a number or digit string. The wallet ledger reader now uses them, so `{ response, status: 200 }` envelopes no longer fail.
- c04b450: `submitTransaction` applies the shared receipt contract to every adapter, including the legacy Console, Nightly and Loop paths: `updateId` (and `tx:status` `updateId` / `txId`) is only ever a Canton update id, and `completionOffset` only accompanies one. A UUID or other value the wallet called an update id is left out, an opaque one is kept as `reportedUpdateId`, and the status stays `submitted`. A user refusal before anything was submitted now emits `tx:status` `rejected`, once per command.
- 978089f: `client.registerAdapter` is now a supported public method for adding a wallet at runtime, for example a remote wallet from `createRemoteWalletAdapter` for a URL the user saved during the session. It accepts the same forms as the `adapters` option and emits `wallets:changed` with the new reason `'registered'`, so the React provider re-lists without a new client.
- d6d4d36: Add `createRemoteWalletAdapter({ id, name, url, icon?, networks? })` for remote CIP-0103 wallets reached by URL, such as a Splice Wallet Gateway or a wallet URL a user saved. Pass the result in `additionalAdapters`; no second discovery client is needed next to PartyLayer. The login window opens synchronously inside the click; closing it before approval ends the attempt as `USER_REJECTED` after a 400 ms grace (an auth-success message from that window keeps it alive); a blocked window is `POPUP_BLOCKED`. The session token is read from the `connect` result or the login window's auth message, the wait for a live session is bounded, and the session is stored under a key scoped to the adapter's id and URL, so a reload restores it and the page-global `splice_discovery_client_session` key is never read or cleared. Ledger API calls keep `query` and `path`. Transactions go through `prepareExecute` and the wallet's `txChanged` outcome under the shared receipt contract: only a Canton update id becomes `updateId`, a wallet-reported failure is terminal, and a closed window or timeout after the wallet accepted the command is `SUBMISSION_OUTCOME_UNKNOWN`. The URL must be `https:` (`http:` only for a loopback host).
- 32e9137: `@partylayer/sdk` re-exports `PopupBlockedError`, `SubmissionOutcomeUnknownError`, `normalizeWalletReceipt`, `assertReceiptCorrelation`, `isCantonUpdateId` and the `NormalizedTxReceipt` / `WalletReceiptOptions` types from core, so an application that imports only the SDK can recognize these outcomes and read receipts with the adapters' contract.
- 885606f: Add Supanova Wallet to the beta catalog for Canton Devnet and Mainnet. Use the
  included CIP-0103 provider for connection, message signing, transaction
  approval and submission, and scoped Ledger API reads. Apps can supply an
  optional public Supanova project ID for verified dApp identity.
  Transfer review, inboxes and confirmed outcomes accept equivalent Canton
  network IDs while continuing to reject different networks.
- b2afa50: Popup wallets keep the user gesture on every click, not only the first. Prepared connections now survive disconnect, refused or cancelled connects, wallet switches and display-only registry updates, and are re-prepared in the background. New `client.prewarm()` prepares them when a wallet picker opens.

  Switching wallets keeps the previous wallet connected until the new one connects; then it emits `session:disconnected` for the previous session and disconnects it in the background. A refused switch leaves the previous wallet connected.

  `disconnect()` and `destroy()` abort in-flight connects for every adapter. `destroy()` disposes the adapters the client built (never application instances). A failed connect that overlaps a disconnect no longer leaves a dead session active.

  The active adapter's `txStatus` events are re-emitted as `tx:status` with `commandId` and `updateId`, and its `sessionExpired` ends the session with `session:expired`. `ledgerApi`, `signMessage` and `submitTransaction` accept `{ expectedSessionId }`. New `client.ledgerApiJson()` returns the parsed Ledger API response for every wallet.

  Restoring a native wallet after reload no longer depends on the page-global `splice_discovery_client_session` key that another DiscoveryClient on the page also writes, and disconnecting no longer clears that key. Built-in and application adapters connect while the registry has never been reachable; a catalog that fails its signature check still blocks connecting and listing.

### Patch Changes

- f76ab93: Announced CIP-0103 extensions now get session restore, `ledgerApi` reads and transaction events by default, including an extension the wallet catalog does not know. These build on methods CIP-0103 makes mandatory, so registry data can now only switch one off (`adapter.config.restore: false`, `adapter.config.ledgerApi: false`, `capabilities.events: false`); leaving a flag out keeps it on. Before, such an extension lost its session on every reload and could not read the ledger.

  A transaction a wallet reports as `rejected` now reaches `tx:status` as `rejected` instead of `failed`. Switching from one announced wallet to another no longer leaves the previous wallet's `txChanged` listener attached.

- 29304bb: `createPartyLayer({ network })` now accepts a CAIP-2 id of a known Canton network (`canton:da-devnet`, `canton:devnet`, and the testnet, mainnet and local forms). It is read as its short name, so the wallet list is no longer silently empty.
- 1d7d069: An installed extension that announces itself is no longer hidden when the catalog knows it only for other networks (for example a beta entry that lists only mainnet, on a devnet app). It is listed as `browser:ext:<id>`, as it already was on the stable channel.
- 1322175: Cauri: a dropped event stream no longer signs the user out. The session ends only when the Cauri gateway confirms it. A transfer Cauri records under its own command id now comes back under your `commandId` (with Cauri's id kept as `walletCommandId`), so it is reported as committed instead of "outcome unknown". An approved transaction whose result never arrives now ends as `SUBMISSION_OUTCOME_UNKNOWN` after 60 seconds instead of waiting forever. A submit whose gateway reply was lost is `SUBMISSION_OUTCOME_UNKNOWN`, never a refusal.
- 2daace8: A submit error whose details say nothing was submitted (`submitted: false`) stays a definite failure instead of becoming `SUBMISSION_OUTCOME_UNKNOWN`, so an app does not block on a command that provably never reached the wallet.
- 5341ff4: Generic CIP-0103 submits (discovery and announce wallets): a timeout, transport failure, JSON-RPC internal/server error, abort or `delivered` disconnect after the request reached the wallet is now `SUBMISSION_OUTCOME_UNKNOWN` with the command id, not a failure. User rejection, unauthorized, method not found, invalid params, a disconnect before sending and typed refusals stay definite. An announce wallet's `mapError` never remaps an unknown outcome.
- a31c1d2: Connecting hosted and remote wallets from a custom picker is more reliable:
  - `client.connect({ walletId, requiredCapabilities })` and `allowWallets` now keep the prewarmed connection, so the wallet window opens inside the click instead of being blocked by Safari and Firefox.
  - A click while the saved session is still restoring, or while the previous wallet is disconnecting, now waits and connects instead of failing with an uncoded error. A second click while a wallet window is already opening gets a coded `TRANSPORT_ERROR` (`details.busy: true`) and an `error` event.
  - `prepareConnect().connect` can be used again after a disconnect or wallet switch.

- a50ae97: Hosted and popup wallets now report a window the browser blocked as `POPUP_BLOCKED` (Vala, Walley, Cauri, Supanova, OneSwap, Bron, Cantor8), never as a user rejection or transport error; retry `connect` from a new click. A connect window closed before approval ends the attempt within about half a second as a user cancellation (OneSwap no longer reports it as a transport error). A transaction whose command the wallet may already hold is reported as `SUBMISSION_OUTCOME_UNKNOWN` instead of a rejection when its window closes or times out (Walley after delivery, Cauri after the command was created, OneSwap after dispatch). Supanova accepts CAIP-2 network ids such as `canton:devnet`, confirms an approved connection with `status` within 15 seconds instead of waiting indefinitely, and closes its approval window on teardown.
- f6a1795: Vala, Cauri and Supanova ledger reads are switched on by the SDK's own wallet loaders instead of a registry `capabilities.ledgerApi` flag. Published SDKs up to 0.22.x honour that flag but strip `query` from `ledgerApi` calls, so the registry no longer carries it for these wallets; an explicit registry `false` still switches reads off.
- 8385e89: Update the wallet picker when a refreshed registry is accepted. Keep cached
  wallets available during network requests and preserve active wallet sessions
  when refreshing their configuration.
- 7a0f298: Document that native `prepareExecute` / `prepareExecuteAndWait` results from `client.asProvider()` are the wallet's raw CIP-0103 result (rejected only when they contradict the request), and point to `normalizeWalletReceipt` / `isCantonUpdateId` or `client.submitTransaction` for the receipt contract.
- 01683e7: A native wallet the client no longer uses is released once the native owner is idle. Before, a switch to a proprietary wallet while the owner was busy (restore, probe or another native connect) only logged the failed release, and a superseded native connect that succeeded was never released, so the owner kept the old wallet attached.
- 2d60334: When a native wallet is retired by a switch or released for a proprietary wallet, its hosted adapter's optional `release()` now runs before teardown, so a hosted wallet's stored session (for example Vala's token) does not outlive the switch and slow its next connect. Best effort and only for the retired wallet.
- b6a7f86: `client.asProvider()` submissions to browser-native wallets (`prepareExecute`, `prepareExecuteAndWait` for Vala, Walley, Cauri, Supanova, OneSwap, remote wallets and announced extensions) now emit `tx:status` like `client.submitTransaction`, so an app waiting on `tx:status` gets an answer on either surface. A timeout, transport or internal error after the request may have reached the wallet is now `SUBMISSION_OUTCOME_UNKNOWN` on this path too, matching the bridge path; definite wallet answers keep their own code.
- 2049393: One receipt contract for every wallet result: `normalizeWalletReceipt()` and `assertReceiptCorrelation()` in core. Status is compared case-insensitively; `failed`/`rejected` or a top-level `error` is a terminal `TransportError` with `details.transactionStatus`. `updateId` is set only from a Canton update id (`1220` + 64 hex); a UUID is never one, and any other wallet value is kept as opaque `reportedUpdateId`. A wallet result whose command id differs from the request, or that names two update ids, is now `SUBMISSION_OUTCOME_UNKNOWN` (was `TRANSPORT_ERROR`) with `commandId`, `reportedCommandId` and `updateId`/`updateIds` in `details`.
- 2c5381a: Verify live Vala and Cauri sessions after hosted approval, and allow cancelled
  wallet connections to be retried. Reuse Loop's native CIP-0103 provider across
  client recreation. Preserve Ledger API query parameters and distinguish
  transaction failures, submission acknowledgements, and ledger update IDs.
  Discard stale React wallet discovery, approval and Console transport results.
  Expose Console’s native Ledger API and pass ledger request bodies, paths and
  queries through the official Walley provider.
  Keep Walley's reviewed ledger capability available when restoring a wallet
  session from an earlier cached catalog.
- 9f224c4: `createRemoteWalletAdapter`: tighten outcomes and session handling.
  - A refusal before the wallet created the command now reports `details.submitted: false` with `stage: 'prepare'`: `SESSION_EXPIRED` (and the session ends) when the wallet no longer accepts the session, otherwise `WALLET_REFUSED`. A refusal that says the command id is already in use stays `SUBMISSION_OUTCOME_UNKNOWN`.
  - Each client that receives the same adapter instance gets its own connection, so one client's login no longer replaces another's session.
  - When the wallet closes its own login window and the session token is already known, `status` is checked for up to 3 seconds before the connect ends.
  - After the wallet reports a transaction signed, a closed approval window waits up to two more minutes for the outcome instead of 3 seconds.
  - Events are read with `fetch`, sending the token as a bearer header as well as the protocol's query parameter, with no referrer and no cookies. A dropped stream is reopened up to three times; an unauthorized stream ends the session; a stream that cannot be reopened ends in-flight waits as `SUBMISSION_OUTCOME_UNKNOWN`.
  - A new login revokes the adapter's earlier session, a token whose connect fails the identity check is revoked and not kept, and the adapter supports `release()` when the wallet is retired.

- 2dcd6ce: Background wallet preparation prepares every wallet in parallel, so one slow probe no longer delays the others, and it reads the cached registry: it revalidates over the network at most once per cache TTL instead of after every connect, disconnect or switch. New `RegistryReadOptions.revalidate` (`getRegistry(options)`, `getWalletEntry(id, options)`) gives other background callers the same throttle; the default is unchanged.
- b4ba2ad: `session:disconnected` carries `reason: 'switched'` when the previous session ends because another wallet connected, for native and proprietary wallets alike.
- 48b0d08: `client.submitTransaction` now checks the wallet's receipt against the command id it submitted. A receipt that names another command is `SUBMISSION_OUTCOME_UNKNOWN` instead of a success, and a receipt that names no command is reported under the submitted one. `tx:status` now reports a command at most once as terminal: when a wallet pushes `failed` or `executed` and then returns an error or receipt without a command id, the client no longer adds a second `rejected` or a later `submitted`.
- fc98cb2: A replaced registry adapter is disposed only after the wallet switch has sent its disconnect. Before, a registry update handled while the switch was announced could dispose the previous wallet's adapter before its disconnect ran.
- e012ddf: A CIP-0103 `-32003` (transaction rejected) from a discovery or announce wallet is now a definite failure (`TRANSPORT_ERROR` with `details.transactionStatus: 'failed'`, and `tx:status` `failed`) instead of `SUBMISSION_OUTCOME_UNKNOWN`, so an app can return the user to review. Other server errors, including `-32000` and `-32603`, still mean the outcome is unknown.
- 6495004: A resubmission that reuses a command id (for example after the user rejected the first attempt) reports its own `tx:status` again. `requestTransfer` and wallet `executed` events report `committed` only when a Canton update id proves it, otherwise `submitted`. A native wallet release that fails for a reason other than a busy owner is logged once instead of being retried without end.
- 40adfe0: A submission whose receipt carries a ledger update id now reports `committed` instead of `submitted`. Once a command reports a terminal status (`committed`, `failed` or `rejected`), no later `tx:status` for the same command id is emitted, so the UI no longer ends on `submitted` after the wallet reported `committed`.
- 962aeb6: A submission that fails before sending anything, with an error that names no command (for example a wallet session check that fails first), no longer marks its command id as failed on `tx:status`. Another submission of the same command id may still commit, and its `committed` status is now reported instead of being suppressed.
- 68322ea: Vala: a transfer Vala records under its own command id now comes back under your `commandId` (with Vala's id kept as `walletCommandId`), so it is reported as committed instead of "outcome unknown". The mapping is made only when the wallet's answer is proven to belong to that request. An executed event that names no command is no longer credited to your transaction; it is `SUBMISSION_OUTCOME_UNKNOWN`. A submit whose reply was lost in transit is also `SUBMISSION_OUTCOME_UNKNOWN`, never a refusal.
- 5610be9: Vala: after this attempt's own login, a lagging `status` is retried for about 3 s (through errors too), and if it still lags a non-empty `getPrimaryAccount` proves the new session. Neither applies without that attempt's auth-success message.
- ef5c56f: Vala: after a login proven by the attempt's own auth-success message and a non-empty primary account, `status` answers the live connection for up to 10 s while Vala's own status still lags (or until it turns live), so the session owner's identity check no longer fails the connect or clears the new token. It never applies to another connection, a restored session, or after a 401/4100/4900; after the window the wallet's real status is reported.
- 038392e: Vala: a transient status failure after a fresh login no longer wipes the new token (only a status that proves the session dead clears it). A transaction's outcome is decided only by events that name its own command; a session-wide event for another command, or one without a command id, never marks it failed or succeeded, and a vendor result for a different command is an unknown outcome. A dead token on a restored session is now announced so the client expires it.
- 5bcf8a7: Vala: a transaction whose window closes, or whose five-minute wait ends, after Vala created the command is now `SUBMISSION_OUTCOME_UNKNOWN` with the command id, never a user rejection; only a refusal before Vala accepted the command stays a rejection. A stored Vala token the wallet no longer accepts is checked silently while the wallet list prepares and dropped, and if it is only discovered on click the same attempt opens the login window (or reports `POPUP_BLOCKED` so the next click opens it). A refused ledger, signing or submit call that `status` confirms as a lost session now ends the PartyLayer session.
- f76ab93: A wallet on another network than the app is now reported instead of silently accepted. Announced, discovery and native-owned wallets read their network from `status`, the primary account and, when those name none, `getActiveNetwork`. Console's labels are understood: `CANTON_NETWORK_DEV` is devnet, `CANTON_NETWORK_TEST` is testnet and `CANTON_NETWORK` is mainnet, so a Console on mainnet now raises `session:networkMismatch` in a devnet app, on the announce path and through `ConsoleAdapter` alike. A network the SDK cannot map is kept as the wallet reported it, so the mismatch is raised instead of the session claiming the app's network. Only a wallet that reports no network at all (or `canton:unknown`) records the app's network. A hosted wallet opened on the registry host for that network is bound to it by the host, so it needs no warning: Walley reports `canton:unknown` on every host (`dev.walley.cc`, `staging.walley.cc`, `walley.cc`) and is recorded on the network whose host it used. Any other such wallet records the app's network with a logged warning.

  `@partylayer/core` adds `resolveReportedNetwork` and `isUnknownNetworkReport` for reading a wallet's reported network the same way.

- 418d294: Walley: when the session expires, the app is told the wallet disconnected, at expiry or on the next request. A transaction tried after expiry fails with code 4100 and `details.submitted: false` (nothing was sent) instead of `SUBMISSION_OUTCOME_UNKNOWN`.
- Updated dependencies [1abd768]
- Updated dependencies [b2afa50]
- Updated dependencies [fb850b6]
- Updated dependencies [1bdfc91]
- Updated dependencies [e1f7ad6]
- Updated dependencies [84ae308]
- Updated dependencies [a50ae97]
- Updated dependencies [da52afb]
- Updated dependencies [8385e89]
- Updated dependencies [42e5d82]
- Updated dependencies [548a234]
- Updated dependencies [bfeccc3]
- Updated dependencies [6365758]
- Updated dependencies [de5f0fa]
- Updated dependencies [7cd6d09]
- Updated dependencies [c6ccab0]
- Updated dependencies [127185f]
- Updated dependencies [da52afb]
- Updated dependencies [2049393]
- Updated dependencies [4f778a4]
- Updated dependencies [16c83aa]
- Updated dependencies [2c5381a]
- Updated dependencies [2dcd6ce]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
- Updated dependencies [ca0acfb]
  - @partylayer/adapter-send@1.2.12
  - @partylayer/adapter-walletconnect@0.5.3
  - @partylayer/provider@0.7.0
  - @partylayer/adapter-bron@0.7.1
  - @partylayer/adapter-console@0.5.4
  - @partylayer/adapter-cantor8@0.6.1
  - @partylayer/registry-client@0.8.0
  - @partylayer/adapter-loop@0.7.0
  - @partylayer/adapter-nightly@0.3.4
  - @partylayer/core@0.17.0

## 0.22.2

### Patch Changes

- 9e08855: Support Cantor8 message signing through its official SDK. Send the exact challenge and connected party to the wallet and reject stale, changed or malformed signing results.
- 9e08855: Keep discoverable wallets visible in beta, preserve their announced names and icons, and combine dual registrations when the announced provider's status confirms the same installed wallet identity.
- 9e08855: List Loop on Testnet only when the SDK and registered adapter support it. Preserve the Devnet and Mainnet list for clients using the existing registry contract.
- 9e08855: Use Five North's Loop SDK 0.18 and route Testnet to the vendor's Testnet environment. Preserve the existing approval, transaction and transfer API.
- 9e08855: Pin the legacy Console integration to Console dApp SDK 2.2.8 so clean installs use the tested callback-first event API. The default Console integration continues to use CIP-0103 discovery.
- 9e08855: Use the current official Canton DiscoveryClient for native sessions, keeping the existing PartyLayer provider and identity contracts.
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
  - @partylayer/adapter-cantor8@0.6.0
  - @partylayer/provider@0.6.3
  - @partylayer/core@0.16.3
  - @partylayer/registry-client@0.7.3
  - @partylayer/adapter-loop@0.6.4
  - @partylayer/adapter-console@0.5.3

## 0.22.1

### Patch Changes

- Require secure randomness for session IDs before wallet connection, with an optional platform-backed native crypto hook. Reject unavailable or failed AES-GCM instead of falling back to plain base64; preserve valid encrypted caches and prevent stale restore failures from clearing a newer session. Keep the OneSwap hosted profile behind a real package-private dynamic import.
- 727c1b3: Bundle PartyLayer's own native client implementation into React Native so native installations no longer pull the browser SDK or wallet vendor dependency graph. Keep AsyncStorage 2.x supported, expose the bundled constructor, and accept external SDK clients through a structural public client interface. Preserve React Native Web's browser factory through the browser export condition and explicit `/web` entry with an optional SDK peer; web applications install the SDK explicitly. Separate shared SDK configuration types from browser-only wallet configuration so native declarations remain self-contained.
- d47df49: Replace OneSwap's runtime peer on an older core with the existing discovery owner and an independently implemented hosted-popup profile. Preserve supported protocol behavior while isolating each channel's popup and cryptographic request IDs. Uncertain dispatched writes are never replayed or labeled failed without evidence.
- d47df49: Add a native-safe entry sharing the client implementation while preserving browser defaults. Native applications supply platform-compatible transports; browser-only automatic configuration fails explicitly.

## 0.22.0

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

### Patch Changes

- Validate `asProvider()` request envelopes and parameter shapes before session
  lookup or wallet routing, returning numeric CIP-0103 request errors.

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0
  - @partylayer/adapter-bron@0.7.0
  - @partylayer/adapter-cantor8@0.5.3
  - @partylayer/adapter-console@0.5.2
  - @partylayer/adapter-loop@0.6.3
  - @partylayer/adapter-nightly@0.3.3
  - @partylayer/adapter-send@1.2.11
  - @partylayer/adapter-walletconnect@0.5.2
  - @partylayer/provider@0.6.2
  - @partylayer/registry-client@0.7.2

## 0.21.0

### Minor Changes

- 64ac2e1: Add authorized, identity-scoped CIP-0103 JSON Ledger API holdings reads and independent update/command correlation. Add the ready React holdings hook and an opt-in pending transaction journal that restores unknown outcomes without replaying writes. Preserve existing hooks and default memory-only behavior; expose optional registry trust roots through PartyLayerKit.

### Patch Changes

- 64ac2e1: Update official discovery, Cantor8 and WalletConnect runtime dependencies after compatibility validation. Retain the separate pinned Canton SDK required by Walley's peer contract. The Devnet demonstration resolves complete registry asset capabilities with the upstream wallet SDK instead of constructing a stale AssetBody shape.
- Updated dependencies [64ac2e1]
- Updated dependencies [64ac2e1]
  - @partylayer/registry-client@0.7.1
  - @partylayer/adapter-cantor8@0.5.2
  - @partylayer/adapter-walletconnect@0.5.1

## 0.20.1

### Patch Changes

- ea0de53: Describe Canton Network wallet integration, CIP-0103 support and framework-specific entry points in npm metadata. Link packages to the relevant setup guides and improve discovery with relevant keywords. Runtime APIs and wallet capability contracts are unchanged.

## 0.20.0

- Align README and website onboarding around one installation, included wallet runtimes,
  explicit network/configuration prerequisites and the default branded connection UI.

- Reject contradictory command IDs in normalized execution receipts and native
  provider execution results without resubmitting. Cover the published Vala
  runtime with controlled HTTP/popup integration tests; reconcile unknown outcomes.

- Bound native disconnect acknowledgement to ten seconds, clear the local session
  on timeout and prevent a late vendor reply from clearing a newer connection.

- Isolate generic wrapper state when an application reuses an adapter configuration
  across SDK clients; a second client can no longer replace the first native owner.

- Recheck live native identity after message approval, so a bare signature is not
  attributed to an old primary party after an eventless account change.

- Use official discovery 1.15.0 as the browser-native connection owner, with
  constrained cache migration, guarded identity changes and stable native account,
  event and raw Ledger API passthrough. Legacy native caches require one reconnect.
  Keep proprietary/custom compatibility contracts and Console signing encoding.
  Add render-safe deferred initialization and installed-runtime integration tests.

- Preserve actual ledger completion offsets and reject explicitly malformed or
  mismatched message/party echoes in signature responses. The provider bridge
  supports combined-only wallets without inventing signature/ledger event data.

- Supply the dApp SDK 0.24.0 peer required by Walley 1.2.0 explicitly, separately
  from WalletConnect's reviewed 1.8.0 runtime. Default consumers do not need to
  install or resolve that compatibility dependency themselves.

- Reject explicit negative CIP-0103 connection responses and empty primary-party
  results, even when the wallet still has cached account metadata.

- Reject restoration when the live primary party or recognized network differs
  from the saved session, including official-provider and legacy/custom paths.
  Respect explicit disconnected status instead of reviving a cached account.

- Coalesce restoration and invalidate stale restore/connection results when a
  newer connection, disconnect or destroy supersedes them. Serialize persistence
  so an old async save/logout cannot overwrite a new session. Keep popup opening
  synchronous on pre-warmed connections.

- Complete generic message-signature results, reject invalid signatures/account changes,
  unwrap the SDK transaction envelope into CIP-0103 command parameters, and normalize
  receipts without inventing ledger identifiers.

### Minor Changes

- Normalize message signatures at the public SDK boundary for custom and legacy
  adapters as well as CIP-0103 providers. Reject empty, malformed or mismatched
  results instead of reporting successful signing.

- Include the reviewed, pinned Walley, Cauri, OneSwap and Vala official SDKs in the existing SDK with lazy loading through the generic CIP-0103 bridge. React and generated projects use the same default catalog without wallet-specific imports or installation. WalletConnect and Bron use shared application configuration; custom adapters can replace or extend defaults.

  Filter wallets by the configured network and channel, align discovery capabilities with implemented methods, warm popup connections before returning the picker list, and validate restored official providers instead of reviving expired sessions. Vala remains Devnet beta.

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

- 2e07185: Stop listing a known wallet twice in the picker.

  A wallet the picker already knows could be minted a SECOND row beside its own,
  in two shapes:
  - an INJECTED provider that resolves a known identity — observed on the demo
    surface, where the demo's own test wallet was listed twice and the twin
    connected to the same provider when clicked;
  - an ANNOUNCE carrying a known registry id — the shape reported for Nightly.

  The second is SURFACE-DEPENDENT: the trigger is dispatching
  `canton:requestProvider`, which is ordinary announce discovery. Most dApps do it;
  our kit demo happens not to, which is the only reason it showed one row there.
  That is why "it does not reproduce" was the wrong conclusion.

  NIGHTLY ANNOUNCES, observed on a real browser with the extension installed:
  `{ id: 'nightly', name: 'Nightly', target: 'nightly', icon: … }`. It does BOTH —
  speaks its non-CIP-0103 callback protocol AND announces — which is why an earlier
  survey that classified it by protocol concluded it does not.

  Console and Send announce too and do NOT duplicate, because their registry
  entries carry `providerDetection`. THAT IS WHAT THIS FALLBACK IS FOR: the other
  seven wallets, whose matchers have not been observed and are therefore absent.

  Both shapes are covered by a test that fails without the fix.

  The identity guard was not the gap. It drops entries whose identity did NOT
  resolve — an identity-less `window.canton` slot — and correctly lets a resolved
  one through. The gap is the identity bridge immediately after:
  `findMatchingWalletInfo` consults ONLY `providerDetection`, which 8 of 10
  registry entries do not carry and a registered adapter never has. Nothing mapped
  the provider back to the wallet already in the list, so the unknown branch minted
  a twin.

  The fallback matches a resolved provider id against the wallet id and the
  declared injection global — IDENTITY FIELDS ONLY. Not the display name: names
  are localisable, vendor-changeable and collidable, and two wallets both calling
  themselves "Canton Wallet" would silently bridge to each other. That is the same
  prose-matching removed from the error classifier, and it does not belong in the
  identity bridge either.

- 86f1a7d: Fix a TypeError in `getActiveSession()` when an in-memory session has expired.

  `getActiveSession()` called `await this.disconnect()` and then read
  `this.activeSession.sessionId` to populate the `session:expired` event.
  `disconnect()` sets `this.activeSession` to null on success, so that read threw:

  ```
  TypeError: Cannot read properties of null (reading 'sessionId')
    at PartyLayerClient.getActiveSession src/client.ts:1064:41
  ```

  Every caller of `getActiveSession()` inherited the throw, which includes
  `signMessage()` and `submitTransaction()`. The session id is now captured before
  `disconnect()` runs.

  The other three `session:expired` emit sites were checked rather than assumed.
  Two are covered by new tests and are unaffected, because each reads a local
  variable captured before the session is cleared. The fourth, the re-probe inside
  `listWallets`, is not driven by a test; the test file records why and what would
  be needed to drive it.

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [5a13fea]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [b4961d2]
- Updated dependencies [55ff8d1]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0
  - @partylayer/registry-client@0.7.0
  - @partylayer/adapter-console@0.4.1
  - @partylayer/adapter-loop@0.6.0
  - @partylayer/adapter-cantor8@0.5.0
  - @partylayer/adapter-bron@0.6.0
  - @partylayer/adapter-walletconnect@0.5.0
  - @partylayer/adapter-nightly@0.3.1
  - @partylayer/adapter-send@1.2.9
  - @partylayer/provider@0.6.1

## 0.19.0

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

- 18e7e42: Fix `submitTransaction` on the generic CIP-0103 paths returning a receipt of `undefined`s.

  **Read this before upgrading: fields that were always `undefined` on the generic paths now carry real values.**

  Providers that implement `prepareExecuteAndWait` now populate `updateId` and `transactionHash` on the `TxReceipt` from `submitTransaction`; before this change those fields were `undefined` on the generic paths regardless of provider. **Application code that branches on their absence will now take a path it never took** — an `if (!receipt.updateId)` fallback, a "pending" placeholder, a skipped block, a conditional render. Nothing was removed and no type changed, so this is a fix restoring intended behaviour rather than a breaking change, but it is a real change in what your code receives at runtime and it is worth grepping for.

  **What was wrong.** CIP-0103 has two execute verbs, and the standard's own types (`@canton-network/core-wallet-dapp-rpc-client@1.4.0`) define them as:

  ```ts
  PrepareExecute = (params) => Promise<Null>;
  PrepareExecuteAndWait = (params) => Promise<PrepareExecuteAndWaitResult>;
  ```

  Both generic adapters called the first and read its result as though it were the second, casting a `Null` to a `TxReceipt`. Against a conformant wallet the caller received a receipt whose every field was `undefined`. It is also why several adapters invented `transactionHash` values: the interface asked for something the path could not produce.

  **What changed.** `GenericAnnounceAdapter` and `GenericDiscoveryAdapter` now prefer `prepareExecuteAndWait` and read the real `updateId` and `completionOffset` out of its executed-transaction response.

  **This is a negotiation, not a substitution.** `prepareExecuteAndWait` is optional in the standard — PartyLayer's own `CIP0103_MANDATORY_METHODS` lists ten methods and does not include it — and at least one provider we integrate implements only `prepareExecute` and answers the other with `4200`. Switching unconditionally would therefore have broken a working integration. So the adapter asks once per provider, falls back to `prepareExecute` when — and only when — the provider reports the method as unsupported (`4200` / `-32601`), and remembers the answer.

  **Wallets without the awaited verb are unchanged.** They keep exactly today's behaviour, degraded rather than broken, and the adapter logs the reason once, naming the wallet and the missing method, so the cause is visible without interrupting the flow.

  **It never submits twice.** A fallback issues a second submit, so it fires only when the wallet rejected the _method_ and nothing reached the ledger. A user rejection, a timeout, or any uncoded failure re-throws instead. If the awaited verb succeeds but returns no update id, the response is returned as-is rather than retried — the transaction is already committed.

  Adapters that do not go through the generic paths are untouched.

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

- 2eee6b1: listWallets now filters to the client's configured channel rather than the literal 'stable'. The channel option now affects listing: a client on channel 'beta' lists the beta entries. A client on stable behaves exactly as before, and includeExperimental still returns everything unfiltered.
- Updated dependencies [a0292e5]
- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/adapter-console@0.4.0
  - @partylayer/adapter-nightly@0.3.0
  - @partylayer/adapter-loop@0.5.0
  - @partylayer/core@0.14.0
  - @partylayer/provider@0.6.0
  - @partylayer/adapter-bron@0.5.0
  - @partylayer/adapter-cantor8@0.4.2
  - @partylayer/adapter-send@1.2.8
  - @partylayer/registry-client@0.6.4

## 0.18.2

### Patch Changes

- d25d850: Report the signMessage capability from the announce entry's declared capabilities rather than a fixed baseline, so a wallet that cannot sign is not advertised as able to. Also widen the injected discovery scan to the window globals that announce-transport registry entries declare, so a wallet at its own dedicated global is found generically. Both are additive and change no behavior for any wallet currently in the registry.
- Updated dependencies [f7ee857]
- Updated dependencies [4309023]
- Updated dependencies [4309023]
  - @partylayer/provider@0.5.2
  - @partylayer/core@0.13.0
  - @partylayer/adapter-bron@0.4.1
  - @partylayer/adapter-cantor8@0.4.1
  - @partylayer/adapter-console@0.3.19
  - @partylayer/adapter-loop@0.4.3
  - @partylayer/adapter-nightly@0.2.21
  - @partylayer/adapter-send@1.2.7
  - @partylayer/registry-client@0.6.3

## 0.18.1

### Patch Changes

- Updated dependencies [2646186]
  - @partylayer/adapter-cantor8@0.4.0

## 0.18.0

### Minor Changes

- 4fb8c0f: listWallets now hides a registry wallet whose adapter is not registered, unless the wallet is announce transport (Console, Send). This generalizes the existing discovery-adapter gating to every transport that needs an app-registered adapter: a wallet that ships a PartyLayer adapter package (Loop, Cantor8, Nightly, Bron, WalletConnect), or a discovery-adapter popup/remote wallet whose official ProviderAdapter the app supplies. It matches the library default (RainbowKit): a wallet the app cannot actually connect is not shown, because clicking it could only fail. Announce wallets stay visible with no app adapter, because the SDK drives them from the registry entry and installing the extension is enough. The classification is read from each entry's declared transport, never a hardcoded list.

  Impact: an app that registers the default builtin adapters (Loop, Cantor8, Nightly) alongside Console and Send over announce sees the same picker as before, except Bron and WalletConnect are now hidden until their adapters are registered (they require an OAuth configuration and a WalletConnect project id respectively). Register an adapter to surface its wallet.

### Patch Changes

- Updated dependencies [a5da315]
  - @partylayer/adapter-bron@0.4.0

## 0.17.1

### Patch Changes

- 698418e: Discovery-adapter wallets wired with the factory form now survive a page reload. On reload the SDK revives the session before the connect path injects the registry `networkHosts`, so a factory-form adapter (`create(host)`, the pattern the generic-bridge guide recommends because one registry entry then serves all three networks) had no host: its `restore` could not resolve the official adapter, fell through to as-is, and the first request after reload threw `provider requested before host resolution`. `restoreSession` now injects the registry entry's `networkHosts` and resolves the factory adapter's host, taking the network from the persisted session's own `network` field, before calling `restore`. The network gate still runs first, so a session whose network does not match the configured network is refused under enforcement or flagged under the off mode exactly as before. Instance-form adapters, which already set their official adapter at construction, are unaffected.
- 1435eb1: Correct the `adapters` JSDoc on `PartyLayerConfig` (and the matching inline comment in the client) so the documented defaults match `getBuiltinAdapters()`. The prose said the defaults were Console, Loop, and Cantor8; the actual no-config defaults are 5N Loop, Cantor8, and Nightly. Console and Send are CIP-0103 native and arrive through the announce path, and Bron and WalletConnect require configuration and are opt-in. Documentation only; no runtime or type-signature change.
- Updated dependencies [17466dc]
- Updated dependencies [703a645]
- Updated dependencies [17466dc]
- Updated dependencies [17466dc]
  - @partylayer/adapter-bron@0.3.0
  - @partylayer/adapter-cantor8@0.3.0
  - @partylayer/adapter-console@0.3.18
  - @partylayer/adapter-send@1.2.6

## 0.17.0

### Minor Changes

- Remote and popup wallets now survive a page reload. When a discovery-adapter wallet's official `ProviderAdapter` implements `restore`, the generic discovery bridge now calls it on reload: it revives the persisted session, validates it against the configured network, asks the official adapter to restore, and adopts the returned live provider. Before this, the bridge rebuilt a fresh session-less provider, so the user appeared connected but the first request after the reload failed with a "Not connected" error. Wallets whose adapter does not implement `restore` are unchanged and still fall back to a fresh connect.

  This adds a public `restore` method to the exported `GenericDiscoveryAdapter`, so it is a minor rather than a patch. It also corrects the `registryUrl` default in the `PartyLayerConfig` JSDoc, which named a stale `/v1/wallets.json` path instead of the base host.

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1
  - @partylayer/provider@0.5.1
  - @partylayer/registry-client@0.6.2
  - @partylayer/adapter-console@0.3.17
  - @partylayer/adapter-loop@0.4.2
  - @partylayer/adapter-cantor8@0.2.20
  - @partylayer/adapter-bron@0.2.21
  - @partylayer/adapter-nightly@0.2.20
  - @partylayer/adapter-send@1.2.5

## 0.16.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0
  - @partylayer/provider@0.5.0
  - @partylayer/adapter-loop@0.4.1
  - @partylayer/adapter-bron@0.2.20
  - @partylayer/adapter-cantor8@0.2.19
  - @partylayer/adapter-console@0.3.16
  - @partylayer/adapter-nightly@0.2.19
  - @partylayer/adapter-send@1.2.4
  - @partylayer/registry-client@0.6.1

## 0.15.0

### Minor Changes

- Carry the wallet's payout preapproval signal through to the active session.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @partylayer/core@0.11.0
  - @partylayer/adapter-loop@0.4.0
  - @partylayer/provider@0.4.0
  - @partylayer/registry-client@0.6.0
  - @partylayer/adapter-bron@0.2.19
  - @partylayer/adapter-cantor8@0.2.18
  - @partylayer/adapter-console@0.3.15
  - @partylayer/adapter-nightly@0.2.18
  - @partylayer/adapter-send@1.2.3

## 0.14.1

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0
  - @partylayer/adapter-bron@0.2.18
  - @partylayer/adapter-cantor8@0.2.17
  - @partylayer/adapter-console@0.3.14
  - @partylayer/adapter-loop@0.3.15
  - @partylayer/adapter-nightly@0.2.17
  - @partylayer/adapter-send@1.2.2
  - @partylayer/provider@0.3.2
  - @partylayer/registry-client@0.5.3

## 0.14.0

### Minor Changes

- feat(sdk): Console is served via the generic CIP-0103 announce path (removed from default adapters, GenericAnnounceAdapter); add signMessageBase64 announce config; isRecognizedNetwork network fallback.

### Patch Changes

- Updated dependencies
  - @partylayer/adapter-console@0.3.13

## 0.13.3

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
  - @partylayer/adapter-send@1.2.1
  - @partylayer/adapter-loop@0.3.14
  - @partylayer/adapter-console@0.3.12
  - @partylayer/adapter-nightly@0.2.16
  - @partylayer/adapter-bron@0.2.17
  - @partylayer/provider@0.3.1

## 0.13.2

### Patch Changes

- 0b209f4: Send is now served via the generic CIP-0103 announce path by default (the bespoke `SendAdapter` is no longer in `getBuiltinAdapters`); `SendAdapter` remains exported for opt-in manual use. With the registry's `transport:'announce'` Send entry, the SDK constructs a configured `GenericAnnounceAdapter` for Send: metadata/method/restore parity with the previous bespoke adapter, verified by the parity suite, restore re-probe hardening, and a real-extension E2E.

## 0.13.1

### Patch Changes

- 38a6fd0: Restore hardening for configured-announce wallets (Phase 2; client-only, additive). A session revived AS-IS at construction, which happens for a `transport:'announce'` wallet whose adapter is created lazily in `listWallets` (so it isn't registered at ctor restore time), is now re-validated by a LIVE `status()` probe the moment that adapter is created, matching bespoke Send's ctor-time probe.

  Mechanism: a private `activeSessionNeedsProbe` flag is set on the as-is restore path (cleared on a live-probe restore and on fresh connect). When `aggregateAnnouncedWallets` creates the configured adapter for the active session's wallet, it runs `adapter.restore()` once: refreshing the session (emits `session:connected`) or, if the wallet disconnected between reloads, clearing the stale session (emits `session:expired`). Guarded (flag + walletId match + `restore` present) and wrapped in try/catch so a probe failure never breaks `listWallets`.

  Byte-identical for fresh-connect sessions (flag false), bespoke-restored sessions (flag false), and no active session (guard). No public API change. `@partylayer/adapter-send` and the discovery/popup path are untouched.

## 0.13.0

### Minor Changes

- 6f23f2e: `GenericAnnounceAdapter` metadata parity (step 2/3: `signingMethod` via `staticMetadata`, additive). `AnnounceAdapterConfig` gains an optional `staticMetadata?: Record<string, string>`: declarative wallet-specific static values (e.g. `{ signingMethod: 'webauthn-prf' }`), the wagmi connector-property pattern, sourced from the registry `adapter.config.staticMetadata` (string values only).

  Merged into `session.metadata` ONLY when `metadata` is enabled, and it FILLS GAPS: runtime RPC values win on a key collision (`{ ...staticMetadata, ...buildMetadata(...) }`: static first, RPC last), per EIP-6963 (the wallet's runtime announce is authoritative) and the project's existing restore idiom. `restore` merges `persisted < static < RPC`.

  Byte-identical-safe: gated by the same `metadataEnabled` check (no-config / `metadata:false` adapters never build metadata); a `metadata:true` wallet with no `staticMetadata` is identical to the prior `kernelId` step.

## 0.12.1

### Patch Changes

- 197627c: `GenericAnnounceAdapter` metadata parity (step 1/3: `kernelId`, additive). When a configured announce wallet (`config.metadata`) returns a standard splice-wallet-kernel / CIP-0103 `status.kernel.id`, it is now included in `session.metadata.kernelId`. Generic (read from RPC status, not wallet-specific). Fully gated by the existing `metadataEnabled` check: a no-config / `metadata:false` adapter never builds metadata, so behavior is byte-identical; a `metadata:true` wallet whose status has no `kernel` simply omits the key. No public API change.

## 0.12.0

### Minor Changes

- 5fdc6e8: Grow `GenericAnnounceAdapter` to per-registry-entry-configurable capabilities (additive; nothing else changes).

  An announced wallet with a registry entry (`adapter.transport: 'announce'`) can now opt into the optional CIP-0103 surface via its `capabilities.events` + `adapter.config`, mirroring wagmi's optional-method model. New `AnnounceAdapterConfig` (`events`/`restore`/`ledgerApi`/`metadata`/`mapError`); each optional method is assigned only when configured, so `getCapabilities()` and feature-detection stay honest.
  - **events**: `on()` bridges the provider's CIP-0103 `txChanged` → adapter `txStatus`.
  - **restore**: silent `status()`/`getPrimaryAccount()` probe + expiry + party-match.
  - **ledgerApi**: proxy the standard CIP-0103 `ledgerApi` call.
  - **metadata**: richer `session.metadata` on connect when the provider returns it.
  - **mapError**: optional programmatic error-translation hook (falls through to the SDK's built-in standard EIP-1193/-1474 mapping).

  **Break-nothing / coexistence:** with no config the adapter is byte-identical (3 capabilities, minimal session). A KNOWN wallet with a registered bespoke adapter (e.g. Send) still hits the `adapters.has → continue` bridge branch, untouched. The discovery/popup path (`GenericDiscoveryAdapter`, `warmDiscoveryPlans`, gating, `warmPlans`) and `@partylayer/adapter-send` are not touched. API additive: optional ctor field + optional methods, 0 removed.

## 0.11.0

### Minor Changes

- 4f6fa01: Reactive wallet list: late-announcing wallets now appear LIVE in the picker (no manual refresh), completing the UX of the announce race fix.

  Previously the persistent accumulator CAPTURED a late `canton:announceProvider` (data layer), but `listWallets()` returned a stale one-shot snapshot and the React picker only loaded once on mount, so a wallet injecting after the modal opened never surfaced.
  - **@partylayer/sdk** (minor, additive): new `wallets:changed` event (signal-only `{ type: 'wallets:changed'; reason: 'announced' }`). When the announce accumulator gains a wallet, the client now invalidates the one-shot announce cache (the same invalidation as `refreshDiscovery`) and emits a **debounced** (~50ms, coalesces a burst into one) `wallets:changed`. The authoritative read stays `listWallets()` (which does registry-merge + gating + filtering), mirroring EIP-6963/mipd. `warmPlans` (popup gesture-sync) is a disjoint cache and is untouched; `listWallets()`/`refreshDiscovery()` signatures are unchanged; zero announces → no emit (byte-identical idle); the debounce timer + listener are torn down in `destroy()`.
  - **@partylayer/react** (patch): `PartyLayerProvider` subscribes to `wallets:changed` and re-lists → `useWallets()` re-renders with the new wallet automatically. `useWallets()`'s signature is unchanged (still a pure context read); the one-shot mount load is preserved; SSR-safe (subscription inside the browser-only effect).

## 0.10.2

### Patch Changes

- a3f2ea4: Fix the announce-discovery race: a wallet that announces (`canton:announceProvider`) **after** the one-shot request window, or on inject before any request, was missed, surfacing as `Wallet "…" did not announce`.
  - **@partylayer/provider** (additive): new `subscribeAnnouncedProviders(onProvider, opts)`, a PERSISTENT (EIP-6963-style) announce subscription that captures late and inject-time announces until the returned unsubscribe runs, and `waitForAnnouncedProvider(predicate, { timeoutMs })`, which resolves the moment a matching announce arrives (vs a fixed window). The existing one-shot `discoverAnnouncedProviders` / `discoverProviders` are **unchanged**.
  - **@partylayer/sdk** (patch): the client mounts one persistent accumulator at construction (read by `aggregateAnnouncedWallets`, torn down in `destroy()`), so a late/inject-time announce surfaces in `listWallets()`. No public API change.
  - **@partylayer/adapter-send** (minor): `SendProvider` resolves its channel via resolve-on-arrival (`waitForProvider`), so a late Send announce is no longer missed. Detect and connect now use **split bounds** mirroring the EIP-6963 reactive-readiness model: `detectInstalled`/`isInstalled` waits ~1000ms (best-effort readiness, won't stall the UI when Send is absent; the persistent accumulator self-corrects a later announce), while the deliberate connect/request path waits 3000ms. New `SendProviderOptions.detectTimeoutMs` (default 1000) alongside `announceTimeoutMs` (default 3000). The legacy `SendProviderOptions.discover` hook is **kept (deprecated)**, wrapped for backward compatibility.

  Both the Send connect path and the generic announce path now benefit from the shared persistent primitive. Listeners are removed on teardown (no leak).

- Updated dependencies [a3f2ea4]
  - @partylayer/provider@0.3.0
  - @partylayer/adapter-send@1.2.0

## 0.10.1

### Patch Changes

- 5546a90: Add `AdapterNotRegisteredError`: an actionable, catchable error when connecting to a popup/remote (`transport: 'discovery-adapter'`) wallet whose app-supplied provider adapter was never registered.

  Previously `connect({ walletId: 'walley' })` for a known-but-unwired discovery wallet threw a bare `WalletNotFoundError` ("Wallet 'walley' not found"), conflating a config gap with a missing wallet. Now the SDK throws `AdapterNotRegisteredError` (code `ADAPTER_NOT_REGISTERED`) with a generic, registry-derived message that tells you how to wire it: `adapters: [{ providerId, create }]`. Distinct from `WalletNotFoundError` so higher-level UIs (e.g. PartyLayerKit) can catch it specifically. Scoped strictly to `discovery-adapter` entries; truly-unknown wallets still throw `WalletNotFoundError`. Maps to JSON-RPC `INVALID_PARAMS` on the provider surface.

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0
  - @partylayer/provider@0.2.6
  - @partylayer/adapter-bron@0.2.16
  - @partylayer/adapter-cantor8@0.2.16
  - @partylayer/adapter-console@0.3.11
  - @partylayer/adapter-loop@0.3.13
  - @partylayer/adapter-nightly@0.2.15
  - @partylayer/adapter-send@1.1.5
  - @partylayer/registry-client@0.5.2

## 0.10.0

### Minor Changes

- bef0ac6: `GenericDiscoveryAdapter` now ignores an UNRECOGNIZED wallet-reported network and falls back to the dApp's configured `ctx.network`. Previously `session.network = reportedNetwork ?? account.networkId ?? ctx.network` let a non-null but unrecognized value win. Popup/remote wallets (Walley) report `networkId: "canton:unknown"` on devnet, so the persisted `session.network` became `canton:unknown`, which is uninterpretable and (with the prior core fail-open) silently bypassed the network-mismatch gate, letting a devnet identity restore on a mainnet app.

  Now the bridge picks the first RECOGNIZED of `[reportedNetwork, account.networkId, ctx.network]`, else `ctx.network`. So a Walley devnet connect records `session.network = 'devnet'`, correct, and the restore/connect/tx network-mismatch checks work normally (and stay silent on the legitimate same-network path). Pairs with the core `detectNetworkMismatch` hardening.

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0
  - @partylayer/adapter-bron@0.2.15
  - @partylayer/adapter-cantor8@0.2.15
  - @partylayer/adapter-console@0.3.9
  - @partylayer/adapter-loop@0.3.12
  - @partylayer/adapter-nightly@0.2.14
  - @partylayer/adapter-send@1.1.4
  - @partylayer/provider@0.2.5
  - @partylayer/registry-client@0.5.1

## 0.9.0

### Minor Changes

- 3285ed8: Generic network-driven host resolution for discovery-adapter wallets. `config.adapters` now also accepts an `OfficialAdapterFactory` (`{ providerId, create(host) }`); the SDK bridges it via `GenericDiscoveryAdapter`, resolves `host = registryEntry.adapter.networkHosts[activeNetwork]` during the connect warm phase, and constructs the official adapter with that host, so an app sets `<PartyLayerKit network="mainnet">` and never hardcodes a wallet URL.

  Host resolution + official construction happen synchronously during warm-up (`resolveConnectPlan`), preserving the popup-safe gesture-survival invariant: the prepared/fast connect reaches `adapter.connect()` → `window.open` with no awaited ops. Pre-constructed instances keep working unchanged (explicit host overrides `networkHosts`). A wallet with no host for the active network fails with a clear, network-named error, never a silent wrong-network host.

- 3285ed8: Add a network gate to session restore. `restoreSession` now validates the persisted session's network (our network-aware envelope) against the configured network BEFORE any adapter handoff: under enforcement (`guard`/`strict`) a cross-network session is refused and cleared; under `off` it is restored but flagged with `networkMismatch`.

  This closes a silent stale-network restore: a discovery-adapter session has no `adapter.restore`, so it took the "restore as-is" path with no network check, reviving e.g. a devnet identity on a `network="mainnet"` app (the official adapter's restore is silent, so the connect-time mismatch check never fired). Generic for any wallet whose adapter lacks `restore`.

### Patch Changes

- Updated dependencies [3285ed8]
- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0
  - @partylayer/registry-client@0.5.0
  - @partylayer/adapter-bron@0.2.14
  - @partylayer/adapter-cantor8@0.2.14
  - @partylayer/adapter-console@0.3.8
  - @partylayer/adapter-loop@0.3.11
  - @partylayer/adapter-nightly@0.2.13
  - @partylayer/adapter-send@1.1.3
  - @partylayer/provider@0.2.4

## 0.8.0

### Minor Changes

- 6efe375: Add `GenericDiscoveryAdapter`: a generic bridge that hosts an app-supplied official `@canton-network/core-wallet-discovery` `ProviderAdapter` (e.g. Walley) as a standard wallet, with NO wallet-specific package and no `@canton-network/*` dependency. `config.adapters` now also accepts an `OfficialProviderAdapter`; the SDK auto-detects and wraps it. The official `provider()` is obtained lazily (SSR-safe) and `getCapabilities()` never reports `events` (popup/remote wallets expose the event surface but do not emit).

  Also adds a popup-safe connect fast-path: a new public `prepareConnect()` primitive plus background warm-up (on `listWallets`) so a popup/remote wallet's `window.open` is reached synchronously from the user gesture (no Safari popup-block). The normal injected/announce connect path is behavior-unchanged; cold-cache discovery connects fall back to it.

- 4c53396: `listWallets()` now hides `transport: 'discovery-adapter'` registry entries whose matching adapter is NOT registered. A discovery-adapter wallet's provider is supplied by the app (an official ProviderAdapter the SDK bridges under `toWalletId(providerId)`); without it the entry can only fail on click. So such an entry surfaces only when its adapter is present, preventing a broken wallet from appearing for consumers who didn't wire it. No-op when the registry is unavailable or has no discovery-adapter entries; normal (injected/announce) entries are never affected.
- adaff8e: Export `OfficialProviderAdapter` (type) and `isOfficialProviderAdapter` (guard), the official `@canton-network/core-wallet-discovery` ProviderAdapter contract that `config.adapters` accepts and `GenericDiscoveryAdapter` bridges. Needed so consumers (and `@partylayer/react`'s Kit prop) can name the type they already pass.

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0
  - @partylayer/registry-client@0.4.0
  - @partylayer/adapter-bron@0.2.13
  - @partylayer/adapter-cantor8@0.2.13
  - @partylayer/adapter-console@0.3.7
  - @partylayer/adapter-loop@0.3.10
  - @partylayer/adapter-nightly@0.2.12
  - @partylayer/adapter-send@1.1.2
  - @partylayer/provider@0.2.3

## 0.7.0

### Minor Changes

- 27e5b68: A2: SDK-level announce discovery. `listWallets()` now aggregates
  `canton:announceProvider` wallets (EIP-6963-style, provider.md) with the
  `window.canton` namespace scan, the registry, and registered adapters:
  - a known announced id (matching a wallet's `providerDetection` provider.id)
    maps to that adapter, no duplicate picker entry (identity bridge);
  - an UNKNOWN announced id is surfaced as a dynamic `browser:ext:<id>` entry
    routed to its own extension `target` via the new `GenericAnnounceAdapter`, so
    future announce-capable Canton wallets appear and route with zero code changes.

  Gated by `discovery: { announce?: boolean }` (default ON in the browser, always
  skipped under SSR); one-shot cached with a `client.refreshDiscovery()` hook. With
  zero announcers, `listWallets()` output is unchanged. New exports:
  `GenericAnnounceAdapter`, `announcedWalletId`, `ANNOUNCED_WALLET_ID_PREFIX`.

### Patch Changes

- 76972de: A2.1: `listWallets()` aggregation now drops injected discovery entries whose
  identity is UNRESOLVED (`identityResolved === false`) instead of synthesizing a
  dynamic `browser:ext:<path-id>` entry. This removes the phantom "Canton Wallet"
  (`browser:ext:canton`) that appeared when Console's bare `window.canton` slot
  exposed no id and its `status()` probe didn't resolve one. The entry's provider
  was the slot itself, so clicking it opened Console. The slot's real wallet is
  represented by its resolved announce entry (bridged to its adapter) instead.
  Correctness is independent of probe timing.
- Updated dependencies [27e5b68]
- Updated dependencies [27e5b68]
- Updated dependencies [76972de]
  - @partylayer/provider@0.2.2
  - @partylayer/adapter-send@1.1.1

## 0.6.0

### Minor Changes

- 2c4c10c: feat(sdk): network-mismatch detection + enforcement (networkEnforcement, default 'guard') + session:networkMismatch event

  Detects when a connected wallet's effective network differs from the dApp's
  configured network, flags the session (`session.networkMismatch`), and emits
  `session:networkMismatch`. New `networkEnforcement?: 'off' | 'guard' | 'strict'`
  config (default `'guard'`): 'strict' also blocks connect; 'guard' blocks
  wrong-network transactions; 'off' detects + emits only.

  BEHAVIOR: transactions are now blocked on a detected wallet/dApp network
  mismatch by default; set `networkEnforcement: 'off'` to restore the previous
  always-proceed behavior. The session's `network` now reflects the wallet's
  reported network (adapters that read the live wallet); echo-only adapters still
  report the configured network, so there is no false positive.

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
- Updated dependencies [2c4c10c]
- Updated dependencies [9642aee]
- Updated dependencies [32c6c1c]
  - @partylayer/core@0.5.0
  - @partylayer/adapter-loop@0.3.9
  - @partylayer/provider@0.2.1
  - @partylayer/adapter-send@1.1.0
  - @partylayer/adapter-bron@0.2.12
  - @partylayer/adapter-cantor8@0.2.12
  - @partylayer/adapter-console@0.3.6
  - @partylayer/adapter-nightly@0.2.11
  - @partylayer/registry-client@0.3.3

## 0.5.0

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

### Patch Changes

- 8532f3d: Fix: replace runtime `require()` of workspace packages with proper ESM imports
  so browser/ESM consumers don't crash.

  `PartyLayerClient.asProvider()` did a runtime
  `require('@partylayer/provider')`. In the ESM build that hits esbuild's
  `__require` shim and throws **"Dynamic require of \"@partylayer/provider\" is
  not supported"** in browser bundles (Next dev **and** production), crashing
  `PartyLayerKit` on mount (`asProvider()` is called from the React provider).
  It now uses a top-of-file static `import { createProviderBridge } from
'@partylayer/provider'`. `asProvider()` stays synchronous with the same
  `CIP0103Provider` return type, and there is no dependency cycle
  (`@partylayer/provider` does not import `@partylayer/sdk`).

  `@partylayer/conformance-runner` (an ESM `type: module` CLI) used the `require`
  global (`require.resolve(...)` and a `require(adapterPath)` CJS fallback) in its
  adapter loader, which is undefined at runtime in ESM. It now derives a real Node
  require via `createRequire(import.meta.url)`.

- Updated dependencies [42c862d]
- Updated dependencies [6103d32]
- Updated dependencies [c18a275]
- Updated dependencies [53b1714]
  - @partylayer/provider@0.2.0
  - @partylayer/adapter-send@1.0.4
  - @partylayer/core@0.4.0
  - @partylayer/adapter-bron@0.2.11
  - @partylayer/adapter-cantor8@0.2.11
  - @partylayer/adapter-console@0.3.5
  - @partylayer/adapter-loop@0.3.8
  - @partylayer/adapter-nightly@0.2.10
  - @partylayer/registry-client@0.3.2

## 0.4.1

### Patch Changes

- Repair the transitive `@partylayer/core` dependency reference.

  `0.4.0` itself does not directly import any new core symbols, but it
  depends on `@partylayer/registry-client@^0.3.0`, whose `0.3.0` release was
  broken in the same way. Republishing the SDK ensures its workspace
  dependency resolution points to the fixed `registry-client@0.3.1` and the
  fixed `core@0.3.0`.

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @partylayer/adapter-send@1.0.1
  - @partylayer/registry-client@0.3.1
  - @partylayer/core@0.3.0
  - @partylayer/adapter-bron@0.2.10
  - @partylayer/adapter-cantor8@0.2.10
  - @partylayer/adapter-console@0.3.4
  - @partylayer/adapter-loop@0.3.7
  - @partylayer/adapter-nightly@0.2.9
  - @partylayer/provider@0.1.7

## 0.4.0

### Minor Changes

- 7770870: Registry-driven detection and adapter-aware picker readiness.

  `@partylayer/core` and `@partylayer/registry-client` introduce a multi-signal `providerDetection` schema on `RegistryWalletEntry`. Registry entries can declare a transport plus an ordered list of matcher rules (`domain`, `exact`, `prefix`) over the live CIP-0103 `status` shape: `kernel.url`, `kernel.userUrl`, `kernel.id`. This lets new CIP-0103 wallets be added to the ecosystem through a registry JSON update without an SDK code change, and lets the SDK identify a wallet by stable signals (vendor domain) when the per-install identity field (`kernel.id`) varies. The matcher engine is OR-combined, case-insensitive on domains, case-sensitive on exact values, and short-circuits on first match. 33 unit tests cover the matcher semantics.

  The registry-client schema also gains an optional `RegistryWalletEntry.beta?: boolean` flag and a `RegistryWalletEntry.cip0103?: { native, evidence, since }` marker. The picker UI uses `cip0103.native` to surface CIP-0103-native wallets in a dedicated section regardless of install state. The optional `beta` flag, when present on any entry, propagates through `WalletInfo.metadata.beta = 'true'` so UIs can render a "Beta" badge generically.

  `@partylayer/sdk` re-exports the detection helpers (`isCip0103Native`, `Cip0103Support`, `ProviderDetection`, `matchesProviderDetection`) and adds `getAdapter(walletId)` for adapter-aware UI integrations that need to probe `detectInstalled()` directly. The `tsup` external list grew to externalise all built-in adapter packages. The bundled SDK dist drops from ~80 KB ESM to ~30 KB ESM with no public API change.

  `@partylayer/react` renders the optional Beta badge in the wallet picker modal from `WalletInfo.metadata.beta`. The picker also adds an adapter-aware NATIVE readiness probe: when an adapter implements `detectInstalled()`, the picker reflects its result rather than guessing from a static install hint.

### Patch Changes

- Updated dependencies [7770870]
  - @partylayer/registry-client@0.3.0

## 0.2.8

### Patch Changes

- fix: resolve workspace:\* protocol in published packages and add ledgerApi support
- Updated dependencies
  - @partylayer/core@0.2.6
  - @partylayer/provider@0.1.3
  - @partylayer/registry-client@0.2.6
  - @partylayer/adapter-console@0.2.5
  - @partylayer/adapter-loop@0.2.5
  - @partylayer/adapter-cantor8@0.2.5
  - @partylayer/adapter-nightly@0.2.5
  - @partylayer/adapter-bron@0.2.5

## 0.2.6

### Patch Changes

- Update repository URLs and metadata for public release. Add README documentation for all packages.
- Updated dependencies
  - @partylayer/core@0.2.4
  - @partylayer/provider@0.1.1
  - @partylayer/registry-client@0.2.4
  - @partylayer/adapter-console@0.2.4
  - @partylayer/adapter-loop@0.2.4
  - @partylayer/adapter-bron@0.2.4
  - @partylayer/adapter-cantor8@0.2.4
  - @partylayer/adapter-nightly@0.2.4

## 0.2.4

### Patch Changes

- fix: correct DEFAULT_REGISTRY_URL to base URL

  The DEFAULT_REGISTRY_URL was incorrectly set to include the full path `/v1/wallets.json`,
  which caused the RegistryClient to construct an invalid URL by appending `/v1/{channel}/registry.json` to it.

  Before: `https://registry.cantonconnect.xyz/v1/wallets.json/v1/stable/registry.json` (404)
  After: `https://registry.cantonconnect.xyz/v1/stable/registry.json` (correct)

## 0.2.3

### Patch Changes

- Update registry URL to cantonconnect.xyz domain

## 0.2.2

### Patch Changes

- Update GitHub repository URLs to cayvox/CantonConnect
- Updated dependencies
  - @partylayer/core@0.2.2
  - @partylayer/registry-client@0.2.2
  - @partylayer/adapter-console@0.2.2
  - @partylayer/adapter-loop@0.2.2
  - @partylayer/adapter-cantor8@0.2.2
  - @partylayer/adapter-bron@0.2.2

## 0.2.1

### Patch Changes

- Add comprehensive README documentation for npm package pages
- Updated dependencies
  - @partylayer/core@0.2.1
  - @partylayer/adapter-bron@0.2.1
  - @partylayer/adapter-cantor8@0.2.1
  - @partylayer/adapter-console@0.2.1
  - @partylayer/adapter-loop@0.2.1
  - @partylayer/registry-client@0.2.1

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
  - @partylayer/registry-client@0.2.0
  - @partylayer/adapter-console@0.2.0
  - @partylayer/adapter-loop@0.2.0
  - @partylayer/adapter-cantor8@0.2.0
  - @partylayer/adapter-bron@0.2.0
