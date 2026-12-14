---
'@partylayer/session': patch
---

With `broadcast` on, a successful `connect()` in one tab now reaches the other tabs. Before, only a disconnect, a party change and a network change were broadcast, so a tab that had been disconnected stayed disconnected after another tab connected. A receiving tab that is not already showing that party reads its provider's live session, as `restore()` does; it never asks the wallet to connect, so no prompt opens in that tab.
