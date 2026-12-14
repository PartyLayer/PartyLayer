---
"@partylayer/sdk": patch
---

Wallet ledger reader hardening:

- `confirmTransaction` and `resolveCommand` count only a Canton update id (`1220…`) as proof of a commit. A command id or UUID given as the update id is treated as absent: the reader searches the completions after `beginExclusive`, or answers `unknown`, and no longer throws.
- The completions search keeps paging past a page a proxy capped below `limit`, until it reaches the ledger end, and says so when the wallet's completions carry no offsets.
- A committed completion of the command id is reported `committed` even when an earlier submission with the requested `submissionId` was rejected.
- `confirmTransaction` accepts `completions: { limit, streamIdleTimeoutMs, maxPages }`.
- `parseLedgerApiResponse`, `client.ledgerApiJson` and the reader throw a Canton JSON API error body or a JSON-RPC error envelope with its code instead of returning it as data, and the completions search accepts a newline-delimited JSON body.
- A holdings snapshot skips empty elements and fails with `reason: 'reassignment_in_flight'` when a holding is moving between synchronizers, instead of a generic error.
