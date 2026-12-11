---
'@partylayer/core': minor
'@partylayer/provider': patch
---

Add `POPUP_BLOCKED` (`PopupBlockedError`) and `SUBMISSION_OUTCOME_UNKNOWN` (`SubmissionOutcomeUnknownError`). A blocked approval window is no longer reported as a user rejection, and a transaction whose outcome is unknown is no longer reported as rejected or failed. Never resubmit on `SUBMISSION_OUTCOME_UNKNOWN`; confirm on the ledger instead.
