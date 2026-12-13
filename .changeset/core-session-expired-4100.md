---
'@partylayer/core': patch
---

A CIP-0103 4100 (unauthorized) wallet error now maps consistently. It is recognised when the code sits at `error.code` as well as `code`, and it is a `SessionExpiredError`, so `instanceof SessionExpiredError` holds. During connect, where no session exists yet, 4100 keeps its earlier mapping, so a hosted wallet that never became ready no longer reads as "Session expired". `SessionExpiredError` also accepts an optional wallet message, cause and details.
