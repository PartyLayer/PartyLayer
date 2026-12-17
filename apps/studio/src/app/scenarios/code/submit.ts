// Submit a transaction with useSubmitTransaction(): one wallet approval signs
// and executes the command; tx:status events trace it; `outcome` separates a
// definite failure from an unknown one that may still commit.
export const SUBMIT_APP = `import { useEffect, useState } from 'react';
import {
  PartyLayerKit,
  ConnectButton,
  useAccount,
  usePartyLayer,
  useSubmitTransaction,
} from '@partylayer/react';
import { catalog, useStudioTheme } from './studio';

const codeOf = (error: Error) => ('code' in error ? String(error.code) : error.name);

// An example Daml command. The mock wallet accepts any payload; a real wallet
// prepares, signs and executes it on the participant.
const command = {
  CreateCommand: {
    templateId: '#studio-example:Studio.Note:Note',
    createArguments: { owner: 'studio-user', text: 'Hello from PartyLayer Studio' },
  },
};

const STEPS = ['pending', 'submitted', 'committed'] as const;

function Submit() {
  const client = usePartyLayer();
  const { isConnected } = useAccount();
  const { submitTransaction, isSubmitting, error, outcome, hasUnresolved, acknowledgeUnknown } =
    useSubmitTransaction();
  const [statuses, setStatuses] = useState<string[]>([]);
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof submitTransaction>>>(null);

  // The SDK reports every status the wallet sends for this transaction.
  useEffect(() => client.on('tx:status', (event) => {
    setStatuses((previous) => [...previous, event.status]);
  }), [client]);

  async function onSubmit() {
    setStatuses([]);
    setReceipt(null);
    // Resolves to the receipt, or null: then read \`error\` and \`outcome\`.
    setReceipt(await submitTransaction({ signedTx: { commands: [command] } }));
  }

  if (!isConnected) return <p>Connect the mock wallet first, then submit.</p>;

  const failed = outcome === 'rejected' || outcome === 'failed';
  return (
    <>
      <div className="row">
        <button className="action" onClick={onSubmit} disabled={isSubmitting || hasUnresolved}>
          {isSubmitting ? 'Waiting for the wallet' : 'Submit transaction'}
        </button>
      </div>

      <section className="card" aria-label="Transaction status">
        <p className="label">tx:status</p>
        <ol className="steps">
          {STEPS.map((step) => (
            <li key={step} data-state={statuses.includes(step) ? 'done' : failed && step === 'committed' ? 'failed' : 'idle'}>
              {statuses.includes(step) ? '✓ ' : ''}{step}
            </li>
          ))}
        </ol>
        {receipt && (
          <dl>
            <dt>updateId</dt>
            <dd><code>{receipt.updateId ?? 'not reported'}</code></dd>
            <dt>commandId</dt>
            <dd><code>{receipt.commandId ?? 'not reported'}</code></dd>
          </dl>
        )}
      </section>

      {error && (
        <section className="card error" role="alert">
          <p className="label">useSubmitTransaction().error</p>
          <p><strong>{codeOf(error)}</strong> {error.message}</p>
          <p>
            outcome: <span className={outcome === 'unknown' ? 'badge warn' : 'badge bad'}>{outcome}</span>{' '}
            {outcome === 'unknown'
              ? 'It may still commit. Check the ledger; never resend it under a new command id.'
              : 'It did not commit. The user can fix the cause and send a new one.'}
          </p>
          {hasUnresolved && (
            <div className="row">
              <button className="action secondary" onClick={acknowledgeUnknown}>
                I checked the ledger: it did not commit
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

export default function App() {
  const theme = useStudioTheme();
  return (
    <PartyLayerKit network="devnet" appName="PartyLayer Studio" theme={theme} {...catalog}>
      <main>
        <h1>Submit a transaction</h1>
        <div className="row">
          <ConnectButton />
        </div>
        <Submit />
      </main>
    </PartyLayerKit>
  );
}
`;
