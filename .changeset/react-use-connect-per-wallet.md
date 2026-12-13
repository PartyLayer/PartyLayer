---
'@partylayer/react': patch
---

`useConnect().connect({ walletId })` for a different wallet while another connect is pending now cancels the pending attempt and starts the new wallet's connect inside the same click. Before, it returned the first wallet's pending promise, so the second wallet never opened. A repeated click on the same wallet still returns the attempt that is already running.
