---
'@partylayer/sdk': minor
---

Add `parseLedgerApiResponse(value)` and `readLedgerOffset(value)`. They turn any wallet's `ledgerApi` answer into the JSON Ledger API body: a plain object, a JSON string, `{ response }` / `{ body }` / `{ result }` envelopes nested up to three levels, and envelopes that also carry `status`, `headers` or JSON-RPC fields. A non-2xx envelope, an ambiguous envelope or a conflicting offset throws. `readLedgerOffset` accepts `offset`, `Offset` or `ledgerEnd.offset` as a number or digit string. The wallet ledger reader now uses them, so `{ response, status: 200 }` envelopes no longer fail.
