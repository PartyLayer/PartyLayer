# @partylayer/react

## 4.0.0

### Major Changes

- 7277ab7: WalletConnect support is now a separate install, so apps that do not offer it no longer download WalletConnect's packages or meet their license.

  If you use WalletConnect, install `@partylayer/adapter-walletconnect` and change `walletConnect={{ projectId }}` to `walletConnect={walletConnect({ projectId })}`, with `walletConnect` imported from that package. Apps that do not use WalletConnect change nothing. See https://partylayer.xyz/docs/migration#react-4-0.

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/sdk@0.27.0
  - @partylayer/session@1.1.16
  - @partylayer/core@0.21.0
  - @partylayer/registry-client@0.8.4

## 3.7.0

### Minor Changes

- c61df72: `useWalletTokenHoldings` and `useWalletTokenHoldingsV2` read the wallet's ledger proxy less often by default: a snapshot stays fresh for 30 seconds (`staleTime: 30_000`) and is not read again when the window regains focus (`refetchOnWindowFocus: false`).

  Each holdings read is two requests to the connected wallet's ledger proxy, which may rate limit them. With TanStack Query's own defaults every mount, focus and reconnect read again. Holdings change only when a transaction for the party commits, so refetch after your own transaction completes. Both values can still be set through the hook's `query` option, and a failed read is still never retried. A rate limited read fails with `RATE_LIMITED` (`RateLimitedError`).

### Patch Changes

- df43322: `useWalletTokenHoldings` and `useWalletTokenHoldingsV2` no longer read again on every render when `application` or `application.fetch` is written inline. The read is keyed on the endpoint, source id and origin, and always calls the `fetch` from the latest render. To keep two different fetch functions in separate caches, give them different `sourceId` values.

- 84dc2d5: Wallet picker polish:
  - "Detected" is quiet secondary text instead of a green label, and it no longer truncates the wallet name next to it (a detected "Console Wallet" shows in full in the compact picker).
  - In the wide layout, "Get a wallet" opens at the top: the heading and the first wallets were above the scroll area and could not be reached, because the pane centred an overflowing list.
  - Wallet icons load with the picker instead of lazily, so they no longer pop in after the list appears.
  - The "Powered by PartyLayer" footer shows the real PartyLayer mark, including the ring's gradient sweep, drawn from the logo's own geometry.

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0
  - @partylayer/sdk@0.26.0
  - @partylayer/registry-client@0.8.3
  - @partylayer/session@1.1.15

## 3.6.2

### Patch Changes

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

- 305fba3: The wallet explainer's "Learn More" link now has a descriptive accessible name ("Learn More, What is a Canton wallet?") for screen readers and search crawlers. What is shown is unchanged.
- 77da4eb: The wallet picker's "Detected" label is plain text, with no dot or tinted pill, and network chips in the account panel no longer draw a dot before the network name.
- Updated dependencies [a2530d6]
- Updated dependencies [973b6db]
- Updated dependencies [8918206]
  - @partylayer/sdk@0.25.0
  - @partylayer/core@0.19.0
  - @partylayer/session@1.1.14
  - @partylayer/registry-client@0.8.2

## 3.6.1

### Patch Changes

- d97c827: The wallet picker's "Detected" chip and "Last used" row now work as documented. `listWallets()` marks wallets that announced themselves in this browser (`metadata.announced: 'true'`), and an announced CIP-0103 extension outside the catalog is listed as a CIP-0103 native extension instead of a generic "Canton wallet". "Last used" now records every successful connection, including one made through `useConnect()` or the client, not only through the modal.
- d97c827: - Cookie SSR: a `storage` passed through `sessionOptions` now holds the session snapshot (party, network, timestamps) by default, so a server can render "Last connected as …" with `decodeSessionEnvelope`. Before, the kit stored only a `1` marker and the documented SSR hint never appeared. Pass `persistSnapshot: false` to keep only the marker.
  - `useAccount()` and `useSession()` return `networkMismatch` (`{ expected, actual }` or `null`) while the wallet is on another network than the app. `isConnected` stays true; gate usable UI on `isConnected && !networkMismatch`.
  - The connected account button's accessible name now contains the text it shows (WCAG 2.5.3, axe `label-content-name-mismatch`), so voice-control users can say what they see.
  - README: "Powered by PartyLayer" is off by default (`showAttribution` turns it on), an omitted `locale` means English (`locale="auto"` opts into browser detection), relative links are absolute, and Loop's Testnet support is marked as an additional network.
- Updated dependencies [fa1a742]
- Updated dependencies [d97c827]
  - @partylayer/sdk@0.24.1

## 3.6.0

### Minor Changes

- 286c1cf: Connect UI: two layouts, an identicon account panel and a development-only WalletConnect hint.
  - New `layout` prop on `ConnectButton`, `WalletModal` and `PartyLayerKit`: `'compact'` (default) is one column with your app's icon and name above large wallet cards with status chips and a height that morphs between views; `'wide'` puts the grouped wallet list (Last used, Detected, CIP-0103 Native, Available) beside a pane that explains what a Canton wallet is and then shows the QR code, the connecting state or the error. Both become a bottom sheet on phones.
  - The connecting view shows a ring orbiting the wallet's logo that takes the outcome's colour; the QR code is drawn as dots with the wallet's logo in its centre.
  - The connected button and account panel show a party identicon; the panel has a banner, the party's short form with copy, the network, recent activity with outcome states, and an optional "View on explorer" link (`explorerUrl` prop, https only). The panel opens toward the other side when it would cross the edge of the viewport.
  - `WalletModal` takes `appName` and `appIcon` for its brand header (`PartyLayerKit` passes `appName` and a new `appIcon`).
  - In development builds only, when the default catalog runs without a usable WalletConnect project id, the wallet list ends with a "WalletConnect: setup needed" row linking to the project dashboard. Production and test builds never show it.
  - "Powered by PartyLayer" in the modal footer is now off by default; pass `showAttribution` to show it.
  - A new "What is a Canton wallet?" explainer (your party ID, approving transactions, privacy by design) with "Get a Wallet", which lists each wallet's install page for this device first, and "Learn More".
  - The connected button takes an optional `balance`; the account panel adds Switch Wallet, the wallet's logo, activity timestamps and calmer callouts. A restoring session shows a skeleton pill.
  - Keyboard and search: arrow keys move between wallets; search appears with more than six wallets and matches letters in order or the wallet id. When exactly one wallet is detected it gets the emphasis.
  - Hovering or focusing Connect Wallet warms the picker, the wallet icons and the client's connect plans. Offline, the modal says so and reloads the list when the browser is back online.
  - Copy rewritten in all 14 languages to be shorter and more specific ("Connect a Wallet", "Copy Link", "Get a Wallet").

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

