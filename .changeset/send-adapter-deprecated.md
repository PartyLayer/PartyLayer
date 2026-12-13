---
'@partylayer/adapter-send': patch
---

`SendAdapter` is deprecated. Send Connect speaks CIP-0103 natively, and `@partylayer/sdk`'s default client connects it through the generic announce path without this package. Remove it from `adapters` or `additionalAdapters`.
