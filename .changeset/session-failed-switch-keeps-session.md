---
'@partylayer/session': patch
---

A failed or cancelled `connect()` no longer reports the store as disconnected while the wallet is still connected. When the user refuses a switch, the SDK keeps the previous wallet connected; the store now sets `lastError` and re-reads the provider's live session, so the UI keeps showing the connected account and `onDisconnect` does not fire. A failed first connect still ends in `disconnected`.