- 3979588: The wallet UI is English by default. It no longer switches to the browser's language on its own; pass `locale="auto"` to keep that behaviour, or a language tag such as `locale="tr"` to choose one.

### Patch Changes

- 8f4e619: `useAccountEffect` fires `onDisconnect` for wallet A and then `onConnect` for wallet B again when the user switches wallets. Since the session store stays `connected` through a switch, the hooks had no status change to react to, so per-account work (sign-in, data loads) never ran for the new wallet, and nothing fired at all when both wallets used the same party. The session store now emits `session:switched { previous, current }` once the new wallet's accounts are applied, and the React, Vue and React Native hooks use it.
- 11e2c8a: `useTransactionFlow` no longer loses what a wallet reports while its submit call is still running. A `failed` or `rejected` the wallet itself pushes for the command now ends the record when the call settles with only an acknowledgement, an unknown outcome or an error without a verdict (or at `submitTimeoutMs`), instead of leaving it `unknown`. A committed update id the wallet pushed is kept when the call then fails with an unknown outcome: the record moves to `submitted` with that update id and is confirmed read-only, never sent again.
- 1a12bd0: `useTransactionFlow` no longer lets a wallet's pushed `failed` or `rejected` for a command end a different attempt with the same command id. Such a push names only the command, so after an earlier attempt (for example one that passed `submitTimeoutMs` and was acknowledged) it may be that attempt's outcome. A record now ends on a pushed failure only while it is the only record with its command id, and only for the call it was received during; otherwise a resent command keeps `submitted` (acknowledgement) or `unknown`. A pushed committed update id is handled as before.
- d6b090b: - The v1 React `useSubmitTransaction` refuses a second call while one is running (it returns `null` without reaching the wallet) and exposes `outcome` (`unknown`, `failed` or `rejected`) so an app can tell a payment that may still commit from one that did not. React Native's sign, submit and ledger hooks refuse a second call while one is running too.
  - `optimisticMutationOptions` keeps the optimistic value when the write's outcome is unknown instead of rolling back as if it failed; the `onSettled` refetch shows the truth.
- 2b4d02d: The pending transaction journal now checks each stored record on its own. One expired, damaged or duplicate record is skipped and the rest are restored, so `blockWhileUnknown` keeps blocking a resend while an earlier submission is still unresolved. A record dated in the future (the device clock moved back) is kept, dated now, instead of being thrown away.
- f5600c8: Tabs of one origin now show the same session. When another tab connects a different session, switches wallet or logs out, the client follows it through its default browser storage: its own session ends locally (`session:disconnected` with `reason: 'other_tab'`, and no wallet disconnect, since the wallet connection may be the one the other tab now uses), then the other tab's session is restored without a wallet prompt, even after a logout in this tab. A tab never writes or clears the stored session while following, so a tab that is behind cannot delete a newer tab's session, and a session it cannot restore stays stored for the tab that owns it. The provider bridge forwards `other_tab`, and the session store ends the session without reconnecting, clearing or broadcasting. `PartyLayerKit`'s other tab no longer shows a stale account after a disconnect or a switch.
- f95ece9: Vue `useChoice` never retries an exercise, whatever the query client's mutation `retry` default, matching React: a lost response can follow a ledger write. React `useSignMessage` no longer retries either, so a refusal does not reopen the wallet prompt.
- 20073bc: `ConnectButton` no longer renders a disabled "Connecting..." on the server and at first paint for every visitor. While a saved session is being restored it now shows the plain "Connect Wallet" button, disabled and `aria-busy`, and switches to "Connecting..." only when the restore takes longer than 300 ms, so a first visit never shows it.
- f6a6455: A custom wallet picker built on `useConnect` can now switch wallets while the first one is still opening. Before, picking a second wallet was refused with "Another wallet connection is still in progress", and neither wallet connected. The hook now waits for the cancelled attempt to settle and asks again, so the user ends up connected to the wallet they picked last. The TanStack `useConnect` from `@partylayer/react/query` can now cancel: a new connect, `reset()`, unmount or a client change aborts the pending wallet request, and a `signal` you pass is honoured.
- 7be252c: The wallet picker no longer gets stuck on "Generating QR code…" when a wallet that has both a browser extension and a mobile app is clicked without its extension. The picker now starts a real connect on the wallet's other transport. If that transport is not available here either, it shows the install view with Try Again.
- e275a64: `PartyLayerKit` and `PartyLayerProvider` no longer rebuild the client or the session store when a parent re-renders with inline configuration, such as `walletConnect={{ projectId }}` or `sessionOptions={{ storage }}`. Before, each render destroyed the live client, aborted an open wallet approval, dropped the session and fired `onConnect` again. Configuration is now compared by content, and callbacks such as `walletConnect.onUri` and `onInvalidate` always reach the latest render. A change to the wallet ids in the `adapters` prop now rebuilds the client; before, it was ignored.
- ccdb348: Documents that `PartyLayerKit` keys `additionalAdapters` by wallet id, so a remote wallet whose saved URL the user edits under the same id needs a React `key` that includes the URL (`<PartyLayerKit key={savedUrl} …>`) to get a client for the new URL.
- 54ede40: The exported `NativeCIP0103Adapter` now connects with the same CIP-0103 rules as the SDK's announce path. A wallet that returns no primary party is refused; before, it connected as the party "unknown". The wallet's own network is now reported, so the client can detect a network mismatch. The class is deprecated: the SDK reaches CIP-0103 wallets through the announce and discovery paths, or through `GenericAnnounceAdapter`.
- e98fa3b: `TransferForm` no longer offers a second transfer while the first one is still waiting for approval in the wallet. Before, navigating away and back while the wallet prompt was open showed "Review transfer" again, and a second payment could go out. `hasUnresolved` and `blockWhileUnknown` now count every open submission for the account: one awaiting the wallet (also when another flow or a remounted form sent it), one with an unknown outcome, and, with a `confirm` reader, one whose ledger check is still due.
- ba2c5bb: Connect picker and button fixes:
  - Connect errors now show translated, user-facing copy per error code. The SDK's own English message, which is sometimes meant for developers, moves under a "Details" toggle. A cancelled request gets the neutral title "Request cancelled". A strict network refusal opens the wrong-network view with readable network names.
  - Error, wrong-network, not-installed and unavailable views are announced to screen readers. Loading and connecting progress are polite status updates.
  - If the wallet list fails to load, the picker says so and offers Try Again, instead of "No wallets found. Install a wallet". `useWallets()` gains `refetch()`. Its `error` now clears once a list loads, and it no longer picks up failed signatures or transactions.
  - The wallet list loads independently of the saved session, so a slow restore no longer holds the picker on "Loading wallets...". While the session restores, `ConnectButton` shows a disabled "Connecting..." instead of a clickable "Connect Wallet". After a connect, focus moves to the account button.
  - The Beta badge and the CIP-0103 tooltip are translated, and the not-installed copy no longer says to refresh the page.

