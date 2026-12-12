---
'@partylayer/sdk': minor
---

`submitTransaction` applies the shared receipt contract to every adapter, including the legacy Console, Nightly and Loop paths: `updateId` (and `tx:status` `updateId` / `txId`) is only ever a Canton update id, and `completionOffset` only accompanies one. A UUID or other value the wallet called an update id is left out, an opaque one is kept as `reportedUpdateId`, and the status stays `submitted`. A user refusal before anything was submitted now emits `tx:status` `rejected`, once per command.
