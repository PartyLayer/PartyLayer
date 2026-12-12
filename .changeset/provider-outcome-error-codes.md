---
'@partylayer/provider': patch
---

The CIP-0103 bridge now reports transaction outcomes with the codes CIP-0103 wallets use. A submission whose outcome is unknown is `-32002` (was `-32603`), so a dApp no longer mistakes it for an internal error it may retry; `data.originalCode` stays `SUBMISSION_OUTCOME_UNKNOWN`, and `toPartyLayerError` maps it back to the same code. A transaction the wallet or ledger reported failed is `-32003` Transaction Rejected (was `-32603`). A user rejection before submission stays `4001`.
