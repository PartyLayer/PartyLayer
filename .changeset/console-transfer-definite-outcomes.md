---
'@partylayer/adapter-console': patch
---

`ConsoleAdapter.requestTransfer` reports Console's definite answers as definite again, so the client no longer turns them into `SUBMISSION_OUTCOME_UNKNOWN`. A transfer the user declines (the wallet answers `status: false` and signs nothing) rejects with `USER_REJECTED` and `submitted: false`. A failure the wallet reports for the command this call signed rejects with `TRANSPORT_ERROR` carrying `transactionStatus: 'failed'` and the command id, and emits one `tx:status` `failed`. A failure that can only be matched by command id, not by this call's signature, and a missing answer stay `SUBMISSION_OUTCOME_UNKNOWN`: they may belong to another attempt or the transfer may still have been sent.
