---
'@partylayer/adapter-loop': patch
---

Deprecated. `@partylayer/sdk`'s default client connects Loop through Loop's own CIP-0103 provider on the generic discovery path, without this package. Remove `LoopAdapter` from `adapters`/`additionalAdapters`. Passing `new LoopAdapter()` keeps the old path during the deprecation window. The README and the class's JSDoc say so; behaviour is unchanged.
