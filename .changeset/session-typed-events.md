---
"@partylayer/session": patch
---

`store.on(name, handler)` narrows the event to the one named, so `store.on('reconnect:scheduled', (e) => e.attempt)` compiles under strict TypeScript, as the README shows. Handlers typed for the whole `SessionEvent` union keep working.
