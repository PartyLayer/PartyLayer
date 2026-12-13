---
'@partylayer/sdk': patch
---

`session:disconnected` now says why a session ended. It carries `reason: 'disconnect'` when the application called `disconnect()` and `reason: 'switched'` when another wallet's connection replaced the session; there is no reason when the wallet ended it. When a switch between two generic CIP-0103 wallets is refused for a network mismatch under `networkEnforcement: 'strict'`, the previous session's end is no longer reported as a switch, because no new session follows.
