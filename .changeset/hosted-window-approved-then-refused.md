---
'@partylayer/sdk': patch
---

A hosted wallet's transaction window that posted its approval message and then answered 4001 (or whose vendor then answered 4001) is now `SUBMISSION_OUTCOME_UNKNOWN` with `details.reason: 'window_approved'`, instead of a definite `USER_REJECTED`. The user had approved the transaction, so it may commit; reporting a refusal invited a second payment. A -32003 from the window stays a definite failure, and a 4001 before any approval stays a refusal.
