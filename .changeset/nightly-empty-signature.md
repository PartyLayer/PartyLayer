---
"@partylayer/adapter-nightly": patch
---

`NightlyAdapter.signMessage` rejects an approval that carries no signature with `TRANSPORT_ERROR` instead of returning an empty signature.
