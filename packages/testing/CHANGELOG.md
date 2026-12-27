# @partylayer/testing

## 1.2.2

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/session@1.1.16
  - @partylayer/provider@0.8.2
  - @partylayer/core@0.21.0

## 1.2.1

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0
  - @partylayer/provider@0.8.1
  - @partylayer/session@1.1.15

## 1.2.0

### Minor Changes

- a2530d6: The CIP-0103 conformance runner now checks what the standard defines, and the test wallets answer as a real CIP-0103 wallet does.
  - `@partylayer/conformance-runner`: every result and event payload is validated against the CIP-0103 OpenRPC definition (`openrpc-dapp-api.json` 0.5.0, vendored with its source commit). A method that needs a session must answer 4100 or 4900 before connecting, and an unknown method 4200 or -32601. The transaction lifecycle runs only with `options.prepareExecuteParams`, a command the wallet can execute; without one it is reported as skipped, never as passed. `signed` is no longer required. The report adds `skipped` and `openRpcVersion`. Breaking for callers that relied on the lifecycle passing without a command: pass `prepareExecuteParams`.
  - `@partylayer/testing`: `announceMockWallet` and `mockWalletInjectionScript` answer `SPLICE_WALLET_EXT_READY` with `SPLICE_WALLET_EXT_ACK`, so the reference `@canton-network/dapp-sdk` lists them as it lists a real extension. `mockWalletInjectionScript` returns `{ signature }`, the full `ConnectResult`, the parsed Ledger API body, 4100 before connecting and -32602 for a `prepareExecute` without `commands`.
  - `@partylayer/provider`: the bridge refuses a `prepareExecute` without a `commands` array with -32602, before anything is signed or sent.
  - `@partylayer/sdk`: when a wallet ends the session itself, `asProvider()` reports the wallet's own disconnected `statusChanged`, as the reference SDK does.

### Patch Changes

- Updated dependencies [a2530d6]
- Updated dependencies [973b6db]
  - @partylayer/provider@0.8.0
  - @partylayer/core@0.19.0
  - @partylayer/session@1.1.14

## 1.1.15

### Patch Changes

- 4eb13f8: `mockWalletInjectionScript()` takes `connected`, `persist` and `scenarios` options. `persist: true` keeps the mock's connection across reloads and tabs of the origin, as an extension does, so a reload or second-tab restore test works; `scenarios` fails chosen methods (`connect`, `disconnect`, `signMessage`, `submitTransaction`, `ledgerApi`) with a preset such as `'userRejected'` or `'outcomeUnknown'`.
- Updated dependencies [0098f63]
  - @partylayer/provider@0.7.2

## 1.1.14

### Patch Changes

- The announced mock wallet answers only requests posted by the page itself (its own origin, or the empty origin jsdom uses).
- a06116a: The mock wallet now plugs into `PartyLayerKit` and `createPartyLayer()` with no adapter code. `announceMockWallet(config?)` installs it as an in-page wallet that announces itself over CIP-0103 discovery and answers over the extension channel; the picker lists it as **Mock Wallet** (`browser:ext:mock`), with `ledgerApi`. `mockWalletInjectionScript()` now installs the same announcing wallet for a Playwright `addInitScript`, so it appears in the picker too.

  The mock models outcomes an app must handle:
  - by default a submission commits with a well-formed Canton update id (`1220…`, see `mockUpdateId(commandId)`), so `submitTransaction` resolves with `updateId` and a flow reaches `confirmed`;
  - `submitTransaction: 'userRejected'` is raised at the wallet's approval, before signing, so the app sees a definite `USER_REJECTED`;
  - new `ledgerRejected` (`-32003`, `TRANSACTION_REJECTED`) and `outcomeUnknown` (`-32002`, `SUBMISSION_OUTCOME_UNKNOWN`) scenarios;
  - `insufficientTraffic` is now a `-32003` naming traffic, so it surfaces as `INSUFFICIENT_TRAFFIC`.

  The README's scenario table says what the SDK reports for each scenario. `createSessionHarness({ advanceTimers })` accepts `vi.advanceTimersByTimeAsync` directly under strict TypeScript.

- Updated dependencies [8f4e619]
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
- Updated dependencies [dd4bd97]
- Updated dependencies [f7f3b56]
- Updated dependencies [54d8274]
- Updated dependencies [4390a53]
- Updated dependencies [bcb50f5]
- Updated dependencies [7a44e16]
- Updated dependencies [dd4bd97]
- Updated dependencies [952f878]
- Updated dependencies [9ec83a5]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [0ac3527]
- Updated dependencies [8a78056]
  - @partylayer/session@1.1.13
  - @partylayer/provider@0.7.1
  - @partylayer/core@0.18.0

