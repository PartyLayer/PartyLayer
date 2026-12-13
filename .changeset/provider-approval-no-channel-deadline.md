---
'@partylayer/provider': patch
---

Announced browser-extension wallets are no longer cut off after 30 seconds while the user approves. `connect`, `signMessage`, `prepareExecute` and `prepareExecuteAndWait` now wait for the wallet's answer, and the caller's own deadline ends the wait: `connect({ timeoutMs })` is honoured instead of a fixed 30 s limit. Before, a slow approval (unlock, then a passkey) reported a timeout while the extension still showed the request, and approving it then connected the wallet with no session. Silent reads keep the 30 s limit, and their timeout is marked as delivered so a submission it interrupts is reported as unknown, never as failed.
