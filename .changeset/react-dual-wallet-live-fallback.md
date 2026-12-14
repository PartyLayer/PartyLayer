---
'@partylayer/react': patch
---

The wallet picker no longer gets stuck on "Generating QR code…" when a wallet that has both a browser extension and a mobile app is clicked without its extension. The picker now starts a real connect on the wallet's other transport. If that transport is not available here either, it shows the install view with Try Again.
