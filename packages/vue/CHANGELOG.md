# @partylayer/vue

## 2.1.4

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/session@1.1.16
  - @partylayer/core@0.21.0

## 2.1.3

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0
  - @partylayer/session@1.1.15

## 2.1.2

### Patch Changes

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0
  - @partylayer/session@1.1.14

## 2.1.1

### Patch Changes

- 0098f63: README fixes: relative links that returned 404 on npmjs.com are absolute. The React Native README now says it covers 4.x and explains the 3.0 and 4.0 majors (they follow the `@partylayer/sdk` peer range).

## 2.1.0

### Minor Changes

- d1bab70: `TransactionToast` no longer shows an unknown outcome as "Transaction failed". It has a new `unknown` status, and an `error` whose code is SUBMISSION_OUTCOME_UNKNOWN is shown as "Transaction outcome unknown. Check the wallet or ledger before submitting again.", the same wording as the React kit, so a submission that may still commit does not invite a resend.

### Patch Changes

- 8f4e619: `useAccountEffect` fires `onDisconnect` for wallet A and then `onConnect` for wallet B again when the user switches wallets. Since the session store stays `connected` through a switch, the hooks had no status change to react to, so per-account work (sign-in, data loads) never ran for the new wallet, and nothing fired at all when both wallets used the same party. The session store now emits `session:switched { previous, current }` once the new wallet's accounts are applied, and the React, Vue and React Native hooks use it.
- f95ece9: Vue `useChoice` never retries an exercise, whatever the query client's mutation `retry` default, matching React: a lost response can follow a ledger write. React `useSignMessage` no longer retries either, so a refusal does not reopen the wallet prompt.
- b10757a: `TransactionToast` (React and Vue) no longer shows "Transaction failed" for a timeout, transport, session or internal error: those prove nothing about the ledger, so the toast shows the unknown outcome and asks the user to check before sending again. Core exports the classifier it uses, `submissionErrorOutcome(error)`, which returns `rejected`, `failed` (proven not committed) or `unknown`.
- dd4bd97: The unknown-outcome message no longer suggests sending the transaction again. `TransactionToast`, the transaction history and the submit-deadline error now say "Transaction outcome unknown: it may still go through. Check its status in the wallet or on the ledger." (translated in every bundled locale). No action ever resends an unknown outcome; the wording now matches. The React README also documents that tabs are not kept in step unless `sessionOptions.broadcast` is on.
- 038475d: Stores that `provideSessionStore` or `createPartyLayerSession` build from a provider now subscribe to it only in `init()`, which runs on the client. Before, every server-rendered request (for example in Nuxt) left a live store and three listeners on a shared provider. `useAccountEffect` set up while a session is already connected no longer fires `onConnect` when the network or error state later changes. The docs now say how to swap clients: key the providing component on the client.
- dd4bd97: The README now shows the whole setup: the install command (`@partylayer/vue @partylayer/sdk @partylayer/session @tanstack/vue-query`), a provider from `createPartyLayer().asProvider()`, and a wallet picker that lists `client.listWallets()` and connects the chosen `walletId`. It also states that `connect()` never rejects: a failed connection is recorded in `lastError`.
- Updated dependencies [8f4e619]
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
- Updated dependencies [dd4bd97]
- Updated dependencies [f7f3b56]
- Updated dependencies [54d8274]
- Updated dependencies [4390a53]
- Updated dependencies [bcb50f5]
- Updated dependencies [7a44e16]
- Updated dependencies [dd4bd97]
- Updated dependencies [9ec83a5]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [8a78056]
  - @partylayer/session@1.1.13
  - @partylayer/core@0.18.0

## 2.0.4

### Patch Changes

- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [b2afa50]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0
  - @partylayer/session@1.1.12

## 2.0.3

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0
  - @partylayer/session@1.1.11

## 2.0.2

### Patch Changes

- ea0de53: Describe Canton Network wallet integration, CIP-0103 support and framework-specific entry points in npm metadata. Link packages to the relevant setup guides and improve discovery with relevant keywords. Runtime APIs and wallet capability contracts are unchanged.

