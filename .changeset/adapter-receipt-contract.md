---
'@partylayer/adapter-send': patch
'@partylayer/adapter-walletconnect': patch
---

Send and WalletConnect read `prepareExecuteAndWait` results through core's shared receipt contract. A result with no update id after the wallet accepted the command is now an acknowledgement (no invented id) instead of a failure that invited a resubmit; an explicit `failed`/`rejected` status (any case) or a top-level `error` is terminal; a different command id is `SUBMISSION_OUTCOME_UNKNOWN`; a UUID is never an update id.
