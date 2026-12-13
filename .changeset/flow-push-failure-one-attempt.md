---
"@partylayer/react": patch
---

`useTransactionFlow` no longer lets a wallet's pushed `failed` or `rejected` for a command end a different attempt with the same command id. Such a push names only the command, so after an earlier attempt (for example one that passed `submitTimeoutMs` and was acknowledged) it may be that attempt's outcome. A record now ends on a pushed failure only while it is the only record with its command id, and only for the call it was received during; otherwise a resent command keeps `submitted` (acknowledgement) or `unknown`. A pushed committed update id is handled as before.
