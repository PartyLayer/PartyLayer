---
"@partylayer/adapter-console": patch
---

`ConsoleAdapter.submitTransaction` reports an answer that does not prove the outcome as `SUBMISSION_OUTCOME_UNKNOWN` instead of a definite `TRANSPORT_ERROR` or `WALLET_REFUSED`: a `status: false` or missing acknowledgement, a network drop, or an error whose text reads like a refusal, once the commands reached the wallet. Only the wallet's explicit 4001 stays a definite refusal.
