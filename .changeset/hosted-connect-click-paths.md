---
'@partylayer/sdk': patch
---

Connecting hosted and remote wallets from a custom picker is more reliable:

- `client.connect({ walletId, requiredCapabilities })` and `allowWallets` now keep the prewarmed connection, so the wallet window opens inside the click instead of being blocked by Safari and Firefox.
- A click while the saved session is still restoring, or while the previous wallet is disconnecting, now waits and connects instead of failing with an uncoded error. A second click while a wallet window is already opening gets a coded `TRANSPORT_ERROR` (`details.busy: true`) and an `error` event.
- `prepareConnect().connect` can be used again after a disconnect or wallet switch.
