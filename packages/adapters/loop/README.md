# @partylayer/adapter-loop

> **Default application integration:** `PartyLayerKit` and `ConnectButton` connect Loop
> through Loop's own CIP-0103 provider on Devnet, Testnet and Mainnet. Install
> `@partylayer/react @tanstack/react-query` and follow the
> [quick start](https://partylayer.xyz/docs/quick-start).
> Native provider paths and limits are recorded in the [integration matrix](https://github.com/PartyLayer/PartyLayer/blob/main/docs/wallet-cip0103-matrix.md).

> **Deprecated.** `@partylayer/sdk`'s default client connects Loop through Loop's own
> CIP-0103 provider (`@fivenorth/loop-sdk`) on the generic discovery path, without this
> package. Remove `LoopAdapter` from `adapters`/`additionalAdapters`. Passing
> `new LoopAdapter()` keeps the old path during the deprecation window: it shadows the
> default path, and the two never both initialize Loop on one page.

> **Legacy integration.** This package predates the generic bridge and is kept for
> compatibility; a new wallet should not copy this pattern. New wallets integrate
> through Path A or Path B with no PartyLayer-specific code, see
> <https://partylayer.xyz/docs/generic-bridge>.

<div align="center">

**5N Loop Wallet adapter for PartyLayer**

[![npm version](https://img.shields.io/npm/v/@partylayer/adapter-loop.svg?style=flat-square)](https://www.npmjs.com/package/@partylayer/adapter-loop)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

</div>

---

## Overview

Adapter for the [5N Loop Wallet](https://github.com/fivenorth-io/loop-sdk). Uses the official `@fivenorth/loop-sdk` package which communicates via QR code / popup flow over WebSocket.

> **Note**: `@partylayer/sdk` no longer registers this adapter by default. `getBuiltinAdapters()` still returns it, for a client that passes its own `adapters` list.

---

## Installation

```bash
npm install @partylayer/adapter-loop
```

---

## Usage with SDK

```typescript
import { createPartyLayer } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My Canton dApp' },
});
// Call from your Connect button's click handler.
export async function connectWallet() {
  const wallet = (await client.listWallets()).find(wallet => wallet.walletId === 'loop');
  if (!wallet) throw new Error('loop is unavailable on this network');
  return client.connect({ walletId: wallet.walletId });
}
```

---

## Connection and ledger behavior

The adapter uses Loop's native CIP-0103 provider for connection verification,
restoration and Ledger API requests. A session is accepted only when the wallet
session is connected and its live party and network match the requested session.
Loop's ledger health flag (`isNetworkConnected`) is advisory: Loop sets it to
false whenever its five-second health check fails or is slow, so connect and
restore log it and keep the session, and a ledger request made during the outage
fails with its own error. `canton:devnet` and `canton:da-devnet` identify the same Loop
network; equivalent Testnet, Mainnet and local names are normalized as well.

Loop SDK 0.18 caches its provider against its first initialization. PartyLayer
initializes that singleton once per page, even if this package is loaded twice
(CommonJS and ES module builds), and reuses it across disconnects and recreated
clients. A new adapter instance, for example from a client rebuilt with
`getBuiltinAdapters()`, takes the connection over from an older one unless that
older one is still waiting for the user to approve a connect. One adapter
instance can also be passed to several clients: a restore that starts while the
same instance is restoring the same party and network waits for that restore and
returns its result, instead of reporting no session. The network is
bound per page: changing Loop networks on the same page requires a reload,
because reinitializing the singleton would leave the provider bound to the old
connection. Avoid independently calling `loop.init()` while PartyLayer owns this
integration.

Explicit disconnect revokes the Loop ticket. If the remote revocation fails, the
local Loop session is still cleared, the failure is logged and disconnect
completes. `dispose()` releases an established adapter owner and subscriptions
while retaining its ticket for a new client's silent restoration; disposing or
aborting an unfinished connect cancels its approval flow instead. A restore that
times out (after 15 seconds) or meets a transient error returns no session but
keeps the Loop authorization, so the next connect is silent. Only a definite party or
network mismatch revokes it. A connect that the user already approved, or a
silent reconnect from a saved authorization, is never revoked because of a
timeout, an abort, `dispose()` or a transient error. Ticket revocation is bounded
to 10 seconds; after that Loop is cleared locally and later connects proceed. When Loop rejects a saved
authorization before showing anything, connect clears it and starts one fresh
connection; it never retries after a rejection, a timeout or a new QR.

Ledger requests preserve the body, separate query and path fields, and the
vendor's endpoint restrictions. A query string in `resource` is moved into
`query` (explicit `query` keys win), because Loop rejects it inside the resource.
Modern active-contract `eventFormat` bodies are forwarded without translating
them to legacy filters. Responses use PartyLayer's `{ response: "<JSON body>" }`
shape, the same as other adapters; a `{ response }` envelope from Loop is not
encoded twice. A vendor error is surfaced without retrying through another
endpoint or request format. `session.network` is the network id the application
configured (for example `canton:devnet`), not Loop's alias.

### Transactions

`submitTransaction`, and with it the provider's `prepareExecute`, calls Loop's
CIP-0103 `prepareExecuteAndWait` once. Only the fields Loop accepts are sent
(`commands`, `commandId`, `actAs`, `readAs`, `disclosedContracts`,
`synchronizerId`, `packageIdSelectionPreference`); a command id is generated when
missing. The receipt carries the ledger `updateId`, `completionOffset` and
`commandId`. Outcomes:

| Loop result | PartyLayer result |
|---|---|
| executed with a Canton update id (`1220` multihash) | receipt with `updateId` and `completionOffset` |
| executed with any other id (a UUID, a submission id) | `SUBMISSION_OUTCOME_UNKNOWN` with `details.commandId` |
| failed before reaching the wallet (Loop's own checks, its session check failing, a dead WebSocket that cannot reconnect) | error with `details.stage: 'prepare'`, `submitted: false`, `transactionStatus: 'failed'`, and no `commandId` (that id was not sent) |
| command id already used on this page, where every earlier attempt was refused before signing, rejected by the ledger or never sent | error with `details.stage: 'prepare'`, `submitted: false` and `details.reusedCommandId`: Loop refuses an id it has seen, so retry with a new command id |
| command id already used on this page by an attempt that may have committed, or still in flight | `SUBMISSION_OUTCOME_UNKNOWN` with `details.commandId` |
| 4001 (rejected before signing) | `USER_REJECTED`, `details.transactionStatus: 'rejected'` |
| -32003 (ledger rejection) | `TRANSPORT_ERROR`, `details.transactionStatus: 'failed'` |
| anything else, such as a timeout, -32002 or a signing window closed before the signature reached the page | `SUBMISSION_OUTCOME_UNKNOWN` with `details.commandId`; confirm on the ledger and do not resubmit |

Loop keeps every command id it has seen for the transaction timeout plus ten
minutes. To retry a command that was refused, prepare it with a new command id.

The adapter never resubmits. Its `txStatus` events report `pending`, `signed`
(with Loop's `{ signature, signedBy, party }` as `payload`; PartyLayer's client
reports it as `submitted`), `committed` (with `updateId` and `completionOffset`), `rejected` (refused
before signing) and `failed` (ledger rejection), once per transaction. `sessionExpired` fires when the Loop session ends after connect
(ticket revoked, authorization lost, or the account or network changed).

`requestTransfer` runs the two steps of Loop's own `transfer` separately. Loop's
backend first prepares the transfer command from the intent; a failure there
sent nothing and is reported with `details.stage: 'prepare'` and
`submitted: false`. The prepared command is then sent once, in wait mode, under a
generated command id. A refusal before the wallet signs is `USER_REJECTED`. A
failure the wallet reports has `details.transactionStatus: 'failed'`. A timeout,
a closed window, a lost session or a refusal after signing is
`SUBMISSION_OUTCOME_UNKNOWN` with `details.commandId`; confirm it on the ledger
and do not resubmit.

Only a Canton update id (`1220` followed by 64 hex digits) is reported as
`updateId` or in a `committed` event, on every path including the legacy submit
and `requestTransfer`; a submit or transfer that returns any other value is
`SUBMISSION_OUTCOME_UNKNOWN`. A command or submission ID is never substituted
for an update ID. The adapter does not
retry writes.

## Links

- [GitHub Repository](https://github.com/PartyLayer/PartyLayer)
- [Loop SDK](https://github.com/fivenorth-io/loop-sdk)
- [Report Issues](https://github.com/PartyLayer/PartyLayer/issues)

---

## License

MIT
