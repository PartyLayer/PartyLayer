---
"@partylayer/provider": patch
---

`toPartyLayerError` maps a bare -32603 or 4900 answering `prepareExecute` / `prepareExecuteAndWait` to `SUBMISSION_OUTCOME_UNKNOWN`, as the SDK's own submit paths do, instead of `INTERNAL_ERROR` / `SESSION_EXPIRED`.
