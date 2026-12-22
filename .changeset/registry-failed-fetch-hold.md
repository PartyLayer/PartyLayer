---
'@partylayer/registry-client': patch
---

A failed registry fetch is not repeated for 5 seconds, or for as long as a 429's numeric `Retry-After` asks, up to 60 seconds. Reads in that time get the cached catalog, or the same error when there is none. Before, each read retried at once, so a single `listWallets()` sent several requests to a registry that was down or rate limiting. `clearCache()` ends the wait.
