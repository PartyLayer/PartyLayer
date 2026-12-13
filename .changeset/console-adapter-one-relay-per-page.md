---
'@partylayer/adapter-console': patch
---

`ConsoleAdapter` now refuses to load Console's SDK, with a clear error, when PartyLayer's generic Console mobile path has already loaded Console's newer SDK on the same page. The two SDK versions keep their mobile relay session in the same browser storage and draw their QR code in the same element, so they cannot run on one page. Nothing changes for an app that does not use the generic Console mobile path, which no registry channel offers yet; use one Console integration per page, or reload before switching.
