---
'@partylayer/react-native': patch
---

React Native hook and UI fixes:

- `useConnect` no longer shows the previous client's restored session after the app swaps clients during a restore.
- `useWallets` applies only its newest load. A late list from the previous client (for example a devnet list after a swap to mainnet) no longer replaces the current list, and an older load that fails after a newer refetch succeeded no longer shows the error screen.
- `ConnectModal` explains an empty wallet list and offers Try again, instead of showing a blank sheet.
- A failed disconnect from `ConnectButton` no longer raises an unhandled promise rejection. `useConnect().error` now reports the failure.
- `WalletIcon` tries a new logo URL again after an earlier one failed.
- `useAccountEffect` mounted while a session is already connected no longer fires `onConnect` when the network or error state later changes.
