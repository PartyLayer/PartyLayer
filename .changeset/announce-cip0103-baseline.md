---
'@partylayer/sdk': patch
---

Announced CIP-0103 extensions now get session restore, `ledgerApi` reads and transaction events by default, including an extension the wallet catalog does not know. These build on methods CIP-0103 makes mandatory, so registry data can now only switch one off (`adapter.config.restore: false`, `adapter.config.ledgerApi: false`, `capabilities.events: false`); leaving a flag out keeps it on. Before, such an extension lost its session on every reload and could not read the ledger.

A transaction a wallet reports as `rejected` now reaches `tx:status` as `rejected` instead of `failed`. Switching from one announced wallet to another no longer leaves the previous wallet's `txChanged` listener attached.
