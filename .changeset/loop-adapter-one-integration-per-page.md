---
'@partylayer/adapter-loop': patch
---

`LoopAdapter` now refuses to connect or restore, with a clear error, when PartyLayer's generic Loop path has already initialized Loop on the same page, instead of initializing Loop a second time and leaving Loop's provider failing until a reload. Loop supports one initialization per page; use one Loop integration per page, or reload before switching.
