---
"@partylayer/sdk": patch
---

`client.requestTransfer` now applies the receipt contract to the wallet's answer. Only a Canton update id (`1220…`) counts as a committed transfer: a transfer reported executed without one, and a wallet error with no verdict of its own after the request was sent, reject with SUBMISSION_OUTCOME_UNKNOWN instead of TRANSPORT_ERROR, so the app checks the ledger rather than offering a resend. A definite failure now emits exactly one terminal `tx:status` (`failed`, or `rejected` for a user refusal).
