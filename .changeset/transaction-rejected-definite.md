---
'@partylayer/sdk': patch
---

A CIP-0103 `-32003` (transaction rejected) from a discovery or announce wallet is now a definite failure (`TRANSPORT_ERROR` with `details.transactionStatus: 'failed'`, and `tx:status` `failed`) instead of `SUBMISSION_OUTCOME_UNKNOWN`, so an app can return the user to review. Other server errors, including `-32000` and `-32603`, still mean the outcome is unknown.
