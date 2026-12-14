---
'@partylayer/sdk': patch
---

A refusal (4001), an unauthorized answer (4100) or a disconnect after the wallet reported a transaction signed is now `SUBMISSION_OUTCOME_UNKNOWN` (-32002 on `asProvider()`) also when the wallet chose the command id: `client.submitTransaction` without a command id (or with only `requestCommandId`), `asProvider()` `prepareExecute` / `prepareExecuteAndWait` without one, and `client.requestTransfer`. Before, the wallet's `signed` push named an id the client had never sent, so the refusal was reported as definite and invited a second payment. While such a request is waiting, a `signed` or committed push for an id the client does not know is taken as that request's; the error carries that command id when there was exactly one. The wallet's own -32003 stays a definite failure.
