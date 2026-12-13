---
'@partylayer/sdk': patch
---

A submission whose receipt carries a ledger update id now reports `committed` instead of `submitted`. Once a command reports a terminal status (`committed`, `failed` or `rejected`), no later `tx:status` for the same command id is emitted, so the UI no longer ends on `submitted` after the wallet reported `committed`.