## 2.0.1

### Patch Changes

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0
  - @partylayer/session@1.1.9

## 2.0.0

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
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0
  - @partylayer/session@1.1.8

## 1.0.4

### Patch Changes

- Updated dependencies [4309023]
  - @partylayer/core@0.13.0
  - @partylayer/session@1.1.7

## 1.0.3

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1
  - @partylayer/session@1.1.6

## 1.0.2

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0
  - @partylayer/session@1.1.5

## 1.0.1

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.11.0
  - @partylayer/session@1.1.4

## 1.0.0

### Major Changes

- 48a98e0: v1.0: the first stable release of the Vue 3 bindings.

  @partylayer/vue v1.0 provides Vue 3 composables and components for PartyLayer, with API
  parity to @partylayer/react. It mirrors React's reactive cache model using TanStack
  vue-query (a peer dependency), so the two packages share the same query/mutation patterns
  and cache keys.

  What v1.0 includes:
  - Reactive session state composables: useSession, useAccount, and usePartyState (each
    field a ComputedRef), plus useAccountEffect for session-transition side effects.
  - CIP-0104 cost composables: useTransactionCostEstimate (pre-submission) and
    usePaidTrafficCost (post-execution), both Model 2 (the dApp supplies the fetcher).
  - DAML read and write composables: useDamlContract (Model 2 read, generic and
    schema-agnostic) and useChoice (Model 2 write).
  - Presentational components: CostPreview (CIP-0104), PartyAvatar, SynchronizerSwitcher,
    and TransactionToast.
  - Suspense-ready query composables (the useQuery suspense function, used in an async
    setup inside Suspense).
  - An optional Pinia integration on the @partylayer/vue/pinia subpath (pinia is an
    optional peer dependency).
  - Nuxt 3 SSR support: the package is SSR-safe, with server-side fetching of query data
    via onServerPrefetch and the suspense function plus dehydrate and hydrate.
  - CIP-0103 conformance validated against the shared conformance runner.

  The session bindings (provide-inject and the composables) remain the default; the
  QueryClient is supplied by the consumer via VueQueryPlugin, the Vue analog of React's
  QueryClientProvider. See the package README and the docs/vue-suspense, docs/vue-pinia,
  and docs/vue-nuxt-ssr guides.

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0
  - @partylayer/session@1.1.2

## 0.1.4

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0
  - @partylayer/session@1.1.1

## 0.1.3

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0
  - @partylayer/session@1.0.4

## 0.1.2

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0
  - @partylayer/session@1.0.3

## 0.1.1

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0
  - @partylayer/session@1.0.2

## 0.1.0

### Minor Changes

- 55310e7: New package: Vue 3 composables for PartyLayer sessions.

  Thin reactive bindings over `@partylayer/session`, mirroring `@partylayer/react`:
  - `useSession()`: reactive session state (`status`/`account`/`accounts`/
    `networkId`/`lastError` + `isConnected`/`isConnecting`/`isReconnecting`/
    `isDisconnected`) and actions (`connect`/`disconnect`/`restore`/`on`), returned
    as Vue refs (destructuring keeps reactivity).
  - `useAccount()`: reactive `{ party, address, account, accounts, status,
networkId, chain, … }`.
  - `useAccountEffect({ onConnect, onDisconnect, onPartyChanged })`: transition
    side-effects, auto-cleaned on scope teardown.
  - `provideSessionStore(config)` + a thin `createPartyLayerSession()` plugin over
    the same provide. Accepts a pre-built store or `{ provider } & options`; when
    built from config the layer owns the lifecycle (client-only `init()`,
    `destroy()` on teardown), a pre-built store is left to the caller. SSR-safe.

### Patch Changes

- Updated dependencies [60d2205]
- Updated dependencies [ae3e889]
- Updated dependencies [63a9ac5]
- Updated dependencies [767b694]
  - @partylayer/session@1.0.0
