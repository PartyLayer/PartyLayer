---
"@partylayer/react": patch
---

`Session`, `WalletInfo`, `WalletId`, `PartyId` and `ConnectOptions` are exported as types from `@partylayer/react`, as the README shows, and `TransferIntent` and `TokenInstrumentId` from `@partylayer/react/operations`, so a `TransferForm` `prepare` callback can be typed without installing `@partylayer/core`. README examples are fixed: wallet icons are `wallet.icons`, `useSignMessage` results may be `null`, `useRegistryStatus()` returns `{ status, refresh }`, and the session options example names the `@partylayer/session` install.
