---
'@partylayer/core': patch
'@partylayer/sdk': patch
'@partylayer/provider': patch
'@partylayer/adapter-loop': patch
'@partylayer/adapter-console': patch
'@partylayer/react': patch
---

Verify live Vala and Cauri sessions after hosted approval, and allow cancelled
wallet connections to be retried. Reuse Loop's native CIP-0103 provider across
client recreation. Preserve Ledger API query parameters and distinguish
transaction failures, submission acknowledgements, and ledger update IDs.
Discard stale React wallet discovery, approval and Console transport results.
Expose Console’s native Ledger API and pass ledger request bodies, paths and
queries through the official Walley provider.
Keep Walley's reviewed ledger capability available when restoring a wallet
session from an earlier cached catalog.
