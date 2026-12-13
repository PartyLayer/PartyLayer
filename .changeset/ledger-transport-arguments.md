---
'@partylayer/adapter-console': patch
'@partylayer/adapter-send': patch
'@partylayer/adapter-walletconnect': patch
---

Preserve Ledger API query and path arguments when forwarding wallet requests.
Use the pinned Console SDK's serialized proxy request and the connected
session's network for its direct Ledger API method.
Validate WalletConnect's nested connection status and both reported networks
when restoring an existing session.