- dd4bd97: `Session`, `WalletInfo`, `WalletId`, `PartyId` and `ConnectOptions` are exported as types from `@partylayer/react`, as the README shows, and `TransferIntent` and `TokenInstrumentId` from `@partylayer/react/operations`, so a `TransferForm` `prepare` callback can be typed without installing `@partylayer/core`. README examples are fixed: wallet icons are `wallet.icons`, `useSignMessage` results may be `null`, `useRegistryStatus()` returns `{ status, refresh }`, and the session options example names the `@partylayer/session` install.
- d9c718b: The TanStack `useWallets` and `useSuspenseWallets` from `@partylayer/react/query` now follow the client. They refetch when the client reports `wallets:changed` (for example a browser extension that announces late) or `registry:updated`. When the app swaps the client, for example from devnet to mainnet, they drop the previous list and load the new client's list. Before, a custom picker kept the old network's wallets until a window-focus refetch.
- 292e0d1: `useConnect().connect({ walletId })` for a different wallet while another connect is pending now cancels the pending attempt and starts the new wallet's connect inside the same click. Before, it returned the first wallet's pending promise, so the second wallet never opened. A repeated click on the same wallet still returns the attempt that is already running.
- 237a401: Adapters from `createRemoteWalletAdapter` now expose a read-only `configKey` naming the URL and networks they reach. `PartyLayerKit` includes it when it decides whether `adapters` or `additionalAdapters` changed, so editing a saved remote wallet URL under the same `id` builds a client that talks to the new URL. Before, the kit kept the client for the old URL.
- 6fef3ae: `useSubmitTransaction` (the React v1 hook and the React Native hook) no longer lets an app send again after an `unknown` outcome, which may still commit. It now exposes `hasUnresolved` and `acknowledgeUnknown()`: while `hasUnresolved` is true every later submit is refused without reaching the wallet (React returns `null` with an `UNRESOLVED_TRANSACTION` error, React Native rejects with that code), until the app has checked the ledger and acknowledges. The React Native hook also reports `outcome`, and its `reset()` no longer clears an unknown outcome.
- b10757a: `TransactionToast` (React and Vue) no longer shows "Transaction failed" for a timeout, transport, session or internal error: those prove nothing about the ledger, so the toast shows the unknown outcome and asks the user to check before sending again. Core exports the classifier it uses, `submissionErrorOutcome(error)`, which returns `rejected`, `failed` (proven not committed) or `unknown`.
- 4480531: Transaction flow and journal fixes that keep a payment that may have committed from being forgotten or resent:
  - `useTransactionFlow`: a committed update id the wallet pushed before the submit deadline is kept at the deadline and confirmed read-only, and a committed update id pushed before any error (a refusal or a ledger failure included) wins over that error. `reconcile` accepts only a Canton update id (`1220…`) as confirmation.
  - The transaction journal merges the pending records stored by another tab instead of overwriting them, keeps the records of a journal it could not load, stores only Canton update ids, and follows other tabs' changes through the `storage` event (optional `TransactionJournal.subscribe`).
  - Recent activity never evicts an unresolved record to make room for finished ones, and `useClearRecentTransactions()` keeps unresolved records unless called with `{ includeUnresolved: true }`.

- b7253ac: `TransferForm` and `TransferInbox` no longer forget a transfer whose outcome is unknown after a reconnect of the same account or a reload: they block a new send while any outcome for the current wallet, party and network is open, and show "Check status" and "I checked: it did not go through" to resolve it. Without a `confirm` reader, `TransferForm` offers "New transfer" after a submitted transfer instead of locking for good. `useReviewedTransaction` keeps its last transaction across a reconnect of the same account and adds `clearResult()`.
- dd4bd97: The unknown-outcome message no longer suggests sending the transaction again. `TransactionToast`, the transaction history and the submit-deadline error now say "Transaction outcome unknown: it may still go through. Check its status in the wallet or on the ledger." (translated in every bundled locale). No action ever resends an unknown outcome; the wording now matches. The React README also documents that tabs are not kept in step unless `sessionOptions.broadcast` is on.
- Updated dependencies [8f4e619]
- Updated dependencies [7c29035]
- Updated dependencies [765997d]
- Updated dependencies [24f4e2d]
- Updated dependencies [3fb3bee]
- Updated dependencies [c834058]
- Updated dependencies [9ec83a5]
- Updated dependencies [bedeae9]
- Updated dependencies [e0a3c60]
- Updated dependencies [d2b4bb2]
- Updated dependencies [3a3aca0]
- Updated dependencies [2aaa828]
- Updated dependencies [d2b4bb2]
- Updated dependencies [74fc545]
- Updated dependencies [3a3aca0]
- Updated dependencies [342fc14]
- Updated dependencies [4bdcda1]
- Updated dependencies [e9aa893]
- Updated dependencies [9d75806]
- Updated dependencies [03fdd4d]
- Updated dependencies [eb45852]
- Updated dependencies [083271a]
- Updated dependencies [4aa71d7]
- Updated dependencies [474388d]
- Updated dependencies [7388d5a]
- Updated dependencies [a970155]
- Updated dependencies [db1de80]
- Updated dependencies [42feecd]
- Updated dependencies [f5600c8]
- Updated dependencies [adfcfa1]
- Updated dependencies [1e8336b]
- Updated dependencies [4184ebf]
- Updated dependencies [9ec83a5]
- Updated dependencies [7fb9482]
- Updated dependencies [4d2a197]
- Updated dependencies [8433fe8]
- Updated dependencies [dd4bd97]
- Updated dependencies [ff7c827]
- Updated dependencies [237a401]
- Updated dependencies [861678b]
- Updated dependencies [fe871ad]
- Updated dependencies [8d876ee]
- Updated dependencies [64f1519]
- Updated dependencies [c9a1007]
- Updated dependencies [b2a04b8]
- Updated dependencies [5ce72cc]
- Updated dependencies [5ce72cc]
- Updated dependencies [aa579b0]
- Updated dependencies [ea0e116]
- Updated dependencies [f91be92]
- Updated dependencies [fa3af77]
- Updated dependencies [d02605b]
- Updated dependencies [4117c7f]
- Updated dependencies [dd4bd97]
- Updated dependencies [22af733]
- Updated dependencies [4fa887f]
- Updated dependencies [b93f45c]
- Updated dependencies [15cf41c]
- Updated dependencies [f7f3b56]
- Updated dependencies [54d8274]
- Updated dependencies [4390a53]
- Updated dependencies [bcb50f5]
- Updated dependencies [7a44e16]
- Updated dependencies [dd4bd97]
- Updated dependencies [ae60c63]
- Updated dependencies [b7e173b]
- Updated dependencies [89c42b9]
- Updated dependencies [952f878]
- Updated dependencies [9ec83a5]
- Updated dependencies [311bb3e]
- Updated dependencies [1ee22f1]
- Updated dependencies [3a2e43a]
- Updated dependencies [e382bb0]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [9ec83a5]
- Updated dependencies [0ac3527]
- Updated dependencies [c278775]
- Updated dependencies [8a78056]
- Updated dependencies [b2116d1]
  - @partylayer/session@1.1.13
  - @partylayer/sdk@0.24.0
  - @partylayer/core@0.18.0
  - @partylayer/registry-client@0.8.1

