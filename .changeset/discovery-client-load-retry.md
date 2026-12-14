---
'@partylayer/sdk': patch
---

A failed load of the official discovery client (for example a chunk that could not be fetched while the page was offline) no longer breaks every generic CIP-0103 wallet until the page is reloaded. The next connect or Retry loads it again.
