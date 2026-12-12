---
'@partylayer/adapter-loop': patch
---

An app that passes one Loop adapter instance to several clients, for example across a React StrictMode remount, no longer loses the saved session. A second restore that started while the first was still running returned no session, so that client deleted the saved session and emitted `session:expired`. It now waits for the running restore of the same party and network and returns its result.