## 3.5.0

### Minor Changes

- 30cc248: WalletModal and hook lifecycle fixes for popup wallets and wallet switches:
  - A blocked approval window (`POPUP_BLOCKED`) now shows "{Wallet} window was blocked by the browser" with an "Open {wallet}" button that reopens the wallet inside its own click, instead of "Connection was cancelled".
  - WalletModal re-warms connect plans (`client.prewarm()` when available, otherwise `listWallets()`) when it opens and after a failed or cancelled attempt, so the next click opens popup wallets synchronously.
  - `onConnect` fires as soon as the wallet connects; only `onClose` waits for the success animation, so hosts that close the modal on the session event no longer lose it.
  - `ConnectButton` keeps the picker open on its network-mismatch view when the session is on the wrong network.
  - `PartyLayerProvider` applies the newest wallet list it has received (a failed refresh no longer discards the initial list), always ends `isLoading`, and no longer keeps a dismissal (`USER_REJECTED`) in `useWallets().error`.
  - `useConnect().connect()` returns the in-flight promise for a duplicate call instead of `null`.
  - `useAccountEffect` fires `onConnect` again when the SDK session switches from wallet A to wallet B without a disconnected state in between.
  - `useLedgerApi` discards a result when the wallet session changed while the read was in flight.
  - `useTransactionFlow` records a user rejection (`USER_REJECTED`/4001, unless the wallet reports it was already submitted) as `rejected` even when the wallet also reports `transactionStatus: 'rejected'` (Loop), any other explicit failed/rejected verdict, or an error stating `details.submitted === false`, as `failed`, `SUBMISSION_OUTCOME_UNKNOWN` as `unknown`, and accepts an optional `submitTimeoutMs` that records `unknown` and releases the pending lock without cancelling or resubmitting. `TransactionToast` never shows an unknown outcome as a failure.
  - `useTransactionFlow` (and `useReviewedTransaction`/`TransferForm`) accept an opt-in `blockWhileUnknown` that refuses a new submission with `UnresolvedTransactionError` while an earlier one for the same wallet/party/network is `unknown` (journal records included). New `hasUnresolved` and `acknowledgeUnknown(id)`; `TransactionFlowRecord.acknowledged`.

- 3555cab: Allow reviewed operations to run a bounded, read-only check immediately before requesting wallet approval. Applications can recheck the active network or other conditions that may change after review.
- 885606f: Add Supanova Wallet to the beta catalog for Canton Devnet and Mainnet. Use the
  included CIP-0103 provider for connection, message signing, transaction
  approval and submission, and scoped Ledger API reads. Apps can supply an
  optional public Supanova project ID for verified dApp identity.
  Transfer review, inboxes and confirmed outcomes accept equivalent Canton
  network IDs while continuing to reject different networks.
- 8f7a30a: `useTransactionFlow` now settles records from what the wallet reports later and keeps what a reload needs:
  - A wallet `tx:status` for the record's command id refines a `submitted` or `unknown` record: `committed` with a real Canton update id adds that id to the receipt and runs the read-only `confirm` lookup, and a `failed` or `rejected` pushed by the wallet ends it. Nothing is resubmitted, and a record is never marked confirmed by an event alone.
  - The wallet call is pinned to the session checked before it (`expectedSessionId`) and tags its `tx:status` events with the app's `requestCommandId`.
  - New optional `beginExclusive` (the ledger end read before submitting) on `submitTransaction`'s metadata, on `PreparedOperation` for `useReviewedTransaction` / `TransferForm`, and on `TransactionFlowRecord`. The transaction journal keeps it, so a status check after a reload searches only after the submission.

### Patch Changes

- 69815ae: Keep ledger reads scoped to the connected party. Support named ledger filters
  and wallets that require package names in holdings queries, while validating
  responses against the configured deployment. Reject conflicting update IDs and
  accept equivalent Canton network IDs in authorized application and React reads.
- 8385e89: Update the wallet picker when a refreshed registry is accepted. Keep cached
  wallets available during network requests and preserve active wallet sessions
  when refreshing their configuration.
- 6af6182: `NativeCIP0103Adapter` (from `createNativeAdapter`) now submits a transaction exactly once. It no longer advertises `signTransaction`, because CIP-0103 has no sign-only call and the old sign step already handed the command to the wallet. `submitTransaction` sends the standard CIP-0103 `prepareExecuteAndWait` / `prepareExecute` params, accepts the `null` acknowledgement that `prepareExecute` returns without crashing or inventing a transaction id, and reports a lost answer after dispatch as `SUBMISSION_OUTCOME_UNKNOWN`.
- 2c5381a: Verify live Vala and Cauri sessions after hosted approval, and allow cancelled
  wallet connections to be retried. Reuse Loop's native CIP-0103 provider across
  client recreation. Preserve Ledger API query parameters and distinguish
  transaction failures, submission acknowledgements, and ledger update IDs.
  Discard stale React wallet discovery, approval and Console transport results.
  Expose Console’s native Ledger API and pass ledger request bodies, paths and
  queries through the official Walley provider.
  Keep Walley's reviewed ledger capability available when restoring a wallet
  session from an earlier cached catalog.
- 8df29f6: Clear the previous client's wallet and session state when the provider receives a new client, so apps can change networks while keeping their page mounted.
- Updated dependencies [f76ab93]
- Updated dependencies [29304bb]
- Updated dependencies [1d7d069]
- Updated dependencies [1322175]
- Updated dependencies [a8ec26d]
- Updated dependencies [69815ae]
- Updated dependencies [2daace8]
- Updated dependencies [cfdfd27]
- Updated dependencies [5341ff4]
- Updated dependencies [a31c1d2]
- Updated dependencies [a50ae97]
- Updated dependencies [db59186]
- Updated dependencies [f8d35f2]
- Updated dependencies [f6a1795]
- Updated dependencies [f9a86cc]
- Updated dependencies [8385e89]
- Updated dependencies [7a0f298]
- Updated dependencies [01683e7]
- Updated dependencies [2d60334]
- Updated dependencies [b6a7f86]
- Updated dependencies [2049393]
- Updated dependencies [c04b450]
- Updated dependencies [978089f]
- Updated dependencies [2c5381a]
- Updated dependencies [d6d4d36]
- Updated dependencies [9f224c4]
- Updated dependencies [2dcd6ce]
- Updated dependencies [32e9137]
- Updated dependencies [b4ba2ad]
- Updated dependencies [b2afa50]
- Updated dependencies [48b0d08]
- Updated dependencies [885606f]
- Updated dependencies [fc98cb2]
- Updated dependencies [e012ddf]
- Updated dependencies [6495004]
- Updated dependencies [40adfe0]
- Updated dependencies [962aeb6]
- Updated dependencies [68322ea]
- Updated dependencies [5610be9]
- Updated dependencies [ef5c56f]
- Updated dependencies [038392e]
- Updated dependencies [5bcf8a7]
- Updated dependencies [b2afa50]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
- Updated dependencies [418d294]
  - @partylayer/sdk@0.23.0
  - @partylayer/registry-client@0.8.0
  - @partylayer/core@0.17.0
  - @partylayer/session@1.1.12

