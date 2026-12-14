---
'@partylayer/sdk': patch
---

The `SendAdapter` re-export is marked deprecated. Send Connect speaks CIP-0103 natively and the default client already connects it through the generic announce path; remove `SendAdapter` from `adapters` or `additionalAdapters`. The export keeps working for one more minor.
