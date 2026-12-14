---
'@partylayer/vue': patch
---

The README now shows the whole setup: the install command (`@partylayer/vue @partylayer/sdk @partylayer/session @tanstack/vue-query`), a provider from `createPartyLayer().asProvider()`, and a wallet picker that lists `client.listWallets()` and connects the chosen `walletId`. It also states that `connect()` never rejects: a failed connection is recorded in `lastError`.
