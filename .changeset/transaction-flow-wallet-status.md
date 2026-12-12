---
'@partylayer/react': minor
---

`useTransactionFlow` now settles records from what the wallet reports later and keeps what a reload needs:

- A wallet `tx:status` for the record's command id refines a `submitted` or `unknown` record: `committed` with a real Canton update id adds that id to the receipt and runs the read-only `confirm` lookup, and a `failed` or `rejected` pushed by the wallet ends it. Nothing is resubmitted, and a record is never marked confirmed by an event alone.
- The wallet call is pinned to the session checked before it (`expectedSessionId`) and tags its `tx:status` events with the app's `requestCommandId`.
- New optional `beginExclusive` (the ledger end read before submitting) on `submitTransaction`'s metadata, on `PreparedOperation` for `useReviewedTransaction` / `TransferForm`, and on `TransactionFlowRecord`. The transaction journal keeps it, so a status check after a reload searches only after the submission.
