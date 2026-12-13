---
'@partylayer/sdk': patch
---

The discovery and announce bridges now send a query string written in a `ledgerApi` `resource` (for example `/v2/commands/completions?limit=1`) as the request's `query`, with keys passed in `query` winning. Wallets whose proxy rejects a query inside the resource now accept these reads; wallets that build the URL themselves rejoin it as before.
