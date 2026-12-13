---
'@partylayer/adapter-cantor8': patch
---

Cantor8 sessions now survive a reload only when they still work. After a reload the adapter re-checks the wallet's stored login (same party, not expired, still accepted by the wallet backend) without opening a window; otherwise the session is not restored, instead of showing connected while every call fails. Disconnect now also removes the wallet's stored login after a reload. Connect no longer silently reuses an expired or refused stored login: it opens the wallet window so the user can sign in and choose an account.
