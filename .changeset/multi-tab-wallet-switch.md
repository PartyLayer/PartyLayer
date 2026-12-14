---
'@partylayer/sdk': patch
---

A wallet switch in one tab is now followed by the other tabs. Before, with a CIP-0103 wallet (announced extension or discovery wallet), the other tab dropped to disconnected and asked its old wallet to disconnect. It now ends its old session locally, with no wallet disconnect, and restores the new wallet's session without a prompt. A logout in another tab also no longer sends a disconnect from this tab.
