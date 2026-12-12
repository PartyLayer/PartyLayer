---
'@partylayer/sdk': patch
---

Cauri: a dropped event stream no longer signs the user out. The session ends only when the Cauri gateway confirms it. A transfer Cauri records under its own command id now comes back under your `commandId` (with Cauri's id kept as `walletCommandId`), so it is reported as committed instead of "outcome unknown". An approved transaction whose result never arrives now ends as `SUBMISSION_OUTCOME_UNKNOWN` after 60 seconds instead of waiting forever. A submit whose gateway reply was lost is `SUBMISSION_OUTCOME_UNKNOWN`, never a refusal.
