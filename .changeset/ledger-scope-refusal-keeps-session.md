---
'@partylayer/sdk': patch
---

A `ledgerApi` call the wallet refuses with 4100 no longer logs the user out. On a Ledger API read, 4100 means the wallet's token cannot reach that resource (a scope refusal), not that the session is over. The error is unchanged and keeps `details.walletRpcCode: 4100`, and the session stays active, so a reconcile that reads an out-of-scope endpoint no longer drops the wallet's transaction updates for other commands. A 4100 on a sign, submit or transfer call still ends the session once with `session:expired`, and a `ledgerApi` error that reports the session over without a 4100 still ends it.
