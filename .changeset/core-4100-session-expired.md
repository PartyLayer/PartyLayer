---
'@partylayer/core': patch
---

A wallet error with CIP-0103 code 4100 (unauthorized) now maps to `SESSION_EXPIRED` instead of `TRANSPORT_ERROR`. An app can tell a session the wallet no longer holds apart from a network failure and ask the user to reconnect. The wallet's own message is kept.
