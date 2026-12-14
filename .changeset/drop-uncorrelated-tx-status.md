---
"@partylayer/sdk": patch
"@partylayer/adapter-walletconnect": patch
"@partylayer/adapter-send": patch
---

A wallet `txChanged` that names no command id is no longer reported as a `tx:status`: it cannot be tied to any submission, and a pushed `failed` without a command id showed a failure next to the payment that committed. The announced-extension bridge, the WalletConnect and Send adapters drop it, as the discovery bridge already did, and the client never reports a failure that names no command. Send no longer turns a status it does not know into `failed`.
