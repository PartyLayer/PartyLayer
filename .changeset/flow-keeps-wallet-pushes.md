---
"@partylayer/react": patch
---

`useTransactionFlow` no longer loses what a wallet reports while its submit call is still running. A `failed` or `rejected` the wallet itself pushes for the command now ends the record when the call settles with only an acknowledgement, an unknown outcome or an error without a verdict (or at `submitTimeoutMs`), instead of leaving it `unknown`. A committed update id the wallet pushed is kept when the call then fails with an unknown outcome: the record moves to `submitted` with that update id and is confirmed read-only, never sent again.
