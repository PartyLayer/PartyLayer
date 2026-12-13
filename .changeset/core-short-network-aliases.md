---
'@partylayer/core': patch
---

Network comparison accepts the short environment names `canton:dev`, `canton:test` and `canton:main` (and bare `dev`, `test`, `main`) as Devnet, Testnet and Mainnet. A wallet that reports one of them no longer triggers a network mismatch on the matching network. Any other unknown name is still treated as unrecognized.
