---
'@partylayer/core': minor
---

`OfficialProviderAdapter` gains an optional `requestTransfer(intent, { partyId, network })` member. A wallet on the generic discovery path that can build, show, sign and execute a transfer from an intent implements it, and the SDK's discovery bridge then offers `client.requestTransfer` and the `transfer` capability. Existing adapters are unaffected.
