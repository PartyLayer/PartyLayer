---
'@partylayer/sdk': minor
---

`confirmTransaction` from `createWalletLedgerReader` can now settle submissions the wallet only acknowledged (Console's `{ submittedAt }`, a bare command id, or a null `prepareExecute` result). When the record has no update id but has the original command id and `beginExclusive` (the ledger end read before submitting), it finds the command's completion and confirms the update it names. A rejected completion is reported as `unknown` with the ledger's reason, never `failed`: found by command id alone, it may belong to an earlier attempt of the same command id while this one can still commit.
