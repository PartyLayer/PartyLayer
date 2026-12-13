---
'@partylayer/core': minor
'@partylayer/sdk': patch
---

One receipt contract for every wallet result: `normalizeWalletReceipt()` and `assertReceiptCorrelation()` in core. Status is compared case-insensitively; `failed`/`rejected` or a top-level `error` is a terminal `TransportError` with `details.transactionStatus`. `updateId` is set only from a Canton update id (`1220` + 64 hex); a UUID is never one, and any other wallet value is kept as opaque `reportedUpdateId`. A wallet result whose command id differs from the request, or that names two update ids, is now `SUBMISSION_OUTCOME_UNKNOWN` (was `TRANSPORT_ERROR`) with `commandId`, `reportedCommandId` and `updateId`/`updateIds` in `details`.
