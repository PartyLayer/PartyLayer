---
'@partylayer/react': patch
---

`useWalletTokenHoldings` and `useWalletTokenHoldingsV2` no longer read again on every render when `application` or `application.fetch` is written inline. The read is keyed on the endpoint, source id and origin, and always calls the `fetch` from the latest render. To keep two different fetch functions in separate caches, give them different `sourceId` values.
