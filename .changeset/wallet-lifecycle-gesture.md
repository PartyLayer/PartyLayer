---
'@partylayer/sdk': minor
---

Popup wallets keep the user gesture on every click, not only the first. Prepared connections now survive disconnect, refused or cancelled connects, wallet switches and display-only registry updates, and are re-prepared in the background. New `client.prewarm()` prepares them when a wallet picker opens.

Switching wallets keeps the previous wallet connected until the new one connects; then it emits `session:disconnected` for the previous session and disconnects it in the background. A refused switch leaves the previous wallet connected.

`disconnect()` and `destroy()` abort in-flight connects for every adapter. `destroy()` disposes the adapters the client built (never application instances). A failed connect that overlaps a disconnect no longer leaves a dead session active.

The active adapter's `txStatus` events are re-emitted as `tx:status` with `commandId` and `updateId`, and its `sessionExpired` ends the session with `session:expired`. `ledgerApi`, `signMessage` and `submitTransaction` accept `{ expectedSessionId }`. New `client.ledgerApiJson()` returns the parsed Ledger API response for every wallet.

Restoring a native wallet after reload no longer depends on the page-global `splice_discovery_client_session` key that another DiscoveryClient on the page also writes, and disconnecting no longer clears that key. Built-in and application adapters connect while the registry has never been reachable; a catalog that fails its signature check still blocks connecting and listing.
