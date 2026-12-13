---
'@partylayer/provider': patch
---

Announced browser-extension wallets are no longer cut off after 30 seconds while the user approves. `connect` has no channel deadline: the caller's own `connect({ timeoutMs })` or abort signal ends the wait, instead of a fixed 30 s limit. `signMessage`, `prepareExecute` and `prepareExecuteAndWait` wait up to 10 minutes (`EXTENSION_APPROVAL_TIMEOUT_MS`), so a slow approval (unlock, then a passkey) is no longer reported as a timeout while the extension still shows it, and an extension that died mid-request still ends the call. That ceiling, `destroy()`, and the new `abortPending()` end a pending request marked as delivered, so a submission they interrupt is reported as outcome unknown, never as failed. Silent reads keep the 30 s limit, also marked as delivered.
