---
'@partylayer/react': minor
---

`useWalletTokenHoldings` and `useWalletTokenHoldingsV2` read the wallet's ledger proxy less often by default: a snapshot stays fresh for 30 seconds (`staleTime: 30_000`) and is not read again when the window regains focus (`refetchOnWindowFocus: false`).

Each holdings read is two requests to the connected wallet's ledger proxy, which may rate limit them. With TanStack Query's own defaults every mount, focus and reconnect read again. Holdings change only when a transaction for the party commits, so refetch after your own transaction completes. Both values can still be set through the hook's `query` option, and a failed read is still never retried. A rate limited read fails with `RATE_LIMITED` (`RateLimitedError`).