## 3.4.1

### Patch Changes

- 9e08855: Use the catalog's Chrome Web Store extension ID on the desktop Chromium installation screen, with the wallet website available on other browsers.
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
- Updated dependencies [9e08855]
  - @partylayer/sdk@0.22.2
  - @partylayer/core@0.16.3
  - @partylayer/registry-client@0.7.3

## 3.4.0

### Minor Changes

- 645285d: Add the optional `/operations` entry point to the existing React package: review
  transfer intent before one wallet submission, accept/reject/withdraw pending
  instructions, and distinguish ledger inclusion from correlated business outcome.
  Keep unknown outcomes explicit, never automatically retry writes, invalidate stale
  session/configuration reviews and support all fourteen UI languages. Public
  reviews expose immutable input and expiry rather than internal prepared commands.

  Add explicit, separately typed HoldingV2 queries and exact account-separated
  balances alongside unchanged V1 return types. Preserve the current Connect Wallet
  design and keep optional operation code outside its initial import surface.

  Default to the first supported browser language after hydration, with an English
  fallback and explicit application/user choices taking priority. Expose
  `usePartyLayerLocale` for controlled language pickers. Refine operation cards,
  review controls and account balances with responsive layouts tested against long
  identifiers, exact large amounts, RTL and narrow or zoomed viewports.

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0
  - @partylayer/sdk@0.22.0
  - @partylayer/registry-client@0.7.2
  - @partylayer/session@1.1.11

## 3.3.0

### Minor Changes

- Add twelve on-demand wallet UI catalogs, automatic Arabic RTL and a controlled, searchable LanguageSelector with native language names and keyboard/focus handling. Preserve English/Turkish rendering, wallet sessions, theme support and deterministic hydration.

## 3.2.0

### Minor Changes

- 64ac2e1: Add authorized, identity-scoped CIP-0103 JSON Ledger API holdings reads and independent update/command correlation. Add the ready React holdings hook and an opt-in pending transaction journal that restores unknown outcomes without replaying writes. Preserve existing hooks and default memory-only behavior; expose optional registry trust roots through PartyLayerKit.

### Patch Changes

- Render wallet QR SVGs as inert images, validate Console deep links and WalletConnect pairing URIs, and keep decimal normalization linear for long fractions.

- Updated dependencies [64ac2e1]
- Updated dependencies [64ac2e1]
- Updated dependencies [64ac2e1]
  - @partylayer/sdk@0.21.0
  - @partylayer/registry-client@0.7.1

## 3.1.2

### Patch Changes

- Route React's base and Query disconnect hooks through the shared session store so explicit logout cancels reconnect and participates in opt-in tab synchronization. Receiving tabs also disconnect their provider owner once without rebroadcasting, keeping SDK and reactive account UI consistent. Preserve async hook errors and direct-client fallback. Add real-browser restore, cross-tab logout and revoked-wallet cache checks to PR validation.
- Updated dependencies
  - @partylayer/session@1.1.10

## 3.1.1

### Patch Changes

- ea0de53: Describe Canton Network wallet integration, CIP-0103 support and framework-specific entry points in npm metadata. Link packages to the relevant setup guides and improve discovery with relevant keywords. Runtime APIs and wallet capability contracts are unchanged.
- Updated dependencies [ea0de53]
  - @partylayer/sdk@0.20.1

## 3.1.0

- Align README and website onboarding around one installation, included wallet runtimes,
  explicit network/configuration prerequisites and the default branded connection UI.

- Announce an empty wallet search through a persistent polite status region,
  retaining focus in the search field and preserving translated messages.

- Keep attribution text at its readable theme contrast and hide decorative picker
  icons from assistive technology to avoid repeating wallet names. Add automated
  axe acceptance for light/dark, search/help, mobile Turkish RTL and account UI.

- Improve built-in theme text/status contrast, accent foreground and hover contrast,
  native/beta labels and search placeholder/focus visibility. Guard normal text
  pairs at 4.5:1 across built-in families and presets; custom overrides still need review.

- Keep the shared session store as an in-memory live provider projection by
  default. Defer external subscriptions until committed effects, preserve them
  across StrictMode replay and reject late initial snapshots after a new connection.

- Preserve the live client during React StrictMode effect replay while still disposing
  replaced/unmounted clients. This keeps asynchronously loaded wallets available in development.

- Add wallet dialog focus containment/restore and account menu keyboard navigation,
  accessible avatar-only account names, and form-safe buttons. Keep vendor approval
  surfaces independent. Cover the behavior with unit and real Chromium keyboard tests.

### Minor Changes

- Add authorized account-panel holdings and `TokenBalances`, plus exact-decimal
  summaries grouped by issuer/admin and instrument id. Keep reported locks separate,
  reject duplicate/invalid holding data and hide mismatched party/network data.
  Update the wallet-balance example and docs to the current read-only snapshot
  contract and public default button; remove floating-point token sums.

- Add `useTransactionFlow` with explicit approval, submission, ledger-confirmed,
  rejected, failed and unknown states; separate read-only reconciliation from the
  single wallet write. Add scoped in-memory recent activity to the default account
  panel and `useRecentTransactions`/`RecentTransactions` for custom views. Show
  actual network and wallet-side recovery guidance for unsupported changes.

- Disable automatic retries for all ledger-write mutation hooks, including global
  QueryClient or explicit mutation retry options. A lost response after ledger
  acceptance must be reconciled rather than submitting a second time. Existing
  read-query retry behavior remains configurable.

- Add optional application-backend authentication to PartyLayerKit and ConnectButton,
  with explicit sign-in/sign-out, restored backend session checks, and invalidation
  on observed wallet/party/network changes. Reject stale approvals and revoke late
  verification after disconnect/unmount. Pair with the core single-use challenge
  helpers and an application-owned signature/key-authorization verifier.
  Prepare validated challenges before explicit clicks, expose `canSignIn`, and
  invoke the wallet before any HTTP await so hosted-wallet popups retain browser
  user activation. Retry failed/expired preparations without automatic signing.

