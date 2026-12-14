---
'@partylayer/sdk': patch
---

A commit the wallet pushed (with a Canton update id) now wins over any later error also for a request without a command id and for `requestTransfer`, where the wallet chooses the id. A -32003 or a refusal after it is `SUBMISSION_OUTCOME_UNKNOWN` with `reason: 'wallet_reported_commit'` and the pushed `commandId` and `updateId`, instead of a definite failure next to the pushed `committed` status.
