---
'@partylayer/provider': patch
---

The CIP-0103 bridge no longer forwards a `txChanged` event that names no command id. It used the event's ledger update id as the `commandId` instead, so a dApp could match the event to the wrong command.