- Add English/Turkish connection and operation UI, a `locale`/`direction` setting
  on `PartyLayerKit`, and `PartyLayerLocaleProvider` for advanced compositions.
  Locale changes preserve the client and wallet session, use deterministic SSR
  fallback, and translate accessible labels. Use logical layout properties for RTL;
  application content and vendor approval screens retain their own language settings.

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

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [2e07185]
- Updated dependencies [8e08da9]
- Updated dependencies [86f1a7d]
  - @partylayer/core@0.15.0
  - @partylayer/registry-client@0.7.0
  - @partylayer/sdk@0.20.0
  - @partylayer/session@1.1.9

## 3.0.0

### Major Changes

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
- Updated dependencies [18e7e42]
- Updated dependencies [2eee6b1]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0
  - @partylayer/sdk@0.19.0
  - @partylayer/registry-client@0.6.4
  - @partylayer/session@1.1.8

## 2.4.0

### Minor Changes

- 4309023: Add the attachDisclosedContracts helper to the query surface for merging disclosed contracts onto a command payload.

### Patch Changes

- 13aa1dc: TransactionToast now uses distinct semantic backgrounds (red for error, green for success, neutral for pending) and sets role alert on errors so failures are announced, completing the semantic feedback treatment.
- Updated dependencies [d25d850]
- Updated dependencies [4309023]
  - @partylayer/sdk@0.18.2
  - @partylayer/core@0.13.0
  - @partylayer/registry-client@0.6.3
  - @partylayer/session@1.1.7

## 2.3.3

### Patch Changes

- Updated dependencies [4fb8c0f]
  - @partylayer/sdk@0.18.0

## 2.3.2

### Patch Changes

- 1435eb1: The wallet picker no longer tells a user to install a browser extension for a wallet that is never a browser extension. When a wallet is absent, the picker now routes by what the registry declares the wallet to be, not by a single dual-transport predicate: a browser-extension wallet (Send, Nightly) still shows the install prompt; a dual-transport wallet (Console) falls back to its remote transport; a mobile deep-link wallet (Cantor8) is pointed at its phone app; a remote wallet (WalletConnect) is offered a pairing surface; and an SDK, hosted-OAuth, or discovery-adapter wallet (5N Loop, Bron, Walley) shows an "app configuration" message with no install button, because its absence is not something the end user can install. A new registry entry with an unrecognized installation shape defaults to the same non-install path rather than silently falling into the install prompt. Mirrors the RainbowKit convention, where an install affordance exists only when the wallet declares a browser-extension download.
- Updated dependencies [698418e]
- Updated dependencies [1435eb1]
  - @partylayer/sdk@0.17.1

## 2.3.1

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
- Updated dependencies
  - @partylayer/sdk@0.17.0
  - @partylayer/core@0.12.1
  - @partylayer/session@1.1.6
  - @partylayer/registry-client@0.6.2

## 2.3.0

### Minor Changes

- Add typed wire shapes for CIP-0056 registry interactions, mirrored from the official token
  standard OpenAPI: disclosed contracts (TokenDisclosedContract), choice contexts
  (TokenChoiceContext), and the transfer and allocation factory shapes (TokenTransferFactory,
  TokenAllocationFactory). These describe the payloads a registry returns for a token choice,
  so an app can type them precisely instead of reaching for any.

  Also add mergeDisclosedContracts, a utility for combining the disclosed contract sets from
  several registry contexts into one, and two synchronizer consistency helpers:
  groupDisclosedContractsBySynchronizer, which buckets disclosed contracts by their
  synchronizer id, and assertSingleSynchronizer, which throws when a set spans more than one
  synchronizer so a caller cannot accidentally mix domains.

  All of these are framework free, plain types and functions with no React dependency. The
  multi-party patterns and privacy and reads guides in docs reference them.

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0
  - @partylayer/sdk@0.16.0
  - @partylayer/registry-client@0.6.1
  - @partylayer/session@1.1.5

## 2.2.1

### Patch Changes

- Corrected the published manifest. 2.2.0 was published with pnpm workspace ranges left in dependencies, which makes it uninstallable for consumers; 2.2.1 ships the identical code with real semver ranges and 2.2.0 is deprecated on the registry.

## 2.2.0

### Minor Changes

- Canton Token Standard (CIP-0056) typed surface, all Model 2 (the dApp supplies the read and submit fetchers; PartyLayer owns no ledger transport). Reads returning contract refs (each view paired with its ACS contract id): `useTokenHoldings`, `useTokenAllocations`, `useTransferInstructions`, and `useAllocationRequests`. Writes and completions: `useTransferInstruction`, `useTransferInstructionAction`, `useAllocationInstruction`, `useAllocationAction`, and `useAllocationRequestAction`. The full type family mirrors the official interfaces (`HoldingV1`, `TransferInstructionV1` including the status union with the internal workflow variant, `AllocationV1`, `AllocationInstructionV1`, and `AllocationRequestV1`), with the `Token*Ref` wrappers pairing each view with its contract id.
- Matching helpers: `tokenDecimalEquals`, `tokenTransferLegEquals`, `tokenSettlementInfoEquals`, and `allocationMatchesRequestLeg`. Framework free (no React, no TanStack), with decimal as string equality that never converts to a float, so a value like `5` matches `5.00`.
- UI primitives: `TransactionToast` and `SynchronizerSwitcher`.
- Five professional theme families (midnight, slate, teal, gold, warm), each in light and dark, WCAG AA verified, plus the `themes` catalog. All are callable with accent overrides.
- Cost helpers re-exported from core so a react only consumer building `CostPreview` props needs nothing else: `toTrafficCost`, `CostEstimation`, and `TrafficCost`.
- Renamed the transfer result status type to `TransferInstructionResultStatus` (the result outputs `pending`, `completed`, `failed`), freeing the spec view status name, and added invalidation guidance on the `partyLayerKeys` namespaced query keys (the raw key you pass is nested under the factory, so invalidate through `partyLayerKeys`).
- Validated in composition by two in-repo vertical examples, Tokenization and DvP, before this release.

## 2.1.0

### Minor Changes

- Refine the connect experience: smoother modal motion with reduced motion support, a themeable connect UI (callable light and dark themes with an accent color, corner radius, backdrop blur, and font stack, plus ready made accent presets and a dynamic light/dark option), a toggleable "Powered by PartyLayer" attribution footer with an optional disclaimer, a deterministic account avatar with an `accountStatus` option and a connected dropdown that can copy the address, and a cleaner wallet picker with accurate transport labels, wallet search, and a first time onboarding explainer.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @partylayer/core@0.11.0
  - @partylayer/registry-client@0.6.0
  - @partylayer/sdk@0.15.0
  - @partylayer/session@1.1.4

## 2.0.0

### Major Changes

