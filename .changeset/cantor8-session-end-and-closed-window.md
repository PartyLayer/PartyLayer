---
'@partylayer/adapter-cantor8': patch
---

Cantor8 now reports the end of its session and a closed wallet window instead of waiting forever.

- When the Cantor8 SDK ends a live session on its own (the stored login expires, or the wallet reports a disconnect), the adapter emits `sessionExpired`, so the client emits `session:expired`. The app's own `disconnect()` does not.
- Closing the wallet window during `signMessage` ends the call with `USER_REJECTED`. Closing it during `submitTransaction` ends the call with `SUBMISSION_OUTCOME_UNKNOWN` and the command id: the wallet may already have executed the transaction, so confirm it on the ledger before retrying. Before, both calls stayed pending, because the SDK does not watch its window after it loads.
