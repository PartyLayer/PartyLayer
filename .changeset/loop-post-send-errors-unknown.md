---
"@partylayer/adapter-loop": patch
---

LoopAdapter no longer reports an error that arrives after Loop received or signed a transaction as "not sent". A disconnect (4900) or any other coded refusal from Loop's server after the send is now `SUBMISSION_OUTCOME_UNKNOWN`, so the app does not return to review and resend a command that may commit. Only Loop's own validation errors, raised before anything is sent, stay definite preparation failures.
