---
'@partylayer/sdk': patch
---

The client now remembers the command ids it handed to a wallet on the page (the most recent 256), through `client.submitTransaction` and `asProvider()` alike. A second submit of a command id whose earlier call has not answered yet is refused before anything is sent, with SUBMISSION_OUTCOME_UNKNOWN (`-32002` through `asProvider()`). A definite refusal of a command id this page already submitted, where the earlier submission may have committed (for example `-32602` "Command ID was already used", a duplicate the ledger rejects as `-32003`, or the user declining a second approval), is now reported as SUBMISSION_OUTCOME_UNKNOWN with no terminal `tx:status`, instead of a failure that invites a resubmit under a new command id.
