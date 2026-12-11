'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectButton, PartyLayerKit, useClientSession, usePartyLayer, useRecentTransactions, type UseTransactionFlowParameters } from '@partylayer/react';
import { TransferForm, type OperationOutcome, type OperationPreparationContext } from '@partylayer/react/operations';
import { detectNetworkMismatch, type TokenInstrumentId, type TransferIntent } from '@partylayer/core';
import {
  confirmDevnetTransfer, DEVNET, prepareDevnetTransfer, readDevnetInstrument, supportsDevnetTransfer, type ExpectedTransfer,
} from '../../lib/devnet-transfer';
import { DEMO_WALLET_ICONS } from '../../lib/demo-registry';
import { WC_METADATA, wcProjectId } from '../../lib/walletconnect-demo';
import styles from '../transfer-preview/transfer-preview.module.css';

const walletConnect = { projectId: wcProjectId(), metadata: WC_METADATA };

function Transfer({ instrument }: { instrument: TokenInstrumentId }) {
  const client = usePartyLayer();
  const transactions = useRecentTransactions();
  const expected = useRef<ExpectedTransfer | null>(null);
  const [outcome, setOutcome] = useState<OperationOutcome | null>(null);
  const prepare = useCallback(async (input: TransferIntent, context: OperationPreparationContext) => {
    const result = await prepareDevnetTransfer(client, instrument, input, context);
    context.signal.throwIfAborted();
    expected.current = result.expected;
    setOutcome(null);
    return result.prepared;
  }, [client, instrument]);
  const confirm = useCallback<NonNullable<UseTransactionFlowParameters['confirm']>>(async ({ transaction, signal }) => {
    const intent = expected.current;
    if (!intent || intent.commandId !== transaction.commandId) {
      return { status: 'unknown', reason: 'The reviewed transfer is no longer available in this session.' };
    }
    const verified = await confirmDevnetTransfer(client, transaction, intent, signal);
    signal.throwIfAborted();
    setOutcome(verified);
    return { status: 'confirmed', updateId: verified.updateId };
  }, [client]);

  const transaction = transactions.find(item => item.commandId === expected.current?.commandId);
  return <>
    <TransferForm networkId={DEVNET} instrumentId={instrument} tokenName="Devnet Canton Coin"
      prepare={prepare} confirm={confirm} outcome={outcome} />
    {transaction?.status === 'unknown' && transaction.error && <p role="status" className={styles.boundary}>
      {transaction.error.message}
    </p>}
  </>;
}

function TransferPanel() {
  const session = useClientSession();
  const [instrument, setInstrument] = useState<TokenInstrumentId>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const supported = supportsDevnetTransfer(session);

  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    setError(undefined);
    void readDevnetInstrument(signal).then(
      result => { if (!signal.aborted) setInstrument(result); },
      reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not reach Devnet Scan.'); },
    );
    return () => controller.abort();
  }, [supported, retry]);

  if (!session) return <section className={styles.result}><h2>Connect a Devnet wallet</h2>
    <p>Use a funded wallet with transaction and ledger access.</p></section>;
  if (!supported) return <section className={styles.result}><h2>Devnet transaction access needed</h2>
    <p role="status">{session.networkMismatch || detectNetworkMismatch(DEVNET, session.network)
      ? 'Switch the wallet to Devnet and reconnect.'
      : !session.capabilitiesSnapshot.includes('submitTransaction')
        ? 'The connected wallet session does not submit transactions.'
        : 'This wallet session needs Ledger API access to read the sender’s holdings and verify the transfer.'}</p></section>;
  if (error) return <section className={styles.result}><h2>Devnet registry unavailable</h2>
    <p role="alert">{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button></section>;
  if (!instrument) return <section className={styles.result}><p role="status">Loading the Devnet Canton Coin issuer…</p></section>;
  return <Transfer key={session.sessionId} instrument={instrument} />;
}

export function DevnetTransfer() {
  return <PartyLayerKit network="devnet" channel="beta" registryUrl="/registry"
    appName="PartyLayer Devnet Transfer Test" walletIcons={DEMO_WALLET_ICONS} walletConnect={walletConnect}>
    <main className={styles.page}>
      <div className={styles.container}>
        <nav className={styles.nav} aria-label="Test navigation">
          <Link href="/kit-demo" className={styles.brand}>
            <Image src="/favicon-new.svg" width={28} height={28} alt="" unoptimized /> PartyLayer Kit
          </Link>
          <ConnectButton />
        </nav>
        <header className={styles.header}>
          <h1>Devnet transfer test</h1>
          <p>Approve a Canton Coin transfer in your wallet and verify its result on the ledger.</p>
        </header>
        <p className={styles.notice}>
          <strong>Devnet only</strong> Approved transfers move test funds.
        </p>
        <div className={styles.grid}>
          <aside className={styles.guide} aria-label="Test instructions">
            <h2>Before you send</h2>
            <ol style={{ paddingInlineStart: '1.25rem' }}>
              <li>Connect a funded Devnet wallet.</li>
              <li>Enter the party ID of a second wallet you control and a test amount up to 1 CC.</li>
              <li>Review the transfer, then approve it in the wallet.</li>
            </ol>
            <p className={styles.boundary}>Devnet Scan receives the details needed to prepare the command. Keep this page open to check the ledger result. If the transfer is pending, check for an offer in the receiving wallet.</p>
          </aside>
          <div className={styles.panel}><TransferPanel /></div>
        </div>
      </div>
    </main>
  </PartyLayerKit>;
}
