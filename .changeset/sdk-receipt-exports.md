---
'@partylayer/sdk': minor
---

`@partylayer/sdk` re-exports `PopupBlockedError`, `SubmissionOutcomeUnknownError`, `normalizeWalletReceipt`, `assertReceiptCorrelation`, `isCantonUpdateId` and the `NormalizedTxReceipt` / `WalletReceiptOptions` types from core, so an application that imports only the SDK can recognize these outcomes and read receipts with the adapters' contract.
