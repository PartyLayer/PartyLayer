---
'@partylayer/adapter-nightly': patch
---

Nightly no longer advertises the `events` capability. Its injected interface emits no transaction or session events, so an app that requires `events` is no longer offered a wallet that cannot deliver them.
