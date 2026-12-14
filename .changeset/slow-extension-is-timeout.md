---
'@partylayer/sdk': patch
'@partylayer/provider': patch
---

A browser extension that announced itself on the page but does not answer the silent `status` read before `connect` is no longer reported as `WALLET_NOT_INSTALLED`, which made apps tell the user to install a wallet they have. It is now a retryable `TIMEOUT` with `details.reason: 'extension_not_responding'` and a message asking the user to open the extension and try again. The extension channel also waits 5 seconds instead of 3 (`EXTENSION_LIVENESS_TIMEOUT_MS`), so an extension whose service worker starts cold is less likely to miss it.
