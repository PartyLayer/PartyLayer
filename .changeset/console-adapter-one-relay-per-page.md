---
'@partylayer/adapter-console': patch
---

`ConsoleAdapter` now refuses to load Console's SDK, with a clear error, when PartyLayer's generic Console mobile path has already loaded Console's newer SDK on the same page. The two SDK versions keep their mobile relay session in the same browser storage and draw their QR code in the same element, so they cannot run on one page. Nothing changes for an app that does not use the generic Console mobile path, which no registry channel offers yet; use one Console integration per page, or reload before switching.

The mobile relay session also outlives the page. While PartyLayer's generic Console mobile path may have one stored on the site, it keeps the `partylayer:console-mobile:relay-session` localStorage marker, and `ConsoleAdapter` refuses to load Console's SDK while that marker is set, because the older SDK would pick the stored session up and send every call, extension calls included, to the phone. Disconnecting Console mobile clears the marker. The adapter does not delete the stored session itself, since the user may still want it.
