---
'@partylayer/react': patch
---

Documents that `PartyLayerKit` keys `additionalAdapters` by wallet id, so a remote wallet whose saved URL the user edits under the same id needs a React `key` that includes the URL (`<PartyLayerKit key={savedUrl} …>`) to get a client for the new URL.
