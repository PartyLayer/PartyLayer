---
"@partylayer/core": patch
"@partylayer/sdk": patch
---

`connect()` without a `walletId` no longer picks the first catalog wallet whether or not it is installed. It connects the first wallet present on the page (an installed extension, or a wallet that announced itself), and never a popup or QR wallet the user did not choose. When none is present it rejects with `WalletNotInstalledError` (`WALLET_NOT_INSTALLED`, `details.reason: 'no_installed_wallet'`) whose message says to pass a `walletId` from `listWallets()` or to show a wallet picker. `WalletNotInstalledError` takes an optional third argument with a custom `message` and extra `details`.

Every error class listed in the error reference is now exported from `@partylayer/sdk`: `NetworkMismatchError`, `InsufficientTrafficError`, `SynchronizerError`, `WalletRefusedError`, `TransactionRejectedError` and `InvalidRequestError` no longer require installing `@partylayer/core`.
