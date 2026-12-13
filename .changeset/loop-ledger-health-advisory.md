---
'@partylayer/adapter-loop': patch
---

A slow or failing Loop ledger health check no longer signs the user out. Loop reports `isNetworkConnected: false` whenever its five-second health check fails, and restore used to return no session in that case, so the client deleted the saved session and emitted `session:expired` after a reload. Connect also failed after the user had approved. Connect and restore now log the flag and keep the session. A disconnected session, a missing account, or a party or network mismatch is still refused.
