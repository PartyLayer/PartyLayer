---
'@partylayer/adapter-console': patch
---

`ConsoleAdapter.requestTransfer` now reports a transfer the wallet approved but that cannot be tied to a Canton update id as `SUBMISSION_OUTCOME_UNKNOWN` instead of `TRANSPORT_ERROR`: when the wallet reports no command id, reports no execution in time, or reports execution without a `1220…` update id. Such a transfer may have committed and must not be resent. A reported update id that is not a Canton update id is no longer returned as one.
