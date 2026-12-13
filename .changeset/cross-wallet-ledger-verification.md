---
'@partylayer/sdk': minor
'@partylayer/react': patch
---

Keep ledger reads scoped to the connected party. Support named ledger filters
and wallets that require package names in holdings queries, while validating
responses against the configured deployment. Reject conflicting update IDs and
accept equivalent Canton network IDs in authorized application and React reads.
