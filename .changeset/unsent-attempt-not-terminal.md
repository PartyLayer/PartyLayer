---
'@partylayer/sdk': patch
---

A submission that fails before sending anything, with an error that names no command (for example a wallet session check that fails first), no longer marks its command id as failed on `tx:status`. Another submission of the same command id may still commit, and its `committed` status is now reported instead of being suppressed.
