---
"@partylayer/sdk": patch
---

- When the wallet refuses a sign, submit, transfer or ledger call because it no longer accepts the session (4100 / `SESSION_EXPIRED`), the client ends that session once (`session:expired`) instead of keeping a dead session that makes every later call fail. A submit's own outcome is unchanged: a 4100 after the wallet signed is still `SUBMISSION_OUTCOME_UNKNOWN` for that call.
- A sign, submit, transfer or ledger call with no connected wallet now throws a typed `SessionExpiredError` (`SESSION_EXPIRED`, `details.reason: 'no_active_session'`) instead of a plain `Error`. The message is unchanged.
