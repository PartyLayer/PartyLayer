# Authorized wallet ledger reads

The ready readers require **SDK 0.21.0 / React 3.2.0 or later**. If those versions
are not yet available on npm during the coordinated rollout, the existing
application-fetcher hooks remain the supported released path.

Install the normal React integration in one command:

```sh
npm install @partylayer/react @tanstack/react-query
```

No wallet-specific PartyLayer package is needed. `useWalletTokenHoldings` adds a
ready reader to the existing application-fetcher hooks. It uses the connected
wallet's CIP-0103 `ledgerApi`; a wallet without that capability still needs an
authorized application backend. Connection alone does not grant arbitrary ledger
access, and an unavailable read is never reported as a zero balance.

## React holdings

Inside `PartyLayerKit` and `QueryClientProvider`:

```tsx
import { ConnectButton, useAccount } from '@partylayer/react';
import { useWalletTokenHoldings } from '@partylayer/react/query';

export function AccountButton({ holdingInterfaceId }: { holdingInterfaceId: string }) {
  const { party, networkId } = useAccount();
  const query = useWalletTokenHoldings({
    networkId: 'canton:da-devnet',
    holdingInterfaceId, // exact package-id:Splice.Api.Token.HoldingV1:Holding
    query: { staleTime: 10_000 },
  });
  return <ConnectButton holdings={party && networkId ? {
    partyId: party, networkId, holdings: query.holdings ?? [],
    loading: query.isPending || query.isFetching, error: query.error,
  } : undefined} />;
}
```

Use the **deployed package id**, not a guessed package hash or unqualified module
name. The query key includes the SDK client, session, wallet, party, active and
expected networks, interface and snapshot limit. Account/source changes do not
reuse another account's result. Previous-account placeholder data and custom
query functions are not exposed in this hook. Existing `useTokenHoldings({read,
key})` remains available unchanged for application-owned transports.

Wallet reads go through the wallet's own ledger proxy, which may limit how many
requests it accepts; each holdings read is two of them (ledger end, then active
contracts). The hook keeps a snapshot fresh for 30 seconds (`staleTime`) and does
not read again when the window regains focus; pass `query` to change either. It
never retries a failed read. A read the wallet refuses for too many requests
fails with `RATE_LIMITED` (`RateLimitedError`): nothing was read or written, the
session stays, and reading again after a pause is safe. Identical reads in flight
at the same moment for one session reach the wallet once. Do not poll; refetch
after your own transaction completes.

Some wallet gateways accept a query by package name. Set
`holdingQueryInterfaceId` to a selector such as
`#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding` while keeping
`holdingInterfaceId` pinned to the deployed package ID. The query selector and
response pin must have the same module and entity. V2 has the parallel
`holdingV2QueryInterfaceId` option. Applications that read through their own
backend keep the server's authorized package-ID filter.

## TypeScript and independent transaction confirmation

```ts
import { createWalletLedgerReader } from '@partylayer/sdk';
import type { PartyLayerClient } from '@partylayer/sdk';

export function ledgerFor(client: PartyLayerClient, holdingInterfaceId: string) {
  return createWalletLedgerReader(client, {
    networkId: 'canton:da-devnet', holdingInterfaceId,
    timeoutMs: 30_000, maxContracts: 1000,
  });
}
```

Pass `reader.confirmTransaction` to `useTransactionFlow({ confirm })`. Capture
the command id **before** submission and pass the same id in the payload and
`flow.submitTransaction({ signedTx: payload }, { commandId: payload.commandId })`.
The reader requires that original id and a real update id, reads the
ledger transaction for the current party, and compares both ids. When the wallet
only acknowledged the submission (`{ submittedAt }`, a command id, or a null
`prepareExecute` result), pass `beginExclusive`, the ledger end read with
`readLedgerEnd()` before submitting: the reader looks the command id up in the
completions after that offset (as `resolveCommand` does) and confirms the update
id it finds. A rejected completion stays `unknown`, with the ledger's reason:
found by command id alone, it may belong to an earlier attempt of the same id
while this one can still commit. `resolveCommand` follows the same rule: it
returns `failed` only when you pass a `submissionId` and the rejected completion
matches it; a rejection found by command id alone is `unknown`, with the
ledger's reason. A committed completion of the command id wins over any
rejection, whatever `submissionId` you pass: Canton deduplicates on the command
id. Only a Canton update id (`1220…`) counts: a completion, receipt or
`transaction.updateId` naming a command id or UUID is treated as having no
update id, so the reader searches the completions (with `beginExclusive`) or
answers `unknown`, and never throws for it. The search keeps paging past a page
a proxy capped below `limit`, until the completions reach the ledger end; tune
it with `confirmTransaction({ completions: { limit, streamIdleTimeoutMs,
maxPages } })` (defaults 100, 500 ms and 20). When that ledger end cannot be
read (rate limited, or no answer), the search ends `unknown` and says so, never
`failed`; a wallet that does not serve the ledger end at all ends the search at
the first short page. Without `beginExclusive`, or with a missing/private command id, the
answer stays `unknown`; it is never replaced by a local UI id. OneSwap's hosted
protocol does not carry the app's command id to the wallet, so `resolveCommand`
cannot find a OneSwap command by that id; rely on the receipt's update id or a
business reference there. An app-owned status service can additionally reconcile
its authenticated, server-stored business intent when the wallet loses its reply.

