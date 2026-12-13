---
'@partylayer/adapter-cantor8': patch
---

Cantor8 transaction status events now carry the command id, so `tx:status` listeners and the transaction flow can match them to the submission. A transfer the wallet reports confirmed is reported `committed` with its ledger update id when the adapter finds the command in the party's ledger updates, and `submitted` otherwise; it is never reported committed without an update id. A `failed` status is forwarded only when the wallet backend reports the failure: the wallet SDK also reports `failed` when the status lookup answers "not found", which does not mean the transfer failed.
