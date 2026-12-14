---
"@partylayer/react": patch
"@partylayer/vue": patch
---

Vue `useChoice` never retries an exercise, whatever the query client's mutation `retry` default, matching React: a lost response can follow a ledger write. React `useSignMessage` no longer retries either, so a refusal does not reopen the wallet prompt.
