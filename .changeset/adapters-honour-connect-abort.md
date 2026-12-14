---
"@partylayer/adapter-walletconnect": patch
"@partylayer/adapter-nightly": patch
---

The WalletConnect and Nightly adapters honour the connect abort signal (the client's connect deadline, or a newer connect). An already-canceled connect opens nothing; an aborted one stops waiting at once, WalletConnect tears its pairing and modal down, and an approval that still arrives afterwards is disconnected instead of being left half-connected.
