---
'@partylayer/sdk': patch
---

Internal preparation for moving Console Wallet's mobile app (QR code or deep link) onto the generic CIP-0103 discovery path: the SDK now ships a Console mobile profile over the relay mode of Console's own SDK, loaded on demand from a private entry, with `@console-wallet/dapp-sdk` 3.0.0 pinned. No behaviour change: no registry channel lists the `console-mobile` wallet yet, so the default client neither lists nor loads the profile, and Console's SDK is only downloaded once that wallet is connected or restored.

Known limitation of Console's SDK 3.0.0, to be verified live before the wallet is offered: it ends every mobile relay session about 300 seconds after pairing, in use or not. The profile reports this as the session ending, and a transaction in flight at that moment as an unknown outcome (confirm it on the ledger, do not resubmit), never as a failure. While the profile may have a relay session stored in the browser, it keeps a marker in localStorage (`partylayer:console-mobile:relay-session`) so the deprecated `ConsoleAdapter`, whose older Console SDK shares that storage, refuses to load instead of picking the session up.
