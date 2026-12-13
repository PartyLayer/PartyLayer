---
'@partylayer/sdk': patch
---

`ConsoleAdapter`, re-exported from `@partylayer/sdk`, is now marked deprecated and will be removed in a later minor release. The default client connects Console Wallet through the generic CIP-0103 announce path and never creates a `ConsoleAdapter`. If you rely on its mobile QR mode or its typed `requestTransfer`, import it from `@partylayer/adapter-console` and pass it in `adapters`.
