---
'@partylayer/sdk': patch
---

Walley: when the session expires, the app is told the wallet disconnected, at expiry or on the next request. A transaction tried after expiry fails with code 4100 and `details.submitted: false` (nothing was sent) instead of `SUBMISSION_OUTCOME_UNKNOWN`.
