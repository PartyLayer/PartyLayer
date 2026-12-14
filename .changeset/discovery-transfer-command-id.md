---
"@partylayer/sdk": patch
---

A typed transfer that a CIP-0103 discovery wallet rejects (-32003) or whose outcome is unknown now keeps the command id the wallet named in its error (`data.commandId`), so the failure or unknown outcome stays tied to that command and can be checked on the ledger.
