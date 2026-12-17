// Sign a message with useSignMessage(): the wallet signs, the app reads the
// SignedMessage or the PartyLayer error code.
export const SIGN_APP = `import { useState } from 'react';
import {
  PartyLayerKit,
  ConnectButton,
  useAccount,
  useSignMessage,
} from '@partylayer/react';
import { catalog, useStudioTheme } from './studio';

// Every PartyLayer error carries a stable \`code\` (USER_REJECTED, TIMEOUT, ...).
const codeOf = (error: Error) => ('code' in error ? String(error.code) : error.name);

function SignForm() {
  const { isConnected } = useAccount();
  const { signMessage, isSigning, error } = useSignMessage();
  const [message, setMessage] = useState('Sign in to PartyLayer Studio');
  const [signed, setSigned] = useState<Awaited<ReturnType<typeof signMessage>>>(null);

  async function onSign() {
    setSigned(null);
    // Resolves to the SignedMessage, or null when the wallet refused or failed:
    // the reason is in \`error\`.
    const result = await signMessage({ message, nonce: crypto.randomUUID() });
    setSigned(result);
  }

  if (!isConnected) return <p>Connect the mock wallet first, then sign.</p>;

  return (
    <>
      <div className="row">
        <label htmlFor="message" className="label">Message</label>
      </div>
      <div className="row">
        <input id="message" value={message} onChange={(event) => setMessage(event.target.value)} />
        <button className="action" onClick={onSign} disabled={isSigning || !message}>
          {isSigning ? 'Waiting for the wallet' : 'Sign message'}
        </button>
      </div>

      {signed && (
        <section className="card" aria-label="Signed message">
          <p className="label">SignedMessage</p>
          <dl>
            <dt>signature</dt>
            <dd><code>{String(signed.signature)}</code></dd>
            <dt>signed by</dt>
            <dd><code>{String(signed.partyId)}</code></dd>
            <dt>message</dt>
            <dd><code>{signed.message}</code></dd>
          </dl>
        </section>
      )}

      {error && (
        <section className="card error" role="alert">
          <p className="label">useSignMessage().error</p>
          <p><strong>{codeOf(error)}</strong> {error.message}</p>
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
        <h1>Sign a message</h1>
        <div className="row">
          <ConnectButton />
        </div>
        <SignForm />
      </main>
    </PartyLayerKit>
  );
}
`;
