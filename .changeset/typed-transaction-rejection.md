---
"@partylayer/core": patch
"@partylayer/sdk": patch
"@partylayer/provider": patch
---

A transaction the wallet or the ledger definitively rejected (CIP-0103 `-32003`, or the wallet's explicit failed or rejected result) is now `TransactionRejectedError` with code `TRANSACTION_REJECTED`, instead of `TRANSPORT_ERROR` with "please try again" advice. It is still a definite failure: `details.transactionStatus` stays `'failed'`, `tx:status` reports `failed`, and PartyLayer never submits it again on its own. A `-32003` whose message names exhausted traffic is `InsufficientTrafficError`. If you matched `code === 'TRANSPORT_ERROR'` together with `details.transactionStatus === 'failed'`, match `TRANSACTION_REJECTED` instead.

A malformed transfer intent, such as a numeric `amount`, is now `InvalidRequestError` (`INVALID_REQUEST`, `details.submitted: false`) instead of `TRANSPORT_ERROR`: nothing was sent.
