---
'@partylayer/sdk': patch
---

A registry announce entry can now set `adapter.config.announceChannel: true` so the SDK talks to that wallet only over the target channel it announced, even when the wallet also owns `window.canton`. Over the channel, wallet errors keep their JSON-RPC codes: a failure after the wallet had a command is reported as SUBMISSION_OUTCOME_UNKNOWN instead of a plain transport error, and a submit the wallet never answers ends at the 10-minute approval limit instead of waiting forever. No published registry entry sets it yet, so current wallets connect exactly as before.
