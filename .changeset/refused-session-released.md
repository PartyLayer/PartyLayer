---
'@partylayer/sdk': patch
---

When a wallet refuses a call because it no longer accepts the session and the client ends that session (`session:expired`), the client now also releases the wallet's side of it, best effort: the adapter's `disconnect` runs, so a WalletConnect pairing or a native extension connection does not linger until the next connect replaces it.
