---
'@partylayer/sdk': patch
---

Hosted popup wallets (the OneSwap profile) no longer give up on a sign-in after 60 seconds. A connect now waits until the client's own `connect` deadline or cancellation ends it, and the window is then closed, so a slow sign-in (a passkey, an email code) connects instead of being dropped. When a request deadline passes, the approval window is closed, so nothing can be approved there after the app was told the request ended, and the error names the deadline that fired. A transaction cut off by its deadline is still `SUBMISSION_OUTCOME_UNKNOWN`: confirm it on the ledger and do not resubmit.
