---
'@partylayer/sdk': patch
---

When a native wallet is retired by a switch or released for a proprietary wallet, its hosted adapter's optional `release()` now runs before teardown, so a hosted wallet's stored session (for example Vala's token) does not outlive the switch and slow its next connect. Best effort and only for the retired wallet.
