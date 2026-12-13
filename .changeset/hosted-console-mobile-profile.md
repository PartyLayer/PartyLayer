---
'@partylayer/sdk': patch
---

Internal preparation for moving Console Wallet's mobile app (QR code or deep link) onto the generic CIP-0103 discovery path: the SDK now ships a Console mobile profile over the relay mode of Console's own SDK, loaded on demand from a private entry, with `@console-wallet/dapp-sdk` 3.0.0 pinned. No behaviour change: no registry channel lists the `console-mobile` wallet yet, so the default client neither lists nor loads the profile, and Console's SDK is only downloaded once that wallet is connected or restored.
