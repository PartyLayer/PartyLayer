---
'@partylayer/vue': patch
---

Stores that `provideSessionStore` or `createPartyLayerSession` build from a provider now subscribe to it only in `init()`, which runs on the client. Before, every server-rendered request (for example in Nuxt) left a live store and three listeners on a shared provider. `useAccountEffect` set up while a session is already connected no longer fires `onConnect` when the network or error state later changes. The docs now say how to swap clients: key the providing component on the client.
