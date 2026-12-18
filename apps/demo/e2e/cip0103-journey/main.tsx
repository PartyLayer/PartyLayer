/**
 * TEST-ONLY user-journey harness: the real kit UI (`PartyLayerKit`,
 * `ConnectButton` and the hooks) against a spec-exact CIP-0103 wallet reached
 * through both paths (./wallet). Built and served only by the journey e2e
 * (cip0103-journey.spec.ts) with esbuild; never part of the demo build.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  ConnectButton,
  PartyLayerKit,
  useAccount,
  useDisconnect,
  usePartyLayer,
  useSignMessage,
  useSubmitTransaction,
} from '@partylayer/react';
import { installExtensionWallet, officialProviderAdapter, PARTY, type WalletControls } from './wallet';

const extension = installExtensionWallet();
const official = officialProviderAdapter();
declare global {
  interface Window { __journey: { a: WalletControls; b: WalletControls } }
}
window.__journey = { a: extension, b: official.controls };

const COMMAND = { CreateCommand: { templateId: '#journey:Main:Asset', createArguments: { owner: PARTY } } };

interface TxStatus { status: string; commandId?: string; updateId?: string }

function errorText(error: unknown): string {
  if (!error) return '';
  const e = error as { code?: unknown; message?: unknown };
  return `${String(e.code ?? '')}: ${String(e.message ?? '')}`;
}

function Journey() {
  const client = usePartyLayer();
  const account = useAccount();
  const sign = useSignMessage();
  const submit = useSubmitTransaction();
  const { disconnect } = useDisconnect();
  const [signature, setSignature] = React.useState('');
  const [receipt, setReceipt] = React.useState('');
  const [statuses, setStatuses] = React.useState<TxStatus[]>([]);
  const [count, setCount] = React.useState(0);

  React.useEffect(() => client.on('tx:status', (event: TxStatus) => {
    setStatuses((list) => [...list, { status: event.status, ...(event.commandId ? { commandId: event.commandId } : {}), ...(event.updateId ? { updateId: event.updateId } : {}) }]);
  }), [client]);

  const onSign = async () => {
    const result = await sign.signMessage({ message: 'journey' });
    setSignature(result ? result.signature : '');
  };
  const onSubmit = async () => {
    const next = count + 1;
    setCount(next);
    const result = await submit.submitTransaction({ signedTx: { commands: [COMMAND], commandId: `journey-${next}` } } as never);
    setReceipt(result ? JSON.stringify({ commandId: result.commandId, updateId: result.updateId }) : '');
  };

  return (
    <main>
      <ConnectButton />
      <dl>
        <dt>status</dt><dd data-testid="status">{account.status}</dd>
        <dt>party</dt><dd data-testid="party">{account.party ?? ''}</dd>
        <dt>network</dt><dd data-testid="network">{account.networkId ?? ''}</dd>
        <dt>mismatch</dt><dd data-testid="mismatch">{account.networkMismatch ? `${account.networkMismatch.expected} ${account.networkMismatch.actual}` : ''}</dd>
        <dt>last error</dt><dd data-testid="last-error">{errorText(account.lastError)}</dd>
      </dl>
      <button type="button" data-testid="sign" onClick={onSign}>Sign message</button>
      <output data-testid="signature">{signature}</output>
      <output data-testid="sign-error">{errorText(sign.error)}</output>
      <button type="button" data-testid="submit" onClick={onSubmit}>Submit transaction</button>
      <output data-testid="receipt">{receipt}</output>
      <output data-testid="submit-error">{errorText(submit.error)}</output>
      <output data-testid="outcome">{submit.outcome ?? ''}</output>
      <output data-testid="unresolved">{String(submit.hasUnresolved)}</output>
      <button type="button" data-testid="acknowledge" onClick={submit.acknowledgeUnknown}>I checked the ledger</button>
      <output data-testid="statuses">{JSON.stringify(statuses)}</output>
      <button type="button" data-testid="disconnect" onClick={() => { void disconnect().catch(() => {}); }}>Disconnect</button>
    </main>
  );
}

function App() {
  return (
    <PartyLayerKit
      network="devnet"
      appName="CIP-0103 journey"
      registryUrl="/registry"
      adapters={[official.adapter as never]}
    >
      <Journey />
    </PartyLayerKit>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
