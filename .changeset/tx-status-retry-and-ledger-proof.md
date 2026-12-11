---
'@partylayer/sdk': patch
---

A resubmission that reuses a command id (for example after the user rejected the first attempt) reports its own `tx:status` again. `requestTransfer` and wallet `executed` events report `committed` only when a Canton update id proves it, otherwise `submitted`. A native wallet release that fails for a reason other than a busy owner is logged once instead of being retried without end.