Wallet gateways that require concrete filters can use
`transactionFilter: { interfaceId }` or `transactionFilter: { templateId }`.
The reader then requests ledger effects for that identifier and the current
party. It requires a matching original command ID and a matching update ID.
An application that verifies the exact reviewed operation through an
authorized ledger can also correlate a missing or rewritten ledger command ID
with its own operation reference. A contradictory wallet execution receipt
always stays uncertain.

`confirmed` here means correlated **ledger transaction inclusion**. A transfer
instruction can still await acceptance, and a swap deposit can still await output
or refund. Validate operation-specific events and state before reporting business
settlement. Browser journal metadata is not a trusted server intent store.

## Application backend preset

Use `createApplicationLedgerReader(client, { networkId, holdingInterfaceId,
endpoint: '/api/wallet-data', sourceId: 'my-app:devnet' })` for the same scoped
reads through the application's own session. No wallet `ledgerApi` capability is
claimed or required by that transport. In React, supply the stable
`application: { endpoint: '/api/wallet-data', sourceId: 'my-app:devnet' }` option
to `useWalletTokenHoldings`. Query keys include the endpoint and source id.

The [server reference](../examples/authentication-server) provides this optional
endpoint alongside application authentication. It derives party/network from
the server session, rejects mismatched requests and rebuilds every ledger filter
from server policy. The browser cannot select a participant URL, credential or
write endpoint. Sign in to the application first; 401 remains an error.

The version-1 JSON request contains `version`, configured `sourceId`, the expected
`partyId`/`networkId`, one of the three read-only `resource` paths below and its
read body when applicable. The response binds those same fields and adds
`complete: true` and `value` (the raw Ledger API JSON). The SDK rejects changed
identities/sources, missing completeness, HTTP errors, redirects and foreign-origin
endpoints. Cookies are sent only to the application origin; no participant token
is accepted or forwarded by this browser helper. Outside the browser, configure
the exact `origin` explicitly. Backend business authorization still belongs to
the application, independently of these client-side guards.

## Wire contract and limits

The reader implements JSON Ledger API v2 `eventFormat` and the tagged JSON update
format documented by [Canton Ledger API](https://docs.canton.network/reference/json-api-reference/post-v2updatesupdate-by-id)
and the [CIP-0103 reference schema](https://github.com/digital-asset/canton/blob/37b1b011fc52e3dc369f4bd72e334a011e31c079/community/ledger/ledger-json-api/src/test/resources/json-api-docs/openapi.yaml):

- `GET /v2/state/ledger-end`, then `POST /v2/state/active-contracts` at that offset,
  filtered to the party and exact HoldingV1 interface with interface views.
- `POST /v2/updates/update-by-id` with the current party's transaction event format.
  It does not use the deprecated `transaction-by-id` endpoint.
- The wallet transport accepts direct JSON and bounded nesting in `response`,
  `body`, or `result` envelopes. It also reads safe decimal-string offsets and
  common camel-case and snake-case wallet event fields, and a completions body
  relayed as newline-delimited JSON. A Canton JSON API error body
  (`{ code, cause, grpcCodeValue }`) or a JSON-RPC error envelope is thrown with
  its code, by the reader and by `client.ledgerApiJson`, never returned as data.
  Conflicting or unsafe offsets, incomplete pages, failed views and duplicate
  contracts still cause the read to fail. A holding being reassigned between
  synchronizers fails the read with `reason: 'reassignment_in_flight'` (read
  again shortly) rather than leaving it out of the balance; empty elements are
  skipped.
- Amounts remain exact nonnegative Daml Decimal strings. Locks and instrument
  admin/id are retained. Unexpected owners are rejected rather than counted.
- The default snapshot boundary is 1000 contracts; reaching it is an error, not a
  partial portfolio. Large portfolios need the deployment's paginated/indexed
  backend with an explicit completeness guarantee. No client can detect a server
  that silently truncates a supposedly complete array; the wallet/participant
  must honor its documented response contract.
- Reads check live identity before and after requests and have a bounded wait.
  Abort/timeout discards the result; CIP-0103 does not guarantee cancellation of
  an already-issued proxy request. These helpers never prepare, sign or submit.

Wallet authorization policy, deployed JSON API version and token package support
remain prerequisites. Automated fixtures prove parsing, isolation and lifecycle
behavior; they do not certify every vendor deployment.

For an application-managed completion lookup, pass the versioned resource
`/v2/commands/completions` and its query parameters separately to
`client.ledgerApi` or the CIP-0103 provider. For example, send
`query: { limit: 100, stream_idle_timeout_ms: 500 }` alongside the body required by
your ledger. Match the completion against the original command or submission ID
and scope the read to the authorized party and network. Keep a missing result
pending until it can be reconciled.
