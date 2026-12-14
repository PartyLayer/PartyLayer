# Typed transfer

`requestTransfer` asks the connected wallet to make a transfer. The application
says what it wants; the wallet does everything else.

```ts
const result = await client.requestTransfer({
  receiver: 'party::bob',
  amount: '10.5',
  instrumentId: { admin: 'party::registry', id: 'CC' },
  meta: { memo: 'invoice-7' },
  executeBefore: '2026-12-31T23:59:59Z',
});

result.updateId; // the real ledger update id
```

One call, one result. In between, the wallet builds the command from the intent
using its own view of what a transfer means, prepares it against the validator it
is connected to, decodes it and shows the user the recipient, the instrument and
its issuer, the amount and any metadata that will be written, takes the user's
approval, signs, executes, and reports the update id.

Your application never holds the prepared transaction, never sees the hash before
the user does, and cannot substitute anything between the display and the
signature.

## Why this is not `ledgerApi`

PartyLayer also exposes `ledgerApi()`, a generic proxy to the JSON Ledger API
with a free-form resource path. You could point it at the interactive-submission
endpoints yourself. Do not.

A generic proxy that can reach prepare and execute is, in effect, a request to
sign arbitrary bytes. The wallet cannot decode what the application asked for, so
it cannot render a meaningful confirmation, so the user approves a hash.

Ethereum removed exactly this capability twice. MetaMask deleted `eth_sign` on
1 August 2024. Safe removed it from its interface on 24 February 2025, three days
after the Bybit incident, in which the approvals recorded were signatures whose
contents the signer could not read. EIP-712 and later ERC-7730 exist because,
without structure, a wallet has nothing to show but a hash.

A wallet's core job is to be the place where a human sees what they are agreeing
to. An interface that makes that impossible is not a shortcut; it removes the
wallet's reason to exist.

`ledgerApi` is unchanged and still there for reads. Transfers go through
`requestTransfer`.

## Ask before you call

Not every wallet implements it. Ask, rather than calling and handling the failure:

```ts
const session = await client.getActiveSession();
if (session?.capabilitiesSnapshot.includes('transfer')) {
  // offer the transfer action
}
```

Or require it up front, and let the picker filter to wallets that have it:

```ts
await client.connect({ requiredCapabilities: ['transfer'] });
```

Calling it on a wallet without the capability throws `CapabilityNotSupportedError`.

## The intent

| Field | | |
|---|---|---|
| `receiver` | required | The receiving party (Daml `Party`). |
| `amount` | required | A decimal **string**. Never a JS `number`. |
| `instrumentId` | required | `{ admin, id }` — the instrument and the party that issues it. |
| `meta` | optional | String-to-string metadata (Daml `Metadata`). |
| `executeBefore` | optional | ISO 8601 deadline (Daml `Time`). |

`amount` is a string because a JS `number` cannot represent a large or precise
`Decimal` losslessly. Passing a number is rejected rather than coerced — silently
changing the amount the user is about to approve would be worse than failing.

`instrumentId` carries the issuing `admin` separately from the `id` so the
wallet's confirmation can name who issues the instrument. Two instruments can
share a symbol; naming one without its issuer does not tell the user enough to
decide.

If you already read holdings with `useTokenHoldings`, its `instrumentId` has the
same shape and can be passed straight through.

### What the intent deliberately does not have

**No `sender`.** The acting party comes from the active session. A
caller-supplied sender is a way to ask the wallet to act as somebody else.

**No `inputHoldingCids`.** The wallet chooses which of its own holdings to spend.
`@partylayer/react`'s `TokenTransfer` type has this field because it belongs to
the Model 2 path, where your dApp owns the write and picks the holdings. Here the
wallet owns the write.

**No approval flag.** There is no option that suppresses the user's confirmation.
Unknown keys are dropped by `toTransferIntent()` before any adapter sees them, so
an extra field cannot be smuggled through to a wallet that might honour it.

## The result

```ts
interface TransferResult {
  updateId: string;          // always real
  commandId?: string;        // when the wallet surfaces one
  completionOffset?: number; // when the wallet reports it
  partyId: PartyId;          // the session's party, which signed
}
```

`updateId` is required and is the ledger's own identifier for the committed
update. An adapter that cannot obtain one throws. It does not substitute a
command id, a submission id, a signature, or a generated string: a field named
`updateId` holding something else will eventually be shown to somebody as
evidence.

