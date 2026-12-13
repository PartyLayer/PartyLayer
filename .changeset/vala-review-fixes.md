---
'@partylayer/sdk': patch
---

Vala: a transient status failure after a fresh login no longer wipes the new token (only a status that proves the session dead clears it). A transaction's outcome is decided only by events that name its own command; a session-wide event for another command, or one without a command id, never marks it failed or succeeded, and a vendor result for a different command is an unknown outcome. A dead token on a restored session is now announced so the client expires it.
