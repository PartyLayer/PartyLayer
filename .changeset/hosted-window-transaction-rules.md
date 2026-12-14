---
"@partylayer/sdk": patch
---

Hosted wallet windows (Walley, Cauri, Supanova and other guarded discovery wallets):

- A transaction window is closed when its request ends with an error, so the user cannot approve a transaction after the app reported its outcome.
- A refusal (4001) or a ledger rejection (-32003) that the window itself answered stays definite, even when the vendor replaces it with a generic -32603. A Walley "Reject" is now `USER_REJECTED` instead of an unknown outcome.
- A Supanova transaction whose window was closed and whose outcome never arrives ends as `SUBMISSION_OUTCOME_UNKNOWN` after 60 seconds instead of waiting forever.
