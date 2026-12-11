---
'@partylayer/sdk': patch
'@partylayer/adapter-bron': patch
'@partylayer/adapter-cantor8': patch
---

Hosted and popup wallets now report a window the browser blocked as `POPUP_BLOCKED` (Vala, Walley, Cauri, Supanova, OneSwap, Bron, Cantor8), never as a user rejection or transport error; retry `connect` from a new click. A connect window closed before approval ends the attempt within about half a second as a user cancellation (OneSwap no longer reports it as a transport error). A transaction whose command the wallet may already hold is reported as `SUBMISSION_OUTCOME_UNKNOWN` instead of a rejection when its window closes or times out (Walley after delivery, Cauri after the command was created, OneSwap after dispatch). Supanova accepts CAIP-2 network ids such as `canton:devnet`, confirms an approved connection with `status` within 15 seconds instead of waiting indefinitely, and closes its approval window on teardown.
