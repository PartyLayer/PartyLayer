---
'@partylayer/sdk': patch
---

`client.disconnect()` now ends a submission or signing request that is still waiting on an announced browser extension, instead of leaving the call pending forever. The submission rejects with SUBMISSION_OUTCOME_UNKNOWN, never as failed, because the extension already had it and may still execute it.
