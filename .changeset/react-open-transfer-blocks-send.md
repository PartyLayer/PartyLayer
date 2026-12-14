---
'@partylayer/react': patch
---

`TransferForm` no longer offers a second transfer while the first one is still waiting for approval in the wallet. Before, navigating away and back while the wallet prompt was open showed "Review transfer" again, and a second payment could go out. `hasUnresolved` and `blockWhileUnknown` now count every open submission for the account: one awaiting the wallet (also when another flow or a remounted form sent it), one with an unknown outcome, and, with a `confirm` reader, one whose ledger check is still due.
