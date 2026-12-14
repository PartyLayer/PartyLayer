---
'@partylayer/sdk': patch
---

A write on a session whose network was assumed (`networkReported: false`, the wallet named no network at connect) now asks the wallet for its network again first, as the wallet ledger reader already did before a read. `submitTransaction`, `requestTransfer`, `signTransaction` and `prepareExecute` / `prepareExecuteAndWait` on `asProvider()` are refused with `NETWORK_MISMATCH` before anything is sent when the wallet now reports another network, and under `networkEnforcement: 'strict'` on mainnet while it still reports none. `networkReported` now follows the wallet's latest identity report after an account or network change, instead of keeping the value from connect.
