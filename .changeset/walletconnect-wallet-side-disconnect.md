---
'@partylayer/adapter-walletconnect': patch
---

A disconnect done in the wallet now ends the PartyLayer session. When the user removes the dApp session in the mobile wallet, the official CIP-0103 adapter reports `statusChanged` with `connection.isConnected: false`; the adapter now maps that to `sessionExpired`, so the client emits `session:expired` instead of staying connected while every call fails.
