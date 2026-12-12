'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConnectButton, PartyLayerKit, RecentTransactions, useClientSession, usePartyLayer, useRecentTransactions, type UseTransactionFlowParameters } from '@partylayer/react';
import { createTransactionJournal } from '@partylayer/react/journal';
import { TransferForm, type OperationOutcome, type OperationPreparationContext } from '@partylayer/react/operations';
import { detectNetworkMismatch, type TokenInstrumentId, type TransferIntent } from '@partylayer/core';
import { createWalletLedgerReader } from '@partylayer/sdk';
import {
  cantonCoinNetworks, confirmCantonCoinTransfer, prepareCantonCoinTransfer, readCantonCoinInstrument, resolveAcknowledgedTransfer, supportsCantonCoinTransfer, transferUpdateId,
  updateIdFromTxStatus, verifyMainnetTransferWallet, verifyTransferWalletAccess,
  type CantonCoinNetwork, type ExpectedTransfer,
} from '../../../lib/canton-coin-transfer';
import { DEMO_WALLET_ICONS } from '../../../lib/demo-registry';
import { WC_METADATA, wcProjectId } from '../../../lib/walletconnect-demo';
import styles from '../../transfer-preview/transfer-preview.module.css';

const walletConnect = { projectId: wcProjectId(), metadata: WC_METADATA };

function Transfer({ instrument, network }: { instrument: TokenInstrumentId; network: CantonCoinNetwork }) {
  const { label, networkId } = cantonCoinNetworks[network];
  const client = usePartyLayer();
  const transactions = useRecentTransactions();
  const expected = useRef<ExpectedTransfer | null>(null);
  // Update ids that wallets push after acknowledging a submission (for
  // example Loop's transaction update), keyed by the reviewed command id.
  const reportedUpdates = useRef(new Map<string, string>());
  // Ledger end read before each reviewed submission, so a later read-only
  // completions lookup only searches commands after it.
  const ledgerEnds = useRef(new Map<string, number>());
  const reader = useMemo(() => createWalletLedgerReader(client, { networkId }), [client, networkId]);
  const [outcome, setOutcome] = useState<OperationOutcome | null>(null);
  useEffect(() => client.on('tx:status', event => {
    const commandId = expected.current?.commandId;
    const updateId = commandId ? updateIdFromTxStatus(event, commandId) : undefined;
    if (commandId && updateId) reportedUpdates.current.set(commandId, updateId);
  }), [client]);
  const prepare = useCallback(async (input: TransferIntent, context: OperationPreparationContext) => {
    const result = await prepareCantonCoinTransfer(client, network, input, context);
    context.signal.throwIfAborted();
    try {
      ledgerEnds.current.set(result.expected.commandId, await reader.readLedgerEnd(context.signal));
    } catch { /* optional: without it an acknowledged transfer stays unknown until the wallet reports its update ID */ }
    context.signal.throwIfAborted();
    expected.current = result.expected;
    setOutcome(null);
    return result.prepared;
  }, [client, network, reader]);
  const confirm = useCallback<NonNullable<UseTransactionFlowParameters['confirm']>>(async ({ transaction, signal }) => {
    const intent = expected.current;
    if (!intent || intent.commandId !== transaction.commandId) {
      return { status: 'unknown', reason: 'The reviewed transfer is no longer available in this session.' };
    }
    let reported = reportedUpdates.current.get(intent.commandId);
    const begin = ledgerEnds.current.get(intent.commandId);
    if (!transferUpdateId(transaction, reported) && begin !== undefined) {
      // Loop acknowledges without an update ID: find the command's completion.
      const resolution = await resolveAcknowledgedTransfer(reader, intent, begin, signal);
      signal.throwIfAborted();
      if (resolution.status === 'failed') return { status: 'failed', reason: `The ledger rejected the transfer: ${resolution.reason}` };
      if (resolution.status === 'committed') reported = resolution.updateId;
    }
    if (!transferUpdateId(transaction, reported)) {
      // An acknowledgement without a ledger update id is not a failure: the
      // transfer may still commit. Report unknown and never send it again.
      return { status: 'unknown', reason: 'The wallet accepted the transfer but has not reported its ledger update ID yet. Check the wallet activity, then check the status here. Do not send it again.' };
    }
    const verified = await confirmCantonCoinTransfer(client, transaction, intent, signal, reported);
    signal.throwIfAborted();
    setOutcome(verified);
    return { status: 'confirmed', updateId: verified.updateId };
  }, [client, reader]);

  const checkMainnet = useCallback(async (signal: AbortSignal) => {
    const intent = expected.current;
    if (!intent) throw new Error('Review the Mainnet transfer before approving.');
    await verifyMainnetTransferWallet(client, intent.sender, signal);
  }, [client]);
  const transaction = transactions.find(item => item.commandId === expected.current?.commandId);
  const restored = transactions.filter(item => item.restored && item.status === 'unknown');
  return <>
    {restored.length > 0 && <aside className={styles.notice}>
      <p>Earlier transfers still need a status check. Check your wallet activity before sending again.</p>
      <RecentTransactions transactions={restored} />
    </aside>}
    <TransferForm networkId={networkId} instrumentId={instrument} tokenName={`${label} Canton Coin`}
      prepare={prepare} confirm={confirm} outcome={outcome}
      verifyBeforeSubmit={network === 'mainnet' ? checkMainnet : undefined} />
    {transaction?.status === 'unknown' && transaction.error && <p role="status" className={styles.boundary}>
      {transaction.error.message}
    </p>}
  </>;
}

function TransferPanel({ network }: { network: CantonCoinNetwork }) {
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
    appName={`PartyLayer ${label} Transfer Test`} walletIcons={DEMO_WALLET_ICONS} walletConnect={walletConnect} transactionJournal={journal}>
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
