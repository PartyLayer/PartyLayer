---
"@partylayer/sdk": patch
---

- A submission without a command id (through `client.submitTransaction` or `asProvider()`), or a typed transfer, that is identical to one still waiting for the wallet is refused before it is sent, as `SUBMISSION_OUTCOME_UNKNOWN` with `reason: 'identical_request_in_flight'`. A double click no longer pays twice on a wallet that signs without a prompt.
- `tx:status` only moves forward for a command: a `pending` or `submitted` the wallet repeats after a later status is no longer reported.
