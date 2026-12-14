---
"@partylayer/core": patch
---

Console's network labels (`CANTON_NETWORK_DEV`, `CANTON_NETWORK_TEST`, `CANTON_NETWORK`) now convert to the canonical CAIP-2 id (`canton:da-devnet`, …) in `toCAIP2Network`, and a label already written as `canton:CANTON_NETWORK_DEV` compares equal to its environment. A Console transaction record or ledger read is no longer refused as belonging to another network, so a committed payment no longer ends `unknown` and blocks the next send.
