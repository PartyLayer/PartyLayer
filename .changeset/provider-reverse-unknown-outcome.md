---
'@partylayer/provider': minor
---

`toPartyLayerError` takes an optional `{ method }`. A `-32002` error without `data.originalCode` from `prepareExecute`, `prepareExecuteAndWait`, or an unknown method now maps to `SUBMISSION_OUTCOME_UNKNOWN` (a `SubmissionOutcomeUnknownError`) instead of the definite `WALLET_NOT_INSTALLED`: CIP-0103 wallets use `-32002` when a submission's outcome is unconfirmed, so it may still commit and must not be sent again. Other methods keep the previous mapping. Pass the request's method to get it.
