'use client';

import { useDocs } from '../layout';

export default function TransactionLifecycleContent() {
  const { H1, H2, P, Code, CodeBlock, Callout, A } = useDocs();
  return <>
    <H1>Transaction lifecycle and recent activity</H1>
    <P>Use useTransactionFlow for wallet approval, submission, independent ledger confirmation and
      recent activity in the ready-made account panel. The application/protocol still constructs
      valid Canton commands and the operation-specific transfer or swap flow.</P>
    <H2 id="submit-once-and-confirm-separately">Submit once and confirm separately</H2>
    <CodeBlock language="tsx">{`import { TransactionToast, useTransactionFlow } from '@partylayer/react';
import type { TransactionConfirmation } from '@partylayer/react';

const flow = useTransactionFlow({
  confirm: async ({ transaction, signal }): Promise<TransactionConfirmation> => {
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

// Explicit user action with valid app/protocol commands:
const result = await flow.submitTransaction({ signedTx: commands }, { commandId: commands.commandId });
// Inspect result.status; promise resolution is not ledger confirmation.

<TransactionToast status={flow.transaction?.status ?? 'idle'}
  receipt={flow.transaction?.receipt} error={flow.transaction?.error} />

// A separate read-only action; never sends the commands again:
await flow.reconcile(result.id);`}</CodeBlock>
    <P>The status endpoint belongs to your app. Authorize the party/network server-side and
      correlate the lookup to the original command or business intent. Return confirmed with a
      real updateId only for the intended ledger transaction, failed with a reason for an
      authoritative failure, or unknown when no definitive result is available. With no wallet
      identifier, use the app&apos;s original command/intent or keep the result unknown. OneSwap
      submits under its own command id (its hosted protocol does not carry the app&apos;s), so for
      OneSwap look up the business intent, not the app&apos;s command id.</P>
    <H2 id="status-and-retry-semantics">Status and retry semantics</H2>
    <P><Code>awaitingApproval</Code> means a wallet request is pending, not that a prompt was
      definitely displayed. <Code>submitted</Code> means a receipt/acknowledgement returned.
      <Code>confirmed</Code> requires the independent ledger lookup and a real update id.
      <Code>rejected</Code> is an explicit provider user rejection. <Code>failed</Code> is a
      preflight or authoritative ledger failure. <Code>unknown</Code> covers lost responses,
      invalid/conflicting confirmation and read timeouts.</P>
    <Callout type="warning">A command id, signature, local UI id or elapsed time does not confirm a
      transaction. Do not offer Send again for an unknown transaction until its original result
      is reconciled. The timeout/AbortSignal stops a read; it does not cancel an issued wallet write.</Callout>
    <P>To enforce this, opt in with <Code>{'useTransactionFlow({ blockWhileUnknown: true, confirm })'}</Code>
      (also accepted by useReviewedTransaction and TransferForm). While a submission for the current
      wallet, party and network is open, submitTransaction rejects with <Code>UnresolvedTransactionError</Code>
      (<Code>UNRESOLVED_TRANSACTION</Code>) without calling the wallet, and <Code>hasUnresolved</Code> is
      true so you can disable the Send button. Open means <Code>awaitingApproval</Code> (the wallet
      has not answered, also for a request sent by another flow or by a form before it remounted),
      <Code>unknown</Code> (including one restored from the journal), or, with a confirm reader,
      <Code>submitted</Code> while its ledger check is still due. Resolve the record with <Code>reconcile(id)</Code>, or call
      <Code>acknowledgeUnknown(id)</Code> only after the user verified that it did not commit. That marks
      it failed and acknowledged, and a late wallet answer still updates it. The option is off by
      default, because an app without a confirm reader could only continue by acknowledging. Without
      it, your own Send button must use <Code>{'disabled={isPending || hasUnresolved}'}</Code>:
      isPending alone is released at the submitTimeoutMs deadline while the outcome is still open.</P>
    <P>TransferForm and TransferInbox always block a new send while an outcome for the current wallet,
      party and network is open, including one still awaiting the wallet after the form remounted, one
      restored from the journal, or one left by an earlier session of the same account. They show &quot;Check status&quot; (with confirm) and &quot;I checked: it did
      not go through&quot; (acknowledgeUnknown). Without confirm, a submitted transfer cannot be
      confirmed by the form, so it offers &quot;New transfer&quot; instead of locking.</P>
    <P>A wallet that accepts the request and never answers leaves the record awaitingApproval, and
      reconcile refuses a record in that state. Set <Code>submitTimeoutMs</Code> (1 to 300000 ms; no
      deadline by default) to bound the wait: when it passes, the record becomes unknown with a
      SUBMISSION_OUTCOME_UNKNOWN error and the pending lock is released so the app can reconcile. A
      timeout is never a failure. The wallet request is not cancelled and is never sent again; a late
      answer from the wallet still updates the same record.</P>
    <P>An announced browser extension that never answers a submission or a signing request (for
      example one that was disabled or updated mid-request) does not hold the call forever: the
      request ends after 10 minutes (<Code>EXTENSION_APPROVAL_TIMEOUT_MS</Code> from{' '}
      <Code>@partylayer/provider</Code>), and <Code>client.disconnect()</Code> ends it at once. A
      submission ended either way rejects with SUBMISSION_OUTCOME_UNKNOWN, never as failed: the
      extension had the request and may still execute it. A connect is not bounded this way; its own{' '}
      <Code>timeoutMs</Code> or <Code>signal</Code> ends the wait.</P>
    <P>Without confirm, an acknowledgement stays submitted. Confirmation defaults to 30 seconds,
      configurable from 1ms to five minutes. Local precondition/duplicate-request errors reject;
      otherwise submitTransaction resolves a status record. A pending response stays attached to
      the original wallet/party/network, and a new identity cannot reconcile it.</P>
    <P>With <Code>{'{ commandId }'}</Code>, the flow also follows the client&apos;s <Code>tx:status</Code> for
      that command on the current session. A committed event with a real Canton update id adds the
      id to the receipt and runs the read-only confirm lookup; it never confirms by itself. A failed
      or rejected event pushed by the wallet itself (<Code>{"source: 'wallet'"}</Code>) ends a submitted or
      unknown record. One that arrives while the wallet call is still running (awaitingApproval) is
      kept and applied when that call answers with only an acknowledgement, an unknown outcome or an
      error without a verdict of its own, or at submitTimeoutMs. A pushed failed or rejected carries
      only the command id, so it ends a record only while that record is the sole one with its command
      id: after an earlier attempt with the same id it may be that attempt&apos;s outcome, and a later
      attempt keeps its own status (submitted or unknown). A committed update id pushed during
      the call wins over a later unknown failure: the record becomes submitted with that id and is
      confirmed read-only. Statuses derived from another call are ignored. The wallet call is pinned to
      the checked session and tags its events with requestCommandId.</P>
    <P>Automatic retry is disabled in useSubmitTransaction, useChoice, transfer/instruction actions,
      allocation creation/actions and allocation-request actions, including global or explicit
      per-mutation retry settings. Query retry policies remain available. A separate explicit
      submission is still app intent, so applications must manage command/intent deduplication.</P>
    <P>Each client keeps the command ids it handed to a wallet, through client.submitTransaction and
      asProvider() alike: up to 256, forgetting ids the wallet proved did not commit before ids that may
      have committed. A second client, or a client created again, starts with an empty record.
      Resubmitting the same command id is the safe retry, because the ledger deduplicates on it, with
      three guards. A second submit of a command
      id whose earlier call has not answered yet is refused before anything is sent, with{' '}
      <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code> (<Code>{'-32002'}</Code> through asProvider()). A
      definite refusal of a command id this client already handed to the wallet, where the earlier
      submission may have committed (for example <Code>{'-32602'}</Code> &quot;Command ID was already
      used&quot;, a duplicate the ledger rejects as <Code>{'-32003'}</Code>, or the user declining the
      second approval), is reported as <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code>, never as a failure,
      with no terminal tx:status; through asProvider() an explicit failed result for it is thrown as{' '}
      <Code>{'-32002'}</Code> too. A <Code>{'failed'}</Code> or <Code>{'rejected'}</Code> the wallet pushes
      for such a command id is never reported as its terminal status: it may describe either
      submission. Confirm on the ledger; never resubmit under a new command id. A
      command id the wallet proved did not commit (including by a failure it pushed for that
      submission, as reported on tx:status) keeps its definite answers, unless the wallet also pushed a
      commit for it: a pushed commit makes the id one that may have committed, for good.</P>
    <H2 id="recent-transactions-and-account-scope">Recent transactions and account scope</H2>
    <P>PartyLayerProvider and PartyLayerKit include the journal. Activity from useTransactionFlow
      appears in the standard ConnectButton account panel automatically, filtered by wallet,
      party and network. The panel shows the actual network and wallet-side recovery guidance.
      CIP-0103 does not define universal set-primary-account or switch-network methods; reconnect
      a wallet that does not notify the application of its changes.</P>
    <P><Code>useRecentTransactions()</Code> reads the shared current-account journal.
      <Code>{'RecentTransactions transactions={records}'}</Code> renders a custom view. The panel
      shows five entries, the store retains at most 100 and the account view returns twenty.
      Flows in the same provider share records and can reconcile the same current-account id.</P>
    <P>The default remains memory-only and no journal is sent to telemetry. Existing mutation
      hooks, direct SDK calls and external writes are not automatically enrolled. Full history
      comes from an authorized application backend/indexer.</P>
    <H2 id="optional-pending-journal">Optional pending journal and reload recovery</H2>
    <P>The journal and ready ledger-reader additions require SDK 0.21.0 / React 3.2.0 or later.
      During rollout, check npm availability before using these new exports; the existing
      memory-only flow and application confirmation callback remain compatible.</P>
    <P>Import <Code>createTransactionJournal</Code> from <Code>@partylayer/react/journal</Code> and
      supply the stable result as <Code>PartyLayerKit.transactionJournal</Code>. This optional
      subpath belongs to the same package. Choose an app/environment namespace and explicit
      storage. The <A href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/transaction-lifecycle.md#optional-pending-journal-and-reload-recovery">full guide</A>
      includes an SSR-safe example.</P>
    <P>Only pending identifiers, identity metadata and the pre-submit ledger end
      (<Code>beginExclusive</Code>, when given) are retained, at most 100 records for seven
      days. Each record is checked on its own: an expired, damaged or duplicate record is skipped
      without dropping the others, and one dated in the future (the clock moved back) is kept, dated
      now. Commands, signatures, credentials and error details are excluded. All restored records
      become unknown; no write or success is replayed. Call reconcile for an explicit read-only
      check, or useClearRecentTransactions to clear this provider&apos;s activity and journal.</P>
    <Callout type="warning">Browser storage is untrusted. Restored identifiers are lookup hints,
      not financial authorization or a trusted business intent. Server-side decisions require
      the app&apos;s independently stored and authenticated intent.</Callout>
    <H2 id="ready-ledger-reader">Ready wallet proxy confirmation</H2>
    <P><Code>{'createWalletLedgerReader(client, { networkId }).confirmTransaction'}</Code> can supply
      the read-only confirmer for compatible CIP-0103 ledger proxies. Capture the original
      commandId before submission and pass it as the second submitTransaction argument:
      <Code>{'{ commandId: payload.commandId }'}</Code>, plus <Code>beginExclusive</Code>, the ledger end
      read before submitting (or return it from a reviewed <Code>prepare</Code>), so a check after a
      reload still searches only after the submission. The helper compares that command id and
      real update id against the ledger; missing correlation stays unknown. When the wallet only
      acknowledged (no update id), it finds the command{"'"}s completion after{' '}
      <Code>{'beginExclusive'}</Code> and confirms the update it names. A rejected completion stays
      unknown, with the ledger{"'"}s reason: found by command id alone, it may belong to an earlier
      attempt of the same id. See the
      <A href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/wallet-ledger-reader.md">reader contract</A>.</P>
    <H2 id="transfers-swaps-and-holdings">Transfers, swaps and holdings</H2>
    <P>Acceptance requires a valid operation, supported wallet/network, required preapprovals and
      actual ledger outcomes. A message signature alone proves neither send nor swap. Private
      Canton holdings are contract data, not a universal public balance endpoint. Use the typed
      useTokenHoldings query with an authorized app fetcher or supported wallet ledger proxy,
      preserve decimal strings and key reads by party/network and instrument admin/id.</P>
    <P><A href="/docs/wallet-balances">Wallet balances</A> · <A href="/docs/token-transfers">Token transfers</A> ·
      <A href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/transaction-lifecycle.md">Full GitHub guide</A></P>
    <P>Automated fixtures cover lifecycle, retry safety and identity isolation. Final live sends
      and protocol-specific swaps remain separate acceptance evidence.</P>
  </>;
}
