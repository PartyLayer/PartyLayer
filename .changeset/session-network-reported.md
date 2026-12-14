---
'@partylayer/core': patch
'@partylayer/sdk': patch
---

A session now says when its network was assumed rather than reported. A generic CIP-0103 wallet that reports no network (nothing, or `canton:unknown`), and is not tied to one by its host, gets `networkReported: false` on its `Session`. Its `network` is then the dApp's configured network, not something the wallet confirmed. With `networkEnforcement: 'strict'` on mainnet, such a connect is refused with `NETWORK_MISMATCH` (`actual: 'unreported'`). The wallet ledger reader now asks such a wallet for its network again before each read, and refuses the read when the wallet names another network.
