---
'@partylayer/sdk': patch
---

A native wallet the client no longer uses is released once the native owner is idle. Before, a switch to a proprietary wallet while the owner was busy (restore, probe or another native connect) only logged the failed release, and a superseded native connect that succeeded was never released, so the owner kept the old wallet attached.
