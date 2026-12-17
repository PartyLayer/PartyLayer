// Connect a wallet: PartyLayerKit + ConnectButton, the setup the quick start
// teaches, with the account state and connection events read from hooks.
export const CONNECT_APP = `import { useState } from 'react';
import {
  PartyLayerKit,
  ConnectButton,
  useAccount,
  useAccountEffect,
} from '@partylayer/react';
import { catalog, useStudioTheme } from './studio';

function Account() {
  const { status, party, networkId } = useAccount();
  const [events, setEvents] = useState<string[]>([]);
  const log = (line: string) =>
    setEvents((previous) => [...previous, new Date().toLocaleTimeString() + '  ' + line]);

  // Runs once per transition, not on every render.
  useAccountEffect({
    onConnect: ({ account }) => log('connected as ' + (account?.partyId ?? 'unknown party')),
    onDisconnect: () => log('disconnected'),
  });

  return (
    <section className="card" aria-label="Account">
      <p className="label">useAccount()</p>
      <dl>
        <dt>status</dt>
        <dd><span className={status === 'connected' ? 'badge ok' : 'badge'}>{status}</span></dd>
        <dt>party</dt>
        <dd><code>{party ?? 'none'}</code></dd>
        <dt>network</dt>
        <dd><code>{networkId ?? 'none'}</code></dd>
      </dl>
      {events.length > 0 && (
        <>
          <p className="label">useAccountEffect()</p>
          <ul className="log">
            {events.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}

export default function App() {
  const theme = useStudioTheme();
  return (
    // One kit at the app boundary: discovery, the wallet picker and the session.
    <PartyLayerKit network="devnet" appName="PartyLayer Studio" theme={theme} {...catalog}>
      <main>
        <h1>Connect a wallet</h1>
        <p>Pick Mock Wallet in the picker. The wallets from the public registry are listed too.</p>
        <div className="row">
          <ConnectButton />
        </div>
        <Account />
      </main>
    </PartyLayerKit>
  );
}
`;
