---
'@partylayer/sdk': patch
---

A saved session for a wallet that answers but has no account, and says it is not connected (an extension that starts disconnected after a page reload), now ends once with `session:expired` and is removed from storage. Before, it was kept as if the wallet could not be reached and probed again on every wallet list, `online` and `visibilitychange`. A wallet that cannot answer at all still keeps the saved session for a later retry.
