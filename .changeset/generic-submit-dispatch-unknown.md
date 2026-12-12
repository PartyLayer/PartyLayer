---
'@partylayer/sdk': patch
---

Generic CIP-0103 submits (discovery and announce wallets): a timeout, transport failure, JSON-RPC internal/server error, abort or `delivered` disconnect after the request reached the wallet is now `SUBMISSION_OUTCOME_UNKNOWN` with the command id, not a failure. User rejection, unauthorized, method not found, invalid params, a disconnect before sending and typed refusals stay definite. An announce wallet's `mapError` never remaps an unknown outcome.
