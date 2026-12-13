---
'@partylayer/sdk': patch
---

`client.disconnect()` resolves once the session has ended, even when the wallet's own revoke call fails (an expired token, an unreachable gateway, an error from the wallet window, or a call that never answers). Before, the session was already gone but the call threw, and React `useDisconnect` kept the error. The failure is now reported through the configured logger as a warning, and the wallet adapter's `release()` hook runs so a wallet clears the session it stored.
