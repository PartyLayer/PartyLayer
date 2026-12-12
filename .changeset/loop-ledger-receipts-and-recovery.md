---
'@partylayer/adapter-loop': minor
---

Loop submissions now return the ledger update, and transient restore failures no longer sign the user out.

- `submitTransaction` (and the provider's `prepareExecute`) calls Loop's native `prepareExecuteAndWait` once. Receipts include `updateId`, `completionOffset` and `commandId`. A preparation failure reports `details.stage: 'prepare'` and `submitted: false`. 4001 maps to `USER_REJECTED`, -32003 to a failed transaction, and an ambiguous result to `SUBMISSION_OUTCOME_UNKNOWN` with the command id. Only a Canton update id (`1220` multihash) becomes `updateId` or a `committed` event; any other value is `SUBMISSION_OUTCOME_UNKNOWN`, on the legacy submit and `requestTransfer` paths too. A reused or still in-flight command id is `SUBMISSION_OUTCOME_UNKNOWN`, never failed. Nothing is resubmitted. The adapter emits `txStatus` (pending, submitted, committed, rejected for a refusal before signing, failed for a ledger rejection) and `sessionExpired`.
- A restore that times out (now after 15 s) or sees a transient Loop condition keeps the Loop authorization. A connect the user approved is not revoked on a transient failure. A silent reconnect from a saved authorization is not revoked on a timeout, abort or dispose. Ticket revocation is bounded to 10 s. Only an explicit disconnect or a definite party or network mismatch revokes it.
- A recreated client with new adapter instances takes over the page's Loop connection instead of failing with "Another Loop adapter owns the connection". The Loop runtime is shared through a global symbol, so dual CommonJS/ES module loads initialize Loop once.
- A connect during the startup restore retires the restore, and a connect right after a cancel waits for its cleanup. Disconnect logs a failed remote revocation instead of throwing. A saved authorization that Loop rejects before showing anything is replaced by one fresh connect.
- `ledgerApi` moves a query string in `resource` into `query` and no longer double-encodes a `{ response }` envelope.

Migration: the Loop network is bound per page; switching Loop networks still requires a page reload. `session.network` is now the network id your app configured (for example `canton:devnet`), not Loop's alias (`devnet`). Receipts now include `updateId`; use it to confirm on the ledger rather than the command id.
