---
'@partylayer/session': patch
---

A failed `connect()` no longer overwrites a newer state. After a failure the store reads the wallet's live session before it settles; if `disconnect()` or another `connect()` ran meanwhile, that read is now dropped, so the store no longer reports the old session as connected again.
