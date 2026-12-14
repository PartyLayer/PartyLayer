---
'@partylayer/react': patch
---

`ConnectButton` no longer renders a disabled "Connecting..." on the server and at first paint for every visitor. While a saved session is being restored it now shows the plain "Connect Wallet" button, disabled and `aria-busy`, and switches to "Connecting..." only when the restore takes longer than 300 ms, so a first visit never shows it.
