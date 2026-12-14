---
"@partylayer/sdk": patch
---

Vala: the transaction approval window is closed when the request ends without an outcome (the vendor's five-minute poll ends, or the poll fails), so the user cannot approve a command after the app reported its outcome as unknown.
