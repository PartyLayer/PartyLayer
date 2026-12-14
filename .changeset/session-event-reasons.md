---
'@partylayer/sdk': patch
---

`session:connected` now carries a `reason`:

- `connect` for a new connection;
- `restore` for a saved session restored after a reload;
- `accountChanged` or `networkChanged` when the wallet moved the session to another party or network;
- `refreshed` when the wallet re-confirmed the same identity.

Apps can now skip welcome messages and analytics on reloads. A network switch made inside a generic CIP-0103 wallet now also emits `session:networkMismatch`, as at connect and restore, so a wrong-network banner appears without waiting for the next call.
