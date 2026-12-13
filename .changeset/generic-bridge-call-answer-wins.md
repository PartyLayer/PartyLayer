---
'@partylayer/sdk': patch
---

The discovery and announce bridges now hold a `failed` or `rejected` that the wallet pushes for a command while the submit call for that command is still running. If the call ends with its own answer (the user's refusal, a definite failure or a committed receipt), that answer is reported once on `tx:status`. A wallet that pushes `failed` and then reports the user's refusal is therefore reported as `rejected`. The pushed status is delivered only when the call ends without a verdict of its own, such as an acknowledgement without an update id or an unknown outcome, and only when the page never dispatched that command id before: for a reused command id it may belong to the earlier attempt, so it is dropped and the call's own result stands. Statuses for other commands pass through at once.
