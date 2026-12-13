---
'@partylayer/sdk': patch
---

Vala: after a login proven by the attempt's own auth-success message and a non-empty primary account, `status` answers the live connection for up to 10 s while Vala's own status still lags (or until it turns live), so the session owner's identity check no longer fails the connect or clears the new token. It never applies to another connection, a restored session, or after a 401/4100/4900; after the window the wallet's real status is reported.
