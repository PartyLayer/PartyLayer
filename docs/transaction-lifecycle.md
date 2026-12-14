# Transaction lifecycle and recent activity

Use `useTransactionFlow` for the ready-made wallet transaction lifecycle. It
submits once, separates wallet approval from ledger confirmation and records
recent activity in the same `PartyLayerProvider`/`PartyLayerKit` as `ConnectButton`.
It does not construct a transfer or swap: the application/protocol still creates
valid Canton commands, disclosures and token-standard approval flows.

## Submit once and confirm separately

```tsx
import { TransactionToast, useTransactionFlow } from '@partylayer/react';
import type { TransactionConfirmation } from '@partylayer/react';

function SendPreparedCommands({ commands }: { commands: { commandId: string; [key: string]: unknown } }) {
  const flow = useTransactionFlow({
    confirmationTimeoutMs: 30_000,
    confirm: async ({ transaction, signal }): Promise<TransactionConfirmation> => {
      // A read-only application endpoint, authorized for this party/network.
      // Look up an actual updateId/commandId/hash or the app's known intent.
      // Never send commands again from this endpoint.
      const response = await fetch('/api/transactions/status', {
        method: 'POST', credentials: 'same-origin', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partyId: transaction.partyId, networkId: transaction.networkId,
          updateId: transaction.receipt?.updateId,
          commandId: transaction.commandId,
          transactionHash: transaction.receipt?.transactionHash,
        }),
      });
      if (!response.ok) throw new Error('Ledger status is unavailable');
      return response.json();
    },
  });

  return <>
    <button disabled={flow.isPending}
      onClick={() => { void flow.submitTransaction({ signedTx: commands }, { commandId: commands.commandId }).catch(console.error); }}>
      Send
    </button>
    <TransactionToast status={flow.transaction?.status ?? 'idle'}
      receipt={flow.transaction?.receipt} error={flow.transaction?.error} />
    {flow.transaction?.status === 'unknown' && (
      <button onClick={() => { void flow.reconcile(flow.transaction!.id).catch(console.error); }}>
        Check ledger status
      </button>
    )}
  </>;
}
```

The status endpoint is application-owned. Verify the authenticated party/network
on the server rather than trusting those request fields. Return
`{ status: 'confirmed', updateId }` only after observing the intended transaction
on the ledger, `{ status: 'failed', reason }` for an authoritative ledger failure,
or `{ status: 'unknown', reason? }` when no definitive outcome exists. An app must
correlate a lookup with its original command/intent; an unrelated successful
transaction is not evidence. If the wallet lost its response and no identifier
is available, use the application's original business intent/command identifier
or leave the result unknown. A local UI id is never a ledger lookup key. OneSwap
submits under its own command id (its hosted protocol does not carry the app's),
so for OneSwap look up the business intent, not the app's command id.

## Status and retry semantics

| Status | Meaning |
| --- | --- |
| `awaitingApproval` | Wallet request is in progress; this does not imply the wallet already displayed a prompt |
| `submitted` | Wallet call returned a receipt/acknowledgement; independent confirmation is still outstanding |
| `confirmed` | The application ledger lookup confirmed the intended transaction and returned a real update id |
| `rejected` | Provider explicitly reported user rejection (`4001` or `USER_REJECTED`) |
| `failed` | A preflight failed before submission, or the authoritative ledger lookup reported failure |
| `unknown` | Submission response was lost, confirmation timed out/failed, or the confirmation response was invalid |

`submitTransaction()` resolves a record containing the actual status. Promise
resolution is not proof of confirmation. Local precondition/duplicate-request
errors reject. Calls for a different account/client before submission are
stopped; a response from an already-issued request remains bound to its original
wallet/party/network. It is not shown as the new account's activity.

Without `confirm`, a returned acknowledgement stays `submitted`. A command id,
signature, local id or merely elapsed time never produces `confirmed`. Conflicting
update ids and read errors produce `unknown`. Confirmation is bounded to 30s by
default (configurable from 1ms to five minutes) and receives an AbortSignal. This
stops waiting for a read, not a transaction already handed to the wallet.

When the submission carried `{ commandId }`, the flow also listens to the
client's `tx:status` for that command on the current session. A `committed`
event with a real Canton update id adds that id to the record's receipt (status
`submitted`, or a reopened acknowledged record) and runs the read-only `confirm`
lookup; it never marks the record `confirmed` by itself. A `failed` or
`rejected` event that the wallet itself pushed (`source: 'wallet'`) ends a
`submitted` or `unknown` record. One that arrives while the wallet call is still
running (`awaitingApproval`) is kept and applied when that call answers with only
an acknowledgement, an unknown outcome or an error without a verdict of its own,
or at `submitTimeoutMs`. A pushed `failed` or `rejected` carries only the
command id, so it ends a record only while that record is the sole one with its
command id: after an earlier attempt with the same id (an unknown or acknowledged
one, for example) it may be that attempt's outcome, and a later attempt keeps its
own status (`submitted` or `unknown`). A committed update id pushed during the call wins over a
later unknown failure: the record becomes `submitted` with that id and is
confirmed read-only. Statuses the client derives from another call
with the same command id are ignored. The wallet call is pinned to the session
checked before it (`expectedSessionId`) and tags its events with
`requestCommandId`.

