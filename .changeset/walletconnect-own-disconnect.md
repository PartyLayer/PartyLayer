---
'@partylayer/adapter-walletconnect': patch
---

`client.disconnect()` with WalletConnect emits `session:disconnected` again, not `session:expired`. The official adapter reports the same `statusChanged` with `isConnected: false` during the app's own disconnect as it does when the wallet ends the session, and the adapter now ignores it while its own disconnect runs. A disconnect done in the wallet is still reported as `session:expired`.
