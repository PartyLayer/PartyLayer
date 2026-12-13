---
"@partylayer/react": patch
---

The pending transaction journal now checks each stored record on its own. One expired, damaged or duplicate record is skipped and the rest are restored, so `blockWhileUnknown` keeps blocking a resend while an earlier submission is still unresolved. A record dated in the future (the device clock moved back) is kept, dated now, instead of being thrown away.