- bfa30bf: v2.0: TanStack Query v5 integration and the data-hook modernization.

  @partylayer/react v2 replaces the context-based state model with TanStack Query v5 as a
  peer dependency. Consumers install @tanstack/react-query (>=5) and wrap their app in
  QueryClientProvider (in addition to PartyLayerProvider); PartyLayer does not create the
  QueryClient, mirroring the wagmi model.

  Breaking changes:
  - TanStack Query v5 is now a peer dependency and the data hooks are query/mutation
    hooks. Adding QueryClientProvider is a required setup change.
  - useSession's return type changed: it is now the reactive session hook. The previous
    SDK-layer session getter is preserved as useClientSession(). Migrate useSession() to
    useClientSession() where you used the old getter.

  Backward-compatible aliases (CantonConnectProvider, useCantonConnect) are preserved for
  one minor cycle; the canonical names are PartyLayerProvider and usePartyLayer.

  What v2 adds:
  - A /query entrypoint (@partylayer/react/query) for the TanStack query and mutation
    hooks and the useSuspenseQuery variants (useSuspenseWallets,
    useSuspenseTransactionCostEstimate, useSuspensePaidTrafficCost).
  - Server Components compatibility: the package is marked as a client boundary so it
    imports cleanly into Next.js Server Components, with both entrypoints sharing one
    provider context chunk.
  - Cookie-backed session storage for SSR hydration (createCookieStorage), alongside the
    existing createLocalStorage.
  - Optimistic updates with automatic rollback for the mutation hooks
    (optimisticMutationOptions), documented in docs/react-optimistic-updates.md.
  - New capability hooks: usePartyState (reactive party state), useDamlContract (Model 2
    contract read), and useChoice (Model 2 choice exercise), plus the CIP-0104 cost hooks
    useTransactionCostEstimate and usePaidTrafficCost and the CostPreview component.
  - CIP-0103 conformance validated against the shared conformance runner.

  Upgrade path: see the v1.x to v2.0 migration guide at docs/react-v2-migration.md, which
  maps the changes (including useSession to useClientSession) and the capability hook
  names, and marks each step as a mechanical rename or a setup change.

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0
  - @partylayer/registry-client@0.5.3
  - @partylayer/sdk@0.14.1
  - @partylayer/session@1.1.2

## 0.9.5

### Patch Changes

- Updated dependencies
  - @partylayer/sdk@0.14.0

## 0.9.4

### Patch Changes

- Updated dependencies [6f23f2e]
  - @partylayer/sdk@0.13.0

## 0.9.3

### Patch Changes

- Updated dependencies [5fdc6e8]
  - @partylayer/sdk@0.12.0

## 0.9.2

### Patch Changes

- 4f6fa01: Reactive wallet list: late-announcing wallets now appear LIVE in the picker (no manual refresh), completing the UX of the announce race fix.

  Previously the persistent accumulator CAPTURED a late `canton:announceProvider` (data layer), but `listWallets()` returned a stale one-shot snapshot and the React picker only loaded once on mount, so a wallet injecting after the modal opened never surfaced.
  - **@partylayer/sdk** (minor, additive): new `wallets:changed` event (signal-only `{ type: 'wallets:changed'; reason: 'announced' }`). When the announce accumulator gains a wallet, the client now invalidates the one-shot announce cache (the same invalidation as `refreshDiscovery`) and emits a **debounced** (~50ms, coalesces a burst into one) `wallets:changed`. The authoritative read stays `listWallets()` (which does registry-merge + gating + filtering), mirroring EIP-6963/mipd. `warmPlans` (popup gesture-sync) is a disjoint cache and is untouched; `listWallets()`/`refreshDiscovery()` signatures are unchanged; zero announces → no emit (byte-identical idle); the debounce timer + listener are torn down in `destroy()`.
  - **@partylayer/react** (patch): `PartyLayerProvider` subscribes to `wallets:changed` and re-lists → `useWallets()` re-renders with the new wallet automatically. `useWallets()`'s signature is unchanged (still a pure context read); the one-shot mount load is preserved; SSR-safe (subscription inside the browser-only effect).

- Updated dependencies [4f6fa01]
  - @partylayer/sdk@0.11.0

## 0.9.1

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/sdk@0.10.0
  - @partylayer/registry-client@0.5.1
  - @partylayer/session@1.0.4

## 0.9.0

### Minor Changes

- 3285ed8: `PartyLayerKit`'s `adapters` prop now also accepts an `OfficialAdapterFactory` (`{ providerId, create(host) }`). The SDK resolves the host from the wallet's registry entry `networkHosts[network]`, so an app sets `<PartyLayerKit network="mainnet">` and never hardcodes a wallet URL. The same source picks the right host across devnet/testnet/mainnet. The pre-constructed `OfficialProviderAdapter` instance form is unchanged.

### Patch Changes

- Updated dependencies [3285ed8]
- Updated dependencies [3285ed8]
- Updated dependencies [3285ed8]
  - @partylayer/registry-client@0.5.0
  - @partylayer/sdk@0.9.0
  - @partylayer/session@1.0.3

## 0.8.0

### Minor Changes

- adaff8e: `PartyLayerKit`'s `adapters` prop now also accepts an official `@canton-network` ProviderAdapter (`OfficialProviderAdapter`, e.g. `new WalleyAdapter({ host })`). The SDK auto-bridges it via `GenericDiscoveryAdapter`, so apps can offer popup/remote wallets (like Walley) without a wallet-specific package and without a cast.

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [6efe375]
- Updated dependencies [4c53396]
- Updated dependencies [adaff8e]
- Updated dependencies [adaff8e]
  - @partylayer/registry-client@0.4.0
  - @partylayer/sdk@0.8.0
  - @partylayer/session@1.0.2

## 0.7.0

### Minor Changes

- 88006e3: Reactive session hooks + demo wiring.
  - NEW `useSession()`: reactive `SessionState` + bound actions
    (`connect`/`disconnect`/`restore`) + the narrowed `on(event, handler)` for
    resilience/sync events. Backed by `@partylayer/session` via context. SSR-safe.
  - `useAccountEffect` gains `onPartyChanged({ previous, current })` (the
    `party:changed` switch event).
  - `PartyLayerProvider`/`PartyLayerKit` gain `sessionOptions?: Partial<SessionStoreOptions>`
    (forward reconnect/expiry/broadcast/persistSnapshot/storage to the store).
  - apps/demo (private) adopts the session layer on the apex: encrypted IndexedDB
    persistence + persistSnapshot + default reconnect + multi-tab + a live
    `<SessionIndicator>`.

  ⚠️ BREAKING: `useSession`'s return type changed from the SDK-layer session
  getter (`Session | null`) to `UseSessionReturn` (reactive state + actions). The
  legacy getter is preserved VERBATIM as **`useClientSession()`**.
  Migration: `useSession()` → `useClientSession()`.

