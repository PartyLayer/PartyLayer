---
'@partylayer/adapter-bron': patch
---

Waiting for a Bron signing request no longer fails on the first rate limited (HTTP 429), failed (5xx) or unanswered status check. Polling goes on until its deadline, waiting at least the poll interval, or the `Retry-After` the endpoint sends when longer. Any other refusal, or an error that is not the request failing (such as a failing `getAccessToken`), still fails at once, and a refusal's message now includes the HTTP status (`Failed to get request status with HTTP 404: ...`). When the deadline passes, the timeout error names the last failed status read.
