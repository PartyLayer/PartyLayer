---
'@partylayer/provider': minor
---

`toPartyLayerError` takes an optional `{ method }`. A `-32002` error without `data.originalCode` from `prepareExecute`, `prepareExecuteAndWait`, or an unknown method now maps to `SUBMISSION_OUTCOME_UNKNOWN` (a `SubmissionOutcomeUnknownError`) instead of the definite `WALLET_NOT_INSTALLED`: CIP-0103 wallets use `-32002` when a submission's outcome is unconfirmed, so it may still commit and must not be sent again. Other methods keep the previous mapping. Pass the request's method to get it. For the same methods, a bare `-32000` now maps to `SUBMISSION_OUTCOME_UNKNOWN` instead of the retryable `TIMEOUT`, and a bare `-32003` maps to a definite `TRANSPORT_ERROR` with `details.transactionStatus: 'failed'` (the same error the forward map sends out as `-32003`) instead of `USER_REJECTED`.
