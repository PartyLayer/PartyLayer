---
'@partylayer/testing': patch
---

`mockWalletInjectionScript()` takes `connected`, `persist` and `scenarios` options. `persist: true` keeps the mock's connection across reloads and tabs of the origin, as an extension does, so a reload or second-tab restore test works; `scenarios` fails chosen methods (`connect`, `disconnect`, `signMessage`, `submitTransaction`, `ledgerApi`) with a preset such as `'userRejected'` or `'outcomeUnknown'`.