So handle the error. A rejected approval, a failed execution and a missing update
id all reject rather than resolving with a placeholder. The client checks the
result too: only a Canton update id (`1220…`) counts as committed. A transfer the
wallet reported executed without one, and a wallet error with no verdict of its
own after the request was sent, reject with `SUBMISSION_OUTCOME_UNKNOWN`: the
transfer may have committed, so confirm it on the ledger and never send it again
blindly. A definite failure emits one terminal `tx:status` (`failed`, or
`rejected` for a user refusal); an unknown outcome emits none.

```ts
try {
  const { updateId } = await client.requestTransfer(intent);
} catch (err) {
  if (err instanceof UserRejectedError) { /* the user declined */ }
  if (err instanceof PartyLayerError && err.code === 'SUBMISSION_OUTCOME_UNKNOWN') {
    /* may have committed: check the ledger before offering a resend */
  }
  throw err;
}
```

## Wallet support

| Wallet | `transfer` | Notes |
|---|---|---|
| Loop | yes | Loop's backend prepares the transfer, sent once in `wait` mode through the hosted Loop profile's transfer hook. Default path. |
| Nightly | no | Its CIP-0103 surface has no transfer method; use `submitTransaction` with Ledger commands. The deprecated `NightlyAdapter`'s transfer called methods Nightly 1.51.54 no longer has. |
| Console | yes, opt-in only | `submitCommands`; update id from the `txChanged` stream. Its registry entry is `transport: announce`, so you must pass `adapters: [new ConsoleAdapter()]` to get it — the registry path does not carry it. |
| Send | no | Real update id and passkey approval; its RPC surface has no intent-level verb. |
| Cauri | no | Real update id and an approval that separates `rejected`/`timeout`/`popup_closed`; no intent verb in the standard it implements. |
| Walley | no | Implements the official method set, which has no intent verb. |
| OneSwap V2 | no | Real update id and a raised popup approval; its protocol's write verb takes commands. |
| WalletConnect | no | Inherits the standard's gap through the `canton_` namespace. |
| Cantor8 | no | Its SDK exposes no ledger update id, and `send()` takes `amount` as a JS number. |
| Bron | no | Our adapter implements signing only; submission was never integrated. |

Per-wallet detail, with the file and line each status is read from, is in
[integration status](./typed-transfer-support.md).

Where a wallet cannot carry a field, the adapter **refuses the intent** rather
than dropping it. Metadata the user was shown but that would not be written would
make the confirmation untrue, so a `meta` map that a single-memo wallet cannot
represent is an error, not a silent omission.

### Why most wallets do not have it yet

CIP-0103 has no intent-level transfer method. The canonical dApp API
(`@canton-network/core-wallet-dapp-rpc-client@1.4.0`) defines fourteen methods,
and its only two write verbs — `prepareExecute` and `prepareExecuteAndWait` —
both take `PrepareExecuteParams`, whose `commands` field is documented as a
"non-empty array of Daml command atoms". A prepared command body, not an intent.

PartyLayer could close that gap only by building the Daml command itself, which
would make it a ledger client. It is not one, and the boundary is deliberate —
see [PartyLayer and Canton topology](./partylayer-and-canton-topology.md).

The route forward is an intent-level method in the standard. The shape in this
document is a reasonable basis for one: it is not invented, it is where the
CIP-0056 `Transfer` record and three independent wallet SDKs already agree.

## For wallet implementors

Implement `requestTransfer` on your adapter only if you can do **both**:

1. return a real ledger update id, and
2. show the user an explicit approval they can decline.

If you can do one but not the other, do not implement it. `getCapabilities()`
then omits `'transfer'`, and applications will not offer the action. A smaller
honest capability set is always better than an aspirational one.

Build your wallet request from `toTransferIntent()`'s output and nothing else.
That is what keeps a caller-supplied option away from your wallet.

A wallet on the generic discovery path (an official `ProviderAdapter`, or a
hosted-wallet profile built on one) has no PartyLayer adapter to implement this
on. It implements the optional `requestTransfer(intent, { partyId, network })`
hook on its `ProviderAdapter` instead; the bridge offers `client.requestTransfer`
and the `transfer` capability only when the hook is present. The same rules
apply: the hook receives only the allowlisted intent fields, a result counts as
committed only with a real Canton update id, the user's refusal is 4001, a
definite ledger rejection is -32003, and any other failure after the wallet had
the request is an unknown outcome. See
[the ProviderAdapter members](./generic-bridge.md#the-provideradapter-members).
