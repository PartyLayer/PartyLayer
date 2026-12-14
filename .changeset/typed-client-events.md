---
"@partylayer/sdk": patch
---

`client.on` and `client.off` now infer the event from its name, so `client.on('session:connected', ({ session }) => …)` compiles under strict TypeScript and the handler's return value is ignored (`(e) => list.push(e)` is accepted). The explicit form `client.on<TxStatusEvent>('tx:status', …)` keeps working. New exported helper types: `PartyLayerEventType`, `PartyLayerEventOf` and `PartyLayerEventListener`.

`connect({ walletId })`, `prepareConnect` and `allowWallets` accept plain strings such as `'console'`; `toWalletId` is no longer needed there.
