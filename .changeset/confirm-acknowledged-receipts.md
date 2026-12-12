---
'@partylayer/sdk': minor
---

`confirmTransaction` from `createWalletLedgerReader` can now settle submissions the wallet only acknowledged (Console's `{ submittedAt }`, a bare command id, or a null `prepareExecute` result). When the record has no update id but has the original command id and `beginExclusive` (the ledger end read before submitting), it finds the command's completion and confirms the update it names. It can now also return `{ status: 'failed' }`, only when the completions prove the command did not commit.
