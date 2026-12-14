---
'@partylayer/sdk': patch
---

Clicking the wallet whose saved session is still being restored now connects it. The abandoned silent probe used to tear down the wallet's connection right after the click had reused it, so a remote or hosted wallet's login window closed at once and the connect failed as a cancellation.
