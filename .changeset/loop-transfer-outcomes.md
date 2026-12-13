---
'@partylayer/adapter-loop': patch
---

Loop `requestTransfer` no longer reports a timeout after the wallet received the transfer as `TIMEOUT`, which apps could read as safe to retry. It is now `SUBMISSION_OUTCOME_UNKNOWN`, as are a closed signing window, a lost session and a refusal after signing. The transfer is now prepared and sent in two separate steps, under a command id that the error carries so the transfer can be confirmed on the ledger. A failed preparation is a preparation failure (`details.stage: 'prepare'`, `submitted: false`). A refusal before signing is `USER_REJECTED`, and a failure the wallet reports has `details.transactionStatus: 'failed'`. Success returns `completionOffset` when Loop reports one.
