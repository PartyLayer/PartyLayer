---
'@partylayer/sdk': minor
---

`WalletTransactionReference.beginExclusive` takes the ledger end read with `readLedgerEnd()` before submitting. `confirmTransaction()` requires the transaction's offset to be greater than it, and event correlation (`verifyEvents`) now needs it, so an update id from an earlier identical transfer can no longer confirm a new one. `resolveCommand()` reports `failed` only for rejections that prove the command did not commit (INVALID_ARGUMENT, NOT_FOUND, PERMISSION_DENIED, FAILED_PRECONDITION); ALREADY_EXISTS, ABORTED and any other code leave the outcome `unknown`.
