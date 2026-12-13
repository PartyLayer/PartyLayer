---
"@partylayer/sdk": patch
---

`createWalletLedgerReader(...).resolveCommand` no longer reports `failed` from a rejected completion matched by command id alone. Such a rejection may belong to an earlier attempt of the same command id while a later attempt can still commit, so it is now `unknown`, carrying the ledger's reason. `failed` is returned only when a `submissionId` was given and matched, the same rule `confirmTransaction` follows.
