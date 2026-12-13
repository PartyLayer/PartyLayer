---
'@partylayer/adapter-console': patch
---

`ConsoleAdapter.on()` now returns a real unsubscribe. The Console SDK's event listeners cannot be removed, so the adapter installs each vendor stream once and fans events out to its own handlers; unsubscribing removes the handler, so rebinding a session no longer leaks a listener.
