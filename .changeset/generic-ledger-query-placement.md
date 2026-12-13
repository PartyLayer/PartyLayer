---
'@partylayer/sdk': patch
---

The announce bridge, and the discovery bridge for a factory-form wallet (registry `networkHosts`), now send a query string written in a `ledgerApi` `resource` (for example `/v2/commands/completions?limit=1`) as the request's `query`, with keys passed in `query` winning. Wallets whose proxy rejects a query inside the resource now accept these reads. A wallet that ignores `query` (an adapter built on an older dapp SDK) receives no parameters for such a read, so a wallet instance passed to the discovery bridge still receives `resource` unchanged.
