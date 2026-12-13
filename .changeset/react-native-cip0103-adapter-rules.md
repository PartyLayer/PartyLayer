---
'@partylayer/react': patch
---

The exported `NativeCIP0103Adapter` now connects with the same CIP-0103 rules as the SDK's announce path. A wallet that returns no primary party is refused; before, it connected as the party "unknown". The wallet's own network is now reported, so the client can detect a network mismatch. The class is deprecated: the SDK reaches CIP-0103 wallets through the announce and discovery paths, or through `GenericAnnounceAdapter`.
