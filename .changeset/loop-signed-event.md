---
'@partylayer/adapter-loop': minor
---

The Loop adapter's `txStatus` event now reports Loop's `signed` step as `status: 'signed'`, with the wallet's `{ signature, signedBy, party }` as `payload` (new `LoopSignedPayload` type). It was reported as `submitted` and the signature was dropped. Code that listens to the adapter directly can show "signed, waiting for the ledger". PartyLayer's client still reports this step as `submitted`.
