---
'@partylayer/sdk': patch
---

Vala: a transfer Vala records under its own command id now comes back under your `commandId` (with Vala's id kept as `walletCommandId`), so it is reported as committed instead of "outcome unknown". The mapping is made only when the wallet's answer is proven to belong to that request. An executed event that names no command is no longer credited to your transaction; it is `SUBMISSION_OUTCOME_UNKNOWN`. A submit whose reply was lost in transit is also `SUBMISSION_OUTCOME_UNKNOWN`, never a refusal.
