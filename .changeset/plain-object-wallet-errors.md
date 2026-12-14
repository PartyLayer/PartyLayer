---
"@partylayer/core": patch
---

A wallet that rejects with a plain JSON-RPC object (`{ code: 4001, message }`, not an `Error`) is now mapped by its code, exactly as an `Error` carrying that code. Closing a wallet's connect window that answers this way is `USER_REJECTED` ("cancelled"), not `INTERNAL_ERROR` "Unknown error in connect". This holds for every phase (connect, restore, signing, submit, ledger reads, transfers) and for a code nested at `err.error.code`. `4200` / `-32601` now map to `CAPABILITY_NOT_SUPPORTED`. An ambiguous code after a transaction was sent still reports an unknown outcome.
