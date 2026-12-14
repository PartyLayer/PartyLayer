---
'@partylayer/react': patch
'@partylayer/vue': patch
---

The unknown-outcome message no longer suggests sending the transaction again. `TransactionToast`, the transaction history and the submit-deadline error now say "Transaction outcome unknown: it may still go through. Check its status in the wallet or on the ledger." (translated in every bundled locale). No action ever resends an unknown outcome; the wording now matches. The React README also documents that tabs are not kept in step unless `sessionOptions.broadcast` is on.
