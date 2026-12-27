'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { walletConnect } from '@partylayer/adapter-walletconnect';
import { ConnectButton, PartyLayerKit, RecentTransactions, useClientSession, usePartyLayer, useTransactionFlow, type UseTransactionFlowParameters } from '@partylayer/react';
import { createTransactionJournal } from '@partylayer/react/journal';
import { TransferForm, type OperationOutcome, type OperationPreparationContext } from '@partylayer/react/operations';
import { detectNetworkMismatch, type TokenInstrumentId, type TransferIntent } from '@partylayer/core';
import { createWalletLedgerReader } from '@partylayer/sdk';
import {
  cantonCoinNetworks, confirmCantonCoinTransfer, createReviewedTransferStore, prepareCantonCoinTransfer, readCantonCoinInstrument, resolveAcknowledgedTransfer,
  supportsCantonCoinTransfer, transferUpdateId, verifyMainnetTransferWallet, verifyTransferWalletAccess,
  type CantonCoinNetwork, type ExpectedTransfer,
} from '../../../lib/canton-coin-transfer';
import { DEMO_WALLET_ICONS } from '../../../lib/demo-registry';
import { WC_METADATA, wcProjectId } from '../../../lib/walletconnect-demo';
import styles from '../../transfer-preview/transfer-preview.module.css';

const DEMO_WALLET_CONNECT = walletConnect({ projectId: wcProjectId(), metadata: WC_METADATA });

