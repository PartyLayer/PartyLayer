---
'@partylayer/sdk': patch
'@partylayer/provider': patch
---

A wallet's Ledger API error now keeps its JSON-RPC code on the provider bridge (`client.asProvider()`) for app-supplied and bespoke adapters. Before, a 4100 scope refusal came out as 4900 "disconnected", and 4900, 4200 and -32602 came out as -32603 "internal error". The PartyLayer error code is unchanged; the wallet's code is kept as `details.walletRpcCode`.
