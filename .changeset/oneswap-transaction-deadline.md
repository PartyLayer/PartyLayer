---
"@partylayer/sdk": patch
---

OneSwap (hosted profile): a transaction approval is no longer cut off after 60 seconds by default; the request now waits up to 10 minutes, as for browser extensions. When the outcome is unknown, the error no longer reports the app's command id as the command's (OneSwap chooses its own, so the ledger cannot be searched by it): it carries `reason: 'wallet_assigned_command_id'` and the app's id as `requestCommandId`.
