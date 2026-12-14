---
'@partylayer/sdk': patch
---

A saved session kept for a retry (its wallet could not be reached at load) is no longer probed again on every wallet-list read: re-reading the list retries it at most once every 5 seconds. A connect click no longer waits for such a silent probe that is still running (up to 10 seconds, long enough for a popup wallet to lose the click and be blocked): the probe is abandoned, the saved session stays saved, and the click reaches its wallet at once.
