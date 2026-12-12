---
'@partylayer/adapter-nightly': patch
---

A Nightly transfer the wallet approved is no longer reported as failed when the account changes afterwards: the post-approval account check that discarded the update id is gone (the pre-submit checks stay). Approval without an update id is now `SUBMISSION_OUTCOME_UNKNOWN`, not a plain failure. `submitTransaction` reads results through core's shared receipt contract and keeps the application's command id. Ledger API is advertised only when the provider has a `ledgerApi` method; a generic `request` alone no longer counts.
