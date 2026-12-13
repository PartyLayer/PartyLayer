---
'@partylayer/sdk': patch
---

A connected wallet's `statusChanged` no longer starts an identity refresh when it reports only the wallet's network link (`isNetworkConnected: false`, `networkReason`) or the session's own network. Such a blip used to block writes and ledger reads with "Native wallet identity is being refreshed" until a new probe finished. `isConnected: false` still ends the session, and a status that reports another party, session user (compared with the user `status()` or an earlier status event named) or network is still probed.
