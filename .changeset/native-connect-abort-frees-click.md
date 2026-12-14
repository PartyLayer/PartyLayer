---
'@partylayer/sdk': patch
---

Switching wallets in a custom picker works in one click. When the app aborts a pending connect to a generic CIP-0103 wallet (through the `signal` it passed) and starts a connect to another wallet in the same click, the second wallet now opens at once, inside the click. Before, the first attempt still counted as in progress: the second connect was refused as busy, or its window opened late and was blocked as `POPUP_BLOCKED`. A connect refused because another one is still open (`details.busy`) no longer emits an `error` event, since the pending connect goes on.
