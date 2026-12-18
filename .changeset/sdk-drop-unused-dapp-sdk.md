---
'@partylayer/sdk': patch
---

`@partylayer/sdk` no longer depends on `@canton-network/dapp-sdk` 0.24.0. Nothing in the SDK imports it; it was pinned only to satisfy a peer that the bundled Walley SDK declares and does not import. npm and pnpm still install that peer for Walley, so nothing changes at runtime.
