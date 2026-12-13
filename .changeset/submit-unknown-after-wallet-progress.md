---
"@partylayer/sdk": patch
---

`client.submitTransaction` and `asProvider()` no longer report a definite failure for a transaction that may have committed:

- When the wallet pushed `committed` with a Canton update id for the command and the call then fails (a refusal or -32003), the error is `SUBMISSION_OUTCOME_UNKNOWN` with that `updateId`, and the pushed `committed` stays the only terminal `tx:status`.
- When the wallet pushed `signed` for the command and then refuses (4001), loses the session (4100) or disconnects (4900), the error is `SUBMISSION_OUTCOME_UNKNOWN` instead of `USER_REJECTED`, `SESSION_EXPIRED` or `TRANSPORT_ERROR`. The wallet's own -32003 stays a definite failure.
- A network drop, timeout, disconnect or internal error after the request reached the wallet is `SUBMISSION_OUTCOME_UNKNOWN` (-32002 on `asProvider()`), as `requestTransfer` already reported it, instead of `TRANSPORT_ERROR`/`TIMEOUT` (-32603/-32000). Definite wallet answers (invalid params, unsupported method, refusal before signing) are unchanged.
