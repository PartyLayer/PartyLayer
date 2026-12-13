---
"@partylayer/vue": minor
---

`TransactionToast` no longer shows an unknown outcome as "Transaction failed". It has a new `unknown` status, and an `error` whose code is SUBMISSION_OUTCOME_UNKNOWN is shown as "Transaction outcome unknown. Check the wallet or ledger before submitting again.", the same wording as the React kit, so a submission that may still commit does not invite a resend.
