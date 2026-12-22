---
'@partylayer/adapter-bron': patch
---

Waiting for a Bron signing request no longer fails on the first rate limited (HTTP 429), failed (5xx) or unanswered status check. Polling goes on until its deadline, waiting at least the poll interval, or the `Retry-After` the endpoint sends when longer. Any other refusal still fails at once, and its error message now includes the HTTP status (`Failed to get request status with HTTP 404: ...`).
