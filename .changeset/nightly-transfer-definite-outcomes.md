---
'@partylayer/adapter-nightly': patch
---

Nightly failures before anything reaches the wallet for submission (not connected, account changed, the wallet could not build the transfer command) now carry `submitted: false`, so `requestTransfer` and `submitTransaction` report them as definite `TRANSPORT_ERROR`s instead of `SUBMISSION_OUTCOME_UNKNOWN`. Nightly's error answer to a submission now rejects with `SUBMISSION_OUTCOME_UNKNOWN` (with the command id when known) instead of `TRANSPORT_ERROR`: it can come after the wallet sent the command, so it must not be resent blindly.
