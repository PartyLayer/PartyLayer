---
'@partylayer/sdk': patch
---

Popup and remote CIP-0103 wallets reached through the generic discovery bridge get the same window rules as the reviewed hosted wallets, with no wallet-specific code:

- A blocked login window is `POPUP_BLOCKED`, not the vendor's own rejection.
- A login window closed before approval ends the connect as `USER_REJECTED` after a short grace, instead of holding the picker until the vendor's own timeout. An approval message from the wallet's registry host keeps the attempt alive.
- A connect that is cancelled, times out or fails closes the window it opened, for every discovery wallet. A cancelled or timed-out connect no longer leaves an approval window open that could still approve.
- A transaction window that the wallet reports closed is `SUBMISSION_OUTCOME_UNKNOWN`, never a definite failure.
