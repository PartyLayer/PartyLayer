---
'@partylayer/adapter-loop': patch
---

Loop submissions that never reached the wallet are now reported as preparation failures (`details.stage: 'prepare'`, `submitted: false`) instead of `SUBMISSION_OUTCOME_UNKNOWN`. This covers a failed Loop session check, a failed network request before sending, and a WebSocket that could not reconnect. Loop refuses a command id it has already seen on the page. When every earlier attempt with that id was refused before signing, rejected by the ledger or never sent, the retry is now a preparation failure that asks for a new command id. It was previously reported as an unknown outcome. If an earlier attempt may have committed, the retry is still `SUBMISSION_OUTCOME_UNKNOWN`. A closed signing window also stays `SUBMISSION_OUTCOME_UNKNOWN`: Loop cannot tell whether the user signed before closing it.
