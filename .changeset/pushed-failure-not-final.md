---
'@partylayer/sdk': patch
---

A registry announce entry can now set `adapter.config.pushedFailureNotFinal: true` for a wallet that pushes `txChanged` `failed` from a catch-all on any error, including after the user signed. Such a push is then never reported as the command's terminal `tx:status` and never marks the command as not committed: the call's own answer decides, and a gateway timeout or a closed signing window after signing stays SUBMISSION_OUTCOME_UNKNOWN, so the app does not invite a second payment. No published registry entry sets it yet.
