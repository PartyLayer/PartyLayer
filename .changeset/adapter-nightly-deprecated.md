---
'@partylayer/adapter-nightly': patch
---

Deprecated. `@partylayer/sdk`'s default client connects Nightly (extension 1.51.54 and later) through the generic CIP-0103 announce path on Canton Mainnet, without this package. Extension 1.51.54 no longer has `createTransferCommand` or `submitTransactionCommand`, so this adapter's submit and transfer do not work against it. Remove `NightlyAdapter` from `adapters`/`additionalAdapters`. The README and the class's JSDoc say so; behaviour is unchanged.