`reconcile(id)` repeats only the read-only lookup; it never resubmits. Do not offer
an ordinary Send-again action for an unknown transaction until its original
outcome is reconciled. An explicit new submission is still application intent,
so applications must manage deduplication/business command ids appropriately.

Each client keeps the command ids it handed to a wallet, through
`client.submitTransaction` and `asProvider()` alike: up to 256, forgetting ids
the wallet proved did not commit before ids that may have committed. A second
client, or a client created again, starts with an empty record. Resubmitting the
same command id is the safe retry, because the ledger deduplicates on it, with
three guards:

- A second submit of a command id whose earlier call has not answered yet is
  refused before anything is sent, with SUBMISSION_OUTCOME_UNKNOWN (`-32002`
  through `asProvider()`): the earlier call may still commit.
- A definite refusal of a command id this client already handed to the wallet,
  where the earlier submission may have committed (for example `-32602` "Command
  ID was already used", a duplicate the ledger rejects as `-32003`, or the user
  declining the second approval), is reported as SUBMISSION_OUTCOME_UNKNOWN, never
  as a failure, and no terminal `tx:status` is emitted for it. Through
  `asProvider()` an explicit failed result for it is thrown as `-32002` too.
  Confirm on the ledger; never resubmit under a new command id.
- A `failed` or `rejected` the wallet pushes for such a command id is never
  reported as its terminal status: it may describe either submission.

A command id the wallet proved did not commit (a refusal or `-32003` on its
first submission, or a `failed` / `rejected` it pushed for that submission and
the client reported) keeps its definite answers, unless the wallet also pushed a
commit for it: a pushed commit makes the id one that may have committed, for good.

To enforce this, opt in with `useTransactionFlow({ blockWhileUnknown: true, confirm })`
(also accepted by `useReviewedTransaction` and `TransferForm`). While a submission
for the current wallet, party and network is open, `submitTransaction` rejects with `UnresolvedTransactionError`
(`UNRESOLVED_TRANSACTION`) without calling the wallet, and `hasUnresolved` is
true so you can disable the Send button. Open means `awaitingApproval` (the
wallet has not answered, also for a request sent by another flow or by a form
before it remounted), `unknown` (including one restored from the journal), or,
with a `confirm` reader, `submitted` while its ledger check is still due.
Resolve the record with `reconcile(id)`,
or call `acknowledgeUnknown(id)` only after the user verified that it did not
commit. That marks it `failed` and acknowledged, and a late wallet answer still
updates it. The option is off by default, because an app without a `confirm`
reader could only continue by acknowledging. Without it, your own Send button
must use `disabled={isPending || hasUnresolved}`: `isPending` alone is released
at the `submitTimeoutMs` deadline while the outcome is still open.

`TransferForm` and `TransferInbox` always block a new send while an outcome for
the current wallet, party and network is open, including one still awaiting the
wallet after the form remounted, one restored from the journal, or one left by
an earlier session of the same account. They show "Check
status" (with `confirm`) and "I checked: it did not go through"
(`acknowledgeUnknown`). Without `confirm`, a submitted transfer cannot be
confirmed by the form, so it offers "New transfer" instead of locking.

A wallet that accepts the request and never answers leaves the record
`awaitingApproval`, and `reconcile` refuses a record in that state. Set
`submitTimeoutMs` (1 to 300000 ms; no deadline by default) to bound the wait:
when it passes, the record becomes `unknown` with a SUBMISSION_OUTCOME_UNKNOWN
error and the pending lock is released so the app can reconcile. A timeout is
never a failure. The wallet request is not cancelled and is never sent again; a
late answer from the wallet still updates the same record.

An announced browser extension that never answers a submission or a signing
request (for example one that was disabled or updated mid-request) does not hold
the call forever: the request ends after 10 minutes
(`EXTENSION_APPROVAL_TIMEOUT_MS` from `@partylayer/provider`), and
`client.disconnect()` ends it at once. A submission ended either way rejects with
SUBMISSION_OUTCOME_UNKNOWN, never as failed: the extension had the request and may
still execute it. A connect is not bounded this way; its own `timeoutMs` or
`signal` ends the wait.

Automatic retry is also disabled in the existing write mutations:
`useSubmitTransaction`, `useChoice`, token transfer/instruction actions, allocation
creation/actions and allocation-request actions. Global QueryClient and explicit
per-mutation retry settings cannot replay these writes. Query retry policies are
unchanged. A response timeout after an accepted ledger write is the regression
these guards cover.

## Recent transactions and account scope

`PartyLayerProvider` supplies an in-memory transaction journal automatically;
`PartyLayerKit` includes it. Transactions using `useTransactionFlow` appear in
the standard `ConnectButton` account panel without registering another adapter
or wiring a second store. Recent activity is filtered by wallet, party and
network. The panel displays the actual connected network and explains how to
change accounts/networks in the wallet; a mismatch shows recovery guidance.
CIP-0103 does not define a universal set-primary-account or switch-network call,
so the UI does not issue a fabricated method. Reconnect wallets that do not
notify the application of account/network changes.

