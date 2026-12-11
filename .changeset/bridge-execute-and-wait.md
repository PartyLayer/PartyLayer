---
'@partylayer/provider': minor
---

The provider bridge supports `prepareExecuteAndWait`: it submits once and returns the executed transaction when the wallet reports a ledger update id, otherwise it throws `SUBMISSION_OUTCOME_UNKNOWN` and never resubmits. `session:expired` now produces a disconnected `statusChanged`, and a wallet that reports a different command id no longer causes a second `failed` event.