- 767b694: Adopt the session 1.0 secure-by-default storage.

  `PartyLayerProvider`/`PartyLayerKit` no longer pin a plain `localStorage` marker
  as the default session storage. With no `sessionOptions.storage`, the provider
  now inherits the `@partylayer/session` default: encrypted IndexedDB snapshots
  where supported, in-memory otherwise.

  Behavior change: default session persistence moves from an unencrypted
  plain-`localStorage` marker to encrypted IndexedDB snapshots. On mount under the
  default storage, the provider makes a best-effort removal of the stale pre-1.0
  `localStorage` marker. Apps that explicitly pass `sessionOptions.storage` (e.g.
  `createLocalStorage()` or `createMemoryStorage()`) are unaffected.

### Patch Changes

- Updated dependencies [60d2205]
- Updated dependencies [ae3e889]
- Updated dependencies [63a9ac5]
- Updated dependencies [767b694]
  - @partylayer/session@1.0.0

## 0.6.1

### Patch Changes

- Updated dependencies [27e5b68]
- Updated dependencies [76972de]
  - @partylayer/sdk@0.7.0

## 0.6.0

### Minor Changes

- b340c67: feat(react): optional `walletOrder` on PartyLayerKit/WalletModal to control connect-modal wallet order

  New OPTIONAL `walletOrder?: readonly string[]` prop on both `WalletModal` and
  `PartyLayerKit` (threaded via context, mirroring `walletIcons`). When provided,
  the modal sorts wallets WITHIN the existing CIP-0103 Native / Available sections
  by the given id order (case-insensitive, `cip0103:` prefix stripped; unlisted
  wallets fall to the end), preserving the section structure. When omitted, the
  discovered order is unchanged. Fully backward-compatible. RainbowKit `wallets`
  parity.

### Patch Changes

- 2c4c10c: feat(react): surface a network-mismatch state + switch-network message in the connect modal

  Adds a `network-mismatch` modal view: on a 'guard'/'off' connect that flags
  `session.networkMismatch`, the modal shows "Your wallet is on X, this app
  requires Y: switch and reconnect" with Reconnect / All Wallets actions. The
  'strict' path (NetworkMismatchError) is handled by the existing error view via a
  new `getErrorMessage` case. No new public props.

- Updated dependencies [2c4c10c]
  - @partylayer/sdk@0.6.0
  - @partylayer/registry-client@0.3.3
  - @partylayer/session@0.2.1

## 0.5.0

### Minor Changes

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

- c1d4763: `WalletModal`'s `onConnect` prop is now **optional** (`onConnect?: (sessionId:
string) => void`). A connect modal shouldn't require a connect callback. It
  already self-closes via `onClose` on success, and the session is observable via
  `useSession()` / `useAccount()`. The success path now calls it conditionally
  (`onConnect?.(session.sessionId)`). Backward-compatible widening (existing
  callers passing `onConnect` are unaffected); the documented minimal
  `<WalletModal isOpen onClose />` snippet now compiles. README reference updated
  to the real signature (`(sessionId: string) => void`).
- Updated dependencies [8532f3d]
- Updated dependencies [c18a275]
- Updated dependencies [53b1714]
  - @partylayer/sdk@0.5.0
  - @partylayer/session@0.2.0
  - @partylayer/registry-client@0.3.2

## 0.4.5

### Patch Changes

- Repair the transitive `@partylayer/core` dependency reference.

  `0.4.4` itself does not directly import any new core symbols, but it
  depends transitively on the broken `sdk@0.4.0` and `registry-client@0.3.0`.
  Republishing ensures workspace dependency resolution points to the fixed
  versions.

- Updated dependencies
- Updated dependencies
  - @partylayer/registry-client@0.3.1
  - @partylayer/sdk@0.4.1

## 0.4.4

### Patch Changes

- 7770870: Registry-driven detection and adapter-aware picker readiness.

  `@partylayer/core` and `@partylayer/registry-client` introduce a multi-signal `providerDetection` schema on `RegistryWalletEntry`. Registry entries can declare a transport plus an ordered list of matcher rules (`domain`, `exact`, `prefix`) over the live CIP-0103 `status` shape: `kernel.url`, `kernel.userUrl`, `kernel.id`. This lets new CIP-0103 wallets be added to the ecosystem through a registry JSON update without an SDK code change, and lets the SDK identify a wallet by stable signals (vendor domain) when the per-install identity field (`kernel.id`) varies. The matcher engine is OR-combined, case-insensitive on domains, case-sensitive on exact values, and short-circuits on first match. 33 unit tests cover the matcher semantics.

  The registry-client schema also gains an optional `RegistryWalletEntry.beta?: boolean` flag and a `RegistryWalletEntry.cip0103?: { native, evidence, since }` marker. The picker UI uses `cip0103.native` to surface CIP-0103-native wallets in a dedicated section regardless of install state. The optional `beta` flag, when present on any entry, propagates through `WalletInfo.metadata.beta = 'true'` so UIs can render a "Beta" badge generically.

  `@partylayer/sdk` re-exports the detection helpers (`isCip0103Native`, `Cip0103Support`, `ProviderDetection`, `matchesProviderDetection`) and adds `getAdapter(walletId)` for adapter-aware UI integrations that need to probe `detectInstalled()` directly. The `tsup` external list grew to externalise all built-in adapter packages: the bundled SDK dist drops from ~80 KB ESM to ~30 KB ESM with no public API change.

  `@partylayer/react` renders the optional Beta badge in the wallet picker modal from `WalletInfo.metadata.beta`. The picker also adds an adapter-aware NATIVE readiness probe: when an adapter implements `detectInstalled()`, the picker reflects its result rather than guessing from a static install hint.

- Updated dependencies [7770870]
  - @partylayer/sdk@0.4.0
  - @partylayer/registry-client@0.3.0

## 0.2.8

### Patch Changes

- fix: resolve workspace:\* protocol in published packages and add ledgerApi support
- Updated dependencies
  - @partylayer/sdk@0.2.8
  - @partylayer/registry-client@0.2.6

## 0.2.6

### Patch Changes

- Update repository URLs and metadata for public release. Add README documentation for all packages.
- Updated dependencies
  - @partylayer/sdk@0.2.6
  - @partylayer/registry-client@0.2.4

## 0.2.4

### Patch Changes

- Updated dependencies
  - @partylayer/sdk@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies
  - @partylayer/sdk@0.2.3

## 0.2.2

### Patch Changes

- Update GitHub repository URLs to cayvox/CantonConnect
- Updated dependencies
  - @partylayer/sdk@0.2.2
  - @partylayer/registry-client@0.2.2

## 0.2.1

### Patch Changes

- Add comprehensive README documentation for npm package pages
- Updated dependencies
  - @partylayer/sdk@0.2.1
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
  - @partylayer/registry-client@0.2.0
  - @partylayer/sdk@0.2.0
