---
'@partylayer/provider': patch
'@partylayer/sdk': patch
---

Connecting to a browser extension that announced itself but no longer answers (disabled, removed, or updated while the page stayed open) now fails within about 3 seconds as `WALLET_NOT_INSTALLED`, with a message saying the extension is not responding. Before, the click waited for the whole connect deadline (two minutes by default) and then reported a timeout. Before `connect`, the extension channel sends a silent `status` read; any answer, an error included, lets the connect go ahead as before. The new `livenessTimeoutMs` option of `createExtensionChannelProvider` sets that wait.
