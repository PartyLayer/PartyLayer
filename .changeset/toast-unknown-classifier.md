---
"@partylayer/core": patch
"@partylayer/react": patch
"@partylayer/vue": patch
---

`TransactionToast` (React and Vue) no longer shows "Transaction failed" for a timeout, transport, session or internal error: those prove nothing about the ledger, so the toast shows the unknown outcome and asks the user to check before sending again. Core exports the classifier it uses, `submissionErrorOutcome(error)`, which returns `rejected`, `failed` (proven not committed) or `unknown`.
