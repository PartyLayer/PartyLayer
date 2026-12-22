---
'@partylayer/provider': patch
---

`toPartyLayerError` maps a bare `-32002` (resource unavailable) answering a method that sends no command, such as `connect`, `ledgerApi` or `signMessage`, to `TRANSPORT_ERROR` instead of `WALLET_NOT_INSTALLED`. Wallets and the reference dApp SDK use `-32002` when the wallet, or a proxy in front of it, is unavailable or a request timed out, so telling users to install a wallet they already have was wrong. `WALLET_NOT_INSTALLED` still comes back when the error carries `data.originalCode: 'WALLET_NOT_INSTALLED'`. A bare `-32002` answering `prepareExecute` or `prepareExecuteAndWait` is unchanged: its outcome stays unknown.
