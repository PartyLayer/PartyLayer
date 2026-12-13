---
'@partylayer/sdk': minor
---

Popup and remote wallets on the discovery bridge (`GenericDiscoveryAdapter`) now report their own transaction events through `tx:status`. The bridge forwards each CIP-0103 `txChanged` event that names a command; an event without a command id is ignored, because it could belong to any transaction.
