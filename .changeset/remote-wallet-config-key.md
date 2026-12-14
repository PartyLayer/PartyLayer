---
'@partylayer/sdk': patch
'@partylayer/react': patch
---

Adapters from `createRemoteWalletAdapter` now expose a read-only `configKey` naming the URL and networks they reach. `PartyLayerKit` includes it when it decides whether `adapters` or `additionalAdapters` changed, so editing a saved remote wallet URL under the same `id` builds a client that talks to the new URL. Before, the kit kept the client for the old URL.
