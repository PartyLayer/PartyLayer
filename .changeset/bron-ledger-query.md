---
'@partylayer/adapter-bron': patch
---

Bron `ledgerApi` forwards `query` and `path` to the ledger proxy (JSON-serialized, like `body`) instead of dropping them.
