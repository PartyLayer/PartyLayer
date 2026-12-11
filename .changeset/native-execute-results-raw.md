---
'@partylayer/sdk': patch
---

Document that native `prepareExecute` / `prepareExecuteAndWait` results from `client.asProvider()` are the wallet's raw CIP-0103 result (rejected only when they contradict the request), and point to `normalizeWalletReceipt` / `isCantonUpdateId` or `client.submitTransaction` for the receipt contract.
