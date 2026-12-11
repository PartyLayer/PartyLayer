---
'@partylayer/sdk': patch
---

Vala: a transaction whose window closes, or whose five-minute wait ends, after Vala created the command is now `SUBMISSION_OUTCOME_UNKNOWN` with the command id, never a user rejection; only a refusal before Vala accepted the command stays a rejection. A stored Vala token the wallet no longer accepts is checked silently while the wallet list prepares and dropped, and if it is only discovered on click the same attempt opens the login window (or reports `POPUP_BLOCKED` so the next click opens it). A refused ledger, signing or submit call that `status` confirms as a lost session now ends the PartyLayer session.
