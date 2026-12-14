---
"@partylayer/react": patch
---

`TransferForm` and `TransferInbox` no longer forget a transfer whose outcome is unknown after a reconnect of the same account or a reload: they block a new send while any outcome for the current wallet, party and network is open, and show "Check status" and "I checked: it did not go through" to resolve it. Without a `confirm` reader, `TransferForm` offers "New transfer" after a submitted transfer instead of locking for good. `useReviewedTransaction` keeps its last transaction across a reconnect of the same account and adds `clearResult()`.
