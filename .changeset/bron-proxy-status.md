---
'@partylayer/adapter-bron': patch
---

A refused Bron ledger proxy request keeps its HTTP status in the error message (`Ledger API proxy failed with HTTP 429: ...`). An HTTP 429 from the proxy is now reported as `RATE_LIMITED` instead of a generic `TRANSPORT_ERROR`.