`useRecentTransactions()` reads the shared current-identity journal.
`RecentTransactions transactions={records}` renders it in a custom composition.
The panel shows up to five entries; the shared store keeps at most 100 total,
and the public current-identity view returns at most twenty. Flow hooks in the
same provider share those records and can reconcile the same current-identity id.
Without a shared provider, a flow retains its local fallback history.

The default remains memory-only. No journal is sent to telemetry. Existing
submission hooks, direct SDK calls and external writes are not automatically
enrolled. Full historical activity still comes from an authorized backend/indexer.

## Optional pending journal and reload recovery

The journal and ready-reader additions require SDK 0.21.0 / React 3.2.0 or later.
During rollout, check npm availability before importing the new exports. The
existing memory-only flow and application confirmation callback remain compatible.

The persistence implementation is a separate import from the **same React
package**, not another wallet package. Supply a stable journal to the kit:

```tsx
import { useEffect, useState } from 'react';
import { PartyLayerKit } from '@partylayer/react';
import { createTransactionJournal } from '@partylayer/react/journal';
import type { TransactionJournal } from '@partylayer/react/journal';

export function Providers({ children }: { children: React.ReactNode }) {
  const [journal, setJournal] = useState<TransactionJournal>();
  useEffect(() => {
    try {
      setJournal(createTransactionJournal({
        namespace: 'my-app:devnet', storage: window.localStorage,
        onError: () => { /* Show a storage warning if your app needs one. */ },
      }));
    } catch { /* Storage can be unavailable; the default remains in memory. */ }
  }, []);
  return <PartyLayerKit network="devnet" appName="My app" transactionJournal={journal}>
    {children}
  </PartyLayerKit>;
}
```

Only pending metadata is saved: local id, wallet, party, network, timestamps,
original command id, the pre-submit ledger end (`beginExclusive`) when the app
passed one, and any real receipt update id. No command payload, signature,
credentials or error text is saved. Records older than seven days are not retained;
the journal is bounded to 100 entries. Terminal entries are removed from storage.
Each stored record is checked on its own: an expired, damaged or duplicate record
is skipped without dropping the others, and a record dated in the future (the
device clock moved back) is kept, dated now.

After reload every restored entry is `unknown` with `restored: true`. Nothing is
automatically resubmitted or confirmed. Offer an explicit **Check ledger status**
action calling `reconcile(id)` with a read-only confirmer. `useClearRecentTransactions()`
clears the provider history and journal, for example on app sign-out. Different apps
and environments must use different namespaces. Records are displayed/reconciled
only under their matching wallet/party/network.

Browser storage can be edited by the user or compromised application code.
Restored ids are lookup hints, not trusted business intent, financial authorization
or proof that the user originally requested an operation. A server must correlate
its own authenticated intent records before making business decisions. Storage
denial/quota errors cannot retry or undo an already-issued wallet request.

## Ready wallet proxy confirmation

For a compatible wallet exposing `ledgerApi`, pass
`createWalletLedgerReader(client, { networkId }).confirmTransaction` as `confirm`.
No holding interface is required for confirmation-only use. Capture the original
command id before submission and provide the same value in the command payload and
`submitTransaction({ signedTx: payload }, { commandId: payload.commandId })`.
The reader never infers that id from the wallet receipt. Also pass the ledger end
read before submitting, `{ commandId, beginExclusive: await reader.readLedgerEnd() }`
(or return `beginExclusive` from a `useReviewedTransaction` / `TransferForm`
`prepare`). The record and the journal keep it, so a check after a reload still
searches only after the submission. When the wallet only acknowledged (no update
id), the reader finds the command's completion after `beginExclusive` and confirms
the update it names. A rejected completion stays `unknown` (with the ledger's
reason): found by command id alone, it may belong to an earlier attempt of the
same id. See the
[wire contract and limitations](./wallet-ledger-reader.md).

## Transfers, swaps and holdings

A login/message signature proves neither a send nor a swap. Acceptance requires
a valid operation, supported wallet/network, any required preapproval/acceptance
and the actual ledger outcome. PartyLayer forwards the wallet request and keeps
its outcome honest; the dApp/protocol owns the operation's business rules.

Holdings are private Canton contract data, not a universal public ETH-style
balance endpoint. Use the typed `useTokenHoldings` query with an authorized
application read fetcher or a supported wallet ledger proxy. Keep amounts as
decimal strings, include both instrument admin and id, distinguish locked and
available holdings, and key the read by party and network. See
[Wallet balances](https://partylayer.xyz/docs/wallet-balances) and
[Token transfers](https://partylayer.xyz/docs/token-transfers).

The automated transaction fixtures validate lifecycle/retry/account isolation.
Final live sends and protocol-specific swaps remain a separate wallet acceptance
stage; no mocked confirmation is recorded as a real ledger transaction.
