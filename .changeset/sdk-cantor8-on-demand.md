---
'@partylayer/sdk': patch
---

The default client now loads the Cantor8 adapter on demand instead of bundling it. It is imported the first time the client lists wallets or restores a session and the registry offers Cantor8 on the client's network, so apps that never show Cantor8 no longer download it (about 2.4 kB gzip off the `createPartyLayer` bundle). Listing, connecting, restoring and session expiry work as before. One visible difference: `client.getAdapter('cantor8')` returns `undefined` until that first listing or restore. `getBuiltinAdapters()` still returns Loop, Cantor8 and Nightly.
