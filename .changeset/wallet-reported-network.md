---
'@partylayer/core': minor
'@partylayer/sdk': patch
---

A wallet on another network than the app is now reported instead of silently accepted. Announced, discovery and native-owned wallets read their network from `status`, the primary account and, when those name none, `getActiveNetwork`. Console's labels are understood: `CANTON_NETWORK_DEV` is devnet, `CANTON_NETWORK_TEST` is testnet and `CANTON_NETWORK` is mainnet, so a Console on mainnet now raises `session:networkMismatch` in a devnet app, on the announce path and through `ConsoleAdapter` alike. A network the SDK cannot map is kept as the wallet reported it, so the mismatch is raised instead of the session claiming the app's network. Only a wallet that reports no network at all (or `canton:unknown`) records the app's network. A hosted wallet opened on the registry host for that network is bound to it by the host, so it needs no warning: Walley reports `canton:unknown` on every host (`dev.walley.cc`, `staging.walley.cc`, `walley.cc`) and is recorded on the network whose host it used. Any other such wallet records the app's network with a logged warning.

`@partylayer/core` adds `resolveReportedNetwork` and `isUnknownNetworkReport` for reading a wallet's reported network the same way.
