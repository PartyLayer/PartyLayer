---
'@partylayer/sdk': patch
---

Fixes for wallet reads and telemetry under rate limits and outages:

- Remote wallets (`createRemoteWalletAdapter`): a saved session is no longer dropped at reload when the wallet still accepts it but reports its network as down (`isNetworkConnected: false`, for example while its ledger is rate limited). The restore is retried later, as after an offline reload, and no `session:expired` is emitted.
- `createWalletLedgerReader`: when `confirmTransaction` or `resolveCommand` cannot read the ledger end during the completions search (rate limited, or no answer), the result is `unknown` with a reason that says so, instead of `failed` or "No completion for this command yet". A wallet that does not serve the ledger end at all behaves as before.
- `MetricsTelemetryAdapter` (`telemetry: { enabled: true, endpoint }`): it posts only when there are new events, instead of sending the same totals on every interval; a refused post (such as an HTTP 429) keeps the events for the next one; and an adapter destroyed right after it was created no longer leaves a timer posting in the background.