function Transfer({ instrument, network }: { instrument: TokenInstrumentId; network: CantonCoinNetwork }) {
  const { label, networkId } = cantonCoinNetworks[network];
  const client = usePartyLayer();
  const expected = useRef<ExpectedTransfer | null>(null);
  // Reviews survive a reload, so a transfer whose outcome is unknown can still
  // be checked against exactly what the user approved.
  const reviews = useMemo(() => createReviewedTransferStore({
    getItem: key => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  }, network), [network]);
  const reader = useMemo(() => createWalletLedgerReader(client, { networkId }), [client, networkId]);
  const [outcome, setOutcome] = useState<OperationOutcome | null>(null);
  const prepare = useCallback(async (input: TransferIntent, context: OperationPreparationContext) => {
    const result = await prepareCantonCoinTransfer(client, network, input, context);
    context.signal.throwIfAborted();
    expected.current = result.expected;
    reviews.save(result.expected);
    setOutcome(null);
    // Carries the pre-submit ledger end, which the transaction journal keeps.
    return result.prepared;
  }, [client, network, reviews]);
  const confirm = useCallback<NonNullable<UseTransactionFlowParameters['confirm']>>(async ({ transaction, signal }) => {
    const current = expected.current?.commandId === transaction.commandId ? expected.current : null;
    const intent = current ?? (transaction.commandId ? reviews.load(transaction.commandId) : undefined);
    if (!intent) {
      return { status: 'unknown', reason: 'The reviewed transfer is not available in this browser. Check the wallet activity before sending again.' };
    }
    let updateId = transferUpdateId(transaction);
    const begin = transaction.beginExclusive;
    if (!updateId && begin !== undefined) {
      // An acknowledgement without an update ID: find the command's completion
      // after the ledger end read before submitting.
      const resolution = await resolveAcknowledgedTransfer(reader, intent, begin, signal);
      signal.throwIfAborted();
      if (resolution.status === 'failed') return { status: 'failed', reason: `The ledger rejected the transfer: ${resolution.reason}` };
      if (resolution.status === 'committed') updateId = resolution.updateId;
    }
    if (!updateId) {
      // An acknowledgement without a ledger update id is not a failure: the
      // transfer may still commit. Report unknown and never send it again.
      return { status: 'unknown', reason: 'The wallet accepted the transfer but has not reported its ledger update ID yet. Check the wallet activity, then check the status here. Do not send it again.' };
    }
    const verified = await confirmCantonCoinTransfer(client, transaction, intent, signal, updateId);
    signal.throwIfAborted();
    if (current) setOutcome(verified);
    return { status: 'confirmed', updateId: verified.updateId };
  }, [client, reader, reviews]);
  // Shares the provider's records with the form: used to check or dismiss
  // transfers whose outcome is unknown, including ones restored after a reload.
  const flow = useTransactionFlow({ confirm, blockWhileUnknown: true });
  const [checkError, setCheckError] = useState<string>();

  const checkMainnet = useCallback(async (signal: AbortSignal) => {
    const intent = expected.current;
    if (!intent) throw new Error('Review the Mainnet transfer before approving.');
    await verifyMainnetTransferWallet(client, intent.sender, signal);
  }, [client]);
  const transaction = flow.transactions.find(item => item.commandId === expected.current?.commandId);
  const unresolved = flow.transactions.filter(item => item.status === 'unknown');
  return <>
    {unresolved.length > 0 && <aside className={styles.notice} aria-label="Transfers with an unknown outcome">
      <p>A transfer may still complete. Check its status before sending another. If your wallet shows it did not complete, dismiss it here.</p>
      <RecentTransactions transactions={unresolved} />
      {unresolved.map(item => <div key={item.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <button type="button" onClick={() => {
          setCheckError(undefined);
          void flow.reconcile(item.id).catch(reason => setCheckError(reason instanceof Error ? reason.message : String(reason)));
        }}>Check status</button>
        <button type="button" onClick={() => {
          setCheckError(undefined);
          try { flow.acknowledgeUnknown(item.id); } catch (reason) { setCheckError(reason instanceof Error ? reason.message : String(reason)); }
        }}>My wallet shows it did not complete</button>
      </div>)}
      {checkError && <p role="alert">{checkError}</p>}
    </aside>}
    <TransferForm networkId={networkId} instrumentId={instrument} tokenName={`${label} Canton Coin`}
      prepare={prepare} confirm={confirm} outcome={outcome} blockWhileUnknown
      verifyBeforeSubmit={network === 'mainnet' ? checkMainnet : undefined} />
    {transaction?.status === 'unknown' && transaction.error && <p role="status" className={styles.boundary}>
      {transaction.error.message}
    </p>}
  </>;
}

/** The transfer test for the page's live session; also used by the /kit-demo Actions lab. */
export function TransferPanel({ network }: { network: CantonCoinNetwork }) {
  const deployment = cantonCoinNetworks[network];
  const { label, networkId } = deployment;
  const session = useClientSession();
  const client = usePartyLayer();
  const [ready, setReady] = useState<{ sessionId: string; instrument: TokenInstrumentId }>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const supported = supportsCantonCoinTransfer(session, deployment);

  const sessionId = session?.sessionId;
  const walletId = session?.walletId;
  const partyId = session?.partyId;
  useEffect(() => {
    if (!supported || !sessionId || !walletId || !partyId) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    setError(undefined);
    setReady(undefined);
    const check = async () => {
      await verifyTransferWalletAccess(client, network, walletId, partyId, signal);
      const instrument = await readCantonCoinInstrument(network, signal);
      if (!signal.aborted) setReady({ sessionId, instrument });
    };
    void check().catch(() => {
      if (!controller.signal.aborted) setError(`Could not check transaction access on ${label}. Check the wallet or try again.`);
    });
    return () => controller.abort();
  }, [client, supported, sessionId, walletId, partyId, retry, network, label]);

  if (!session) return <section className={styles.result}><h2>Connect a {label} wallet</h2>
    <p>Use a funded wallet with transaction and ledger access.</p></section>;
  if (!supported) return <section className={styles.result}><h2>{label} transaction access needed</h2>
    <p role="status">{session.networkMismatch || detectNetworkMismatch(networkId, session.network)
      ? `Switch the wallet to ${label} and reconnect.`
      : 'This wallet session does not submit transactions.'}</p></section>;
  if (error) return <section className={styles.result}><h2>{label} transaction access unavailable</h2>
    <p role="alert">{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button></section>;
  if (!ready || ready.sessionId !== session.sessionId) return <section className={styles.result}><p role="status">Checking {label} ledger access…</p></section>;
  return <Transfer key={session.sessionId} instrument={ready.instrument} network={network} />;
}

export function TransferLab({ network }: { network: CantonCoinNetwork }) {
  const { label } = cantonCoinNetworks[network];
  const journal = useMemo(() => createTransactionJournal({
    namespace: `partylayer-transfer-lab:${network}`,
    storage: {
      getItem: key => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
      removeItem: key => window.localStorage.removeItem(key),
    },
  }), [network]);
  return <PartyLayerKit key={network} network={network} channel="beta" registryUrl="/registry"
    appName={`PartyLayer ${label} Transfer Test`} walletIcons={DEMO_WALLET_ICONS} walletConnect={DEMO_WALLET_CONNECT} transactionJournal={journal}>
    <main className={styles.page}>
      <div className={styles.container}>
        <nav className={styles.nav} aria-label="Test navigation">
          <Link href="/kit-demo" className={styles.brand}>
            <Image src="/favicon-new.svg" width={28} height={28} alt="" unoptimized /> PartyLayer Kit
          </Link>
          {/* Full page loads, not client-side navigation: some wallet SDKs
              (Loop) bind to one Canton network per page. */}
          <div aria-label="Transfer network" role="group" className={styles.networkLinks}>
            <a href="/kit-demo/transfer/devnet" aria-current={network === 'devnet' ? 'page' : undefined}>Devnet</a>
            <a href="/kit-demo/transfer/testnet" aria-current={network === 'testnet' ? 'page' : undefined}>Testnet</a>
            <a href="/kit-demo/transfer/mainnet" aria-current={network === 'mainnet' ? 'page' : undefined}>Mainnet</a>
          </div>
          <ConnectButton />
        </nav>
        <header className={styles.header}>
          <h1>{label} transfer test</h1>
          <p>Approve a Canton Coin transfer in your wallet and verify its result on the ledger.</p>
        </header>
        <p className={styles.notice}>
          <strong>{label} only</strong> {network === 'mainnet' ? 'Approved transfers move real Canton Coin and may incur fees.' : 'Approved transfers move test funds.'}
        </p>
        <div className={styles.grid}>
          <aside className={styles.guide} aria-label="Test instructions">
            <h2>Before you send</h2>
            <ol style={{ paddingInlineStart: '1.25rem' }}>
              <li>Connect a funded {label} wallet.</li>
              <li>Enter the party ID of a second wallet you control and an amount up to 1 CC.</li>
              <li>Review the transfer, then approve it in the wallet.</li>
            </ol>
            <p className={styles.boundary}>{label} Scan receives the details needed to prepare the command. Keep this page open to check the ledger result. If the transfer is pending, check for an offer in the receiving wallet.</p>
          </aside>
          <div className={styles.panel}><TransferPanel network={network} /></div>
        </div>
      </div>
    </main>
  </PartyLayerKit>;
}
