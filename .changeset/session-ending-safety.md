---
'@partylayer/sdk': patch
---

Ending a session is more reliable:

- `disconnect()` always ends the session locally, even when the wallet cannot revoke it (for example its relay is unreachable). Before, the session stayed active and `disconnect()` threw. An expired session no longer gets stuck in the same way.
- A session that passes its expiry time is reported once, as `session:expired` only, even when several reads notice it at the same moment. Before, it also emitted `session:disconnected`, and could emit `session:expired` twice.
- A tab that ends its own older session no longer deletes a newer session another tab of the same site saved since.
- With `networkEnforcement: 'strict'`, a connect refused for a network mismatch now also ends the connection on the wallet's side for app-supplied and bespoke adapters, so the next connect cannot silently reuse it.
