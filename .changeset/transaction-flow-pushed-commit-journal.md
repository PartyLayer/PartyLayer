---
"@partylayer/react": patch
---

Transaction flow and journal fixes that keep a payment that may have committed from being forgotten or resent:

- `useTransactionFlow`: a committed update id the wallet pushed before the submit deadline is kept at the deadline and confirmed read-only, and a committed update id pushed before any error (a refusal or a ledger failure included) wins over that error. `reconcile` accepts only a Canton update id (`1220…`) as confirmation.
- The transaction journal merges the pending records stored by another tab instead of overwriting them, keeps the records of a journal it could not load, stores only Canton update ids, and follows other tabs' changes through the `storage` event (optional `TransactionJournal.subscribe`).
- Recent activity never evicts an unresolved record to make room for finished ones, and `useClearRecentTransactions()` keeps unresolved records unless called with `{ includeUnresolved: true }`.
