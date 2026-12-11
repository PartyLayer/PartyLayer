---
'@partylayer/sdk': minor
---

`WalletLedgerReader.resolveCommand()` reads `/v2/commands/completions` (bounded by pages and the caller's signal) and answers `committed`, `failed` or `unknown` for a command id after an uncertain submission. `confirmTransaction()` accepts an opt-in `verifyEvents` predicate for wallets that rewrite or hide the command id on the ledger; it is only consulted when the ledger command id differs from the requested one.
