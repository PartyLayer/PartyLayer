---
"@partylayer/adapter-walletconnect": patch
"@partylayer/adapter-send": patch
---

WalletConnect and Send now report a failed submit the same way as every other CIP-0103 wallet. A -32003 from the wallet is a definite failure (`transactionStatus: 'failed'`, a `tx:status failed`, and -32003 on `asProvider()`) instead of a transport error, and an ambiguous error after the request was sent is SUBMISSION_OUTCOME_UNKNOWN, so it is never shown as a failure that invites a resend.
