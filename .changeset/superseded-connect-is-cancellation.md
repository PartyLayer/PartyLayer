---
'@partylayer/sdk': patch
---

A connect that a newer connect or a `disconnect()` replaced now rejects with `USER_REJECTED` and `details.reason: 'superseded'`, and no `error` event is emitted for it. Before, it was a `TRANSPORT_ERROR` that apps showed as a failure, for example after a double click. A newer connect to a different wallet also ends the older attempt through its abort signal, so the older wallet's QR code, popup or prompt can close instead of staying open.
