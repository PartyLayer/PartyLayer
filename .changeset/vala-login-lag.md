---
'@partylayer/sdk': patch
---

Vala: after this attempt's own login, a lagging `status` is retried for about 3 s (through errors too), and if it still lags a non-empty `getPrimaryAccount` proves the new session. Neither applies without that attempt's auth-success message.
