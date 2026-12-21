---
'@partylayer/core': minor
'@partylayer/provider': patch
'@partylayer/sdk': minor
'@partylayer/react-native': patch
---

A wallet ledger proxy that refuses reads for too many requests is now reported as `RATE_LIMITED` (`RateLimitedError`), on every wallet.

Wallet reads (`client.ledgerApi`, `useLedgerApi`, `createWalletLedgerReader`, the holdings hooks) go through the connected wallet's own ledger proxy, which may rate limit them. Until now such a refusal reached the app as `TRANSPORT_ERROR`, and on the `asProvider()` bridge path as `INSUFFICIENT_TRAFFIC`, which told users to top up traffic they did not need.

- New error code `RATE_LIMITED` and class `RateLimitedError` (`retryable: true`), exported from `@partylayer/core` and `@partylayer/sdk`. `details.rpcCode` and `details.httpStatus` keep what the wallet reported. Nothing was read or written and the session stays connected. PartyLayer never retries it.
- Recognised signals, read from the shipped wallet SDKs: CIP-0103 `-32005`, which 5N Loop's SDK and the reference CIP-0103 transport send for an HTTP 429 and which the Console, Send, Supanova and Vala SDKs define or pass through from the wallet; and an HTTP 429 named in the SDK's error message (Walley, Cauri, Supanova). An HTTP 413 sent as `-32005` is not a rate limit. A wrapped error is read through its `cause`.
- `toPartyLayerError` (`@partylayer/provider`) maps a bare `-32005` answering a method that dispatches no command to `RATE_LIMITED` (an HTTP 413 to `INVALID_REQUEST`). Answering `prepareExecute`, `prepareExecuteAndWait` or an unnamed method it stays `INSUFFICIENT_TRAFFIC`, and on submissions nothing changes in the SDK either.
- Remote wallets (`createRemoteWalletAdapter`): an HTTP 429 is CIP-0103 `-32005`, as the reference transport sends it, and a rate limited restore keeps the saved session instead of dropping it.
- Concurrent identical wallet ledger reads for the same session (any GET, and the active-contracts, completions and update-by-id POST reads) are sent to the wallet once and every caller gets the answer. Only the in-flight request is shared: nothing is cached, and writes, other sessions and other networks are never shared.
- `@partylayer/react-native` bundles the SDK client, so its headless client gets the same `RATE_LIMITED` reporting and read sharing.
