---
'@partylayer/sdk': patch
---

A submit error whose details say nothing was submitted (`submitted: false`) stays a definite failure instead of becoming `SUBMISSION_OUTCOME_UNKNOWN`, so an app does not block on a command that provably never reached the wallet.
