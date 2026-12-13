---
'@partylayer/react': minor
---

WalletModal and hook lifecycle fixes for popup wallets and wallet switches:

- A blocked approval window (`POPUP_BLOCKED`) now shows "{Wallet} window was blocked by the browser" with an "Open {wallet}" button that reopens the wallet inside its own click, instead of "Connection was cancelled".
- WalletModal re-warms connect plans (`client.prewarm()` when available, otherwise `listWallets()`) when it opens and after a failed or cancelled attempt, so the next click opens popup wallets synchronously.
- `onConnect` fires as soon as the wallet connects; only `onClose` waits for the success animation, so hosts that close the modal on the session event no longer lose it.
- `ConnectButton` keeps the picker open on its network-mismatch view when the session is on the wrong network.
- `PartyLayerProvider` applies the newest wallet list it has received (a failed refresh no longer discards the initial list), always ends `isLoading`, and no longer keeps a dismissal (`USER_REJECTED`) in `useWallets().error`.
- `useConnect().connect()` returns the in-flight promise for a duplicate call instead of `null`.
- `useAccountEffect` fires `onConnect` again when the SDK session switches from wallet A to wallet B without a disconnected state in between.
- `useLedgerApi` discards a result when the wallet session changed while the read was in flight.
- `useTransactionFlow` records a user rejection (`USER_REJECTED`/4001, unless the wallet reports it was already submitted) as `rejected` even when the wallet also reports `transactionStatus: 'rejected'` (Loop), any other explicit failed/rejected verdict, or an error stating `details.submitted === false`, as `failed`, `SUBMISSION_OUTCOME_UNKNOWN` as `unknown`, and accepts an optional `submitTimeoutMs` that records `unknown` and releases the pending lock without cancelling or resubmitting. `TransactionToast` never shows an unknown outcome as a failure.
- `useTransactionFlow` (and `useReviewedTransaction`/`TransferForm`) accept an opt-in `blockWhileUnknown` that refuses a new submission with `UnresolvedTransactionError` while an earlier one for the same wallet/party/network is `unknown` (journal records included). New `hasUnresolved` and `acknowledgeUnknown(id)`; `TransactionFlowRecord.acknowledged`.
