---
'@partylayer/sdk': patch
---

Vala, Cauri and Supanova ledger reads are switched on by the SDK's own wallet loaders instead of a registry `capabilities.ledgerApi` flag. Published SDKs up to 0.22.x honour that flag but strip `query` from `ledgerApi` calls, so the registry no longer carries it for these wallets; an explicit registry `false` still switches reads off.
