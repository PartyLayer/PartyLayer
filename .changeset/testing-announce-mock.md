---
"@partylayer/testing": patch
---

The mock wallet now plugs into `PartyLayerKit` and `createPartyLayer()` with no adapter code. `announceMockWallet(config?)` installs it as an in-page wallet that announces itself over CIP-0103 discovery and answers over the extension channel; the picker lists it as **Mock Wallet** (`browser:ext:mock`), with `ledgerApi`. `mockWalletInjectionScript()` now installs the same announcing wallet for a Playwright `addInitScript`, so it appears in the picker too.

The mock models outcomes an app must handle:
- by default a submission commits with a well-formed Canton update id (`1220…`, see `mockUpdateId(commandId)`), so `submitTransaction` resolves with `updateId` and a flow reaches `confirmed`;
- `submitTransaction: 'userRejected'` is raised at the wallet's approval, before signing, so the app sees a definite `USER_REJECTED`;
- new `ledgerRejected` (`-32003`, `TRANSACTION_REJECTED`) and `outcomeUnknown` (`-32002`, `SUBMISSION_OUTCOME_UNKNOWN`) scenarios;
- `insufficientTraffic` is now a `-32003` naming traffic, so it surfaces as `INSUFFICIENT_TRAFFIC`.

The README's scenario table says what the SDK reports for each scenario. `createSessionHarness({ advanceTimers })` accepts `vi.advanceTimersByTimeAsync` directly under strict TypeScript.
