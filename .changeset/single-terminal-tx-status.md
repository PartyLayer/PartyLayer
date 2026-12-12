---
'@partylayer/sdk': patch
---

`client.submitTransaction` now checks the wallet's receipt against the command id it submitted. A receipt that names another command is `SUBMISSION_OUTCOME_UNKNOWN` instead of a success, and a receipt that names no command is reported under the submitted one. `tx:status` now reports a command at most once as terminal: when a wallet pushes `failed` or `executed` and then returns an error or receipt without a command id, the client no longer adds a second `rejected` or a later `submitted`.
