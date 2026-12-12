---
'@partylayer/sdk': minor
---

`client.registerAdapter` is now a supported public method for adding a wallet at runtime, for example a remote wallet from `createRemoteWalletAdapter` for a URL the user saved during the session. It accepts the same forms as the `adapters` option and emits `wallets:changed` with the new reason `'registered'`, so the React provider re-lists without a new client.
