---
'@partylayer/sdk': patch
---

`createPartyLayer({ network })` now accepts a CAIP-2 id of a known Canton network (`canton:da-devnet`, `canton:devnet`, and the testnet, mainnet and local forms). It is read as its short name, so the wallet list is no longer silently empty.