## 1.1.13

### Patch Changes

- Updated dependencies [b2afa50]
- Updated dependencies [fb850b6]
- Updated dependencies [1bdfc91]
- Updated dependencies [2049393]
- Updated dependencies [4f778a4]
- Updated dependencies [16c83aa]
- Updated dependencies [2c5381a]
- Updated dependencies [b2afa50]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/provider@0.7.0
  - @partylayer/core@0.17.0
  - @partylayer/session@1.1.12

## 1.1.12

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0
  - @partylayer/provider@0.6.2
  - @partylayer/session@1.1.11

## 1.1.11

### Patch Changes

- Give the offline client explicit mock signature and ledger-offset evidence.
  Keep timeout outcomes unknown instead of labeling them transaction rejection:
  `transactionTimeout` now uses -32603 with timeout data, replacing its incorrect
  -32003 code. Update offline examples for session validation before submission.

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0
  - @partylayer/provider@0.6.1
  - @partylayer/session@1.1.9

## 1.1.10

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0
  - @partylayer/provider@0.6.0
  - @partylayer/session@1.1.8

## 1.1.9

### Patch Changes

- Updated dependencies [f7ee857]
- Updated dependencies [4309023]
- Updated dependencies [4309023]
  - @partylayer/provider@0.5.2
  - @partylayer/core@0.13.0
  - @partylayer/session@1.1.7

## 1.1.8

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1
  - @partylayer/provider@0.5.1
  - @partylayer/session@1.1.6

## 1.1.7

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0
  - @partylayer/provider@0.5.0
  - @partylayer/session@1.1.5

## 1.1.6

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @partylayer/core@0.11.0
  - @partylayer/provider@0.4.0
  - @partylayer/session@1.1.4

## 1.1.5

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0
  - @partylayer/provider@0.3.2
  - @partylayer/session@1.1.2

## 1.1.4

### Patch Changes

- Updated dependencies [a3f2ea4]
  - @partylayer/provider@0.3.0

## 1.1.3

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0
  - @partylayer/provider@0.2.6
  - @partylayer/session@1.1.1

## 1.1.2

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0
  - @partylayer/provider@0.2.5
  - @partylayer/session@1.0.4

## 1.1.1

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0
  - @partylayer/provider@0.2.4
  - @partylayer/session@1.0.3

## 1.1.0

### Minor Changes

- adaff8e: Add `sessionDataDbName(origin)`: the origin-bound IndexedDB name for the encrypted session DATA (ciphertext envelope) store, counterpart to `sessionKeyDbName`. Lets an E2E assert BOTH encrypted stores (the AES key and the encrypted snapshot) materialized after a connect.

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0
  - @partylayer/provider@0.2.3
  - @partylayer/session@1.0.2

## 1.0.0

### Major Changes

- dd805a0: 1.0: offline test foundation, published.

  `@partylayer/testing` becomes a public, stable package providing everything
  needed to test PartyLayer integrations with no DevNet or live wallet:
  - **Mock CIP-0103 provider** with configurable per-method failure scenarios
    (connect rejection, insufficient traffic, synchronizer error, transaction
    timeout), conformant by construction.
  - **Transaction lifecycle simulation** with controllable phase transitions
    (`isPreparing → isSubmitting → isConfirming → isFinalized`, plus failure).
  - **Session-lifecycle harness** (`createSessionHarness`) driving the real
    `@partylayer/session` store: forced expiry (via the store's real timer),
    party-switch, transient-disconnect/reconnect, and multi-tab disconnect
    propagation. Never synthetic event shortcuts.
  - **Offline composition** (`createOfflineHarness`) wiring a mock wallet to a real
    session store.
  - **TanStack Query utilities** at the `@partylayer/testing/query` subpath
    (cache assertions, invalidation, optimistic rollback, query-inclusive harness);
    `@tanstack/query-core` is an optional peer so the main entry stays
    dependency-free.
  - **Browser/e2e primitives** (framework-agnostic script strings) for a real-browser
    Playwright persistence smoke.

## 0.1.2

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
- Updated dependencies [9642aee]
  - @partylayer/core@0.5.0
  - @partylayer/provider@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [42c862d]
- Updated dependencies [c18a275]
- Updated dependencies [53b1714]
  - @partylayer/provider@0.2.0
  - @partylayer/core@0.4.0
