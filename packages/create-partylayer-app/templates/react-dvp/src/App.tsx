/**
 * The DvP vertical example shell.
 *
 * PartyLayerKit provides the session + theme context (mirroring the react-vite
 * template's setup), themed with the `gold` family and a light/dark toggle. The
 * header carries the connect UI and a DEMO-PARTY switcher: switching the demo party
 * changes whose data every section reads and who acts (venue vs counterparty). It
 * is app state, separate from the wallet session.
 */
import { useState } from 'react';
import {
  PartyLayerKit,
  ConnectButton,
  SynchronizerSwitcher,
  themes,
  type SynchronizerOption,
} from '@partylayer/react';
import { DemoProvider } from './context/DemoContext';
import { demoBackend } from './lib/backend';
import { PARTIES, PARTY_ORDER } from './lib/fixtures';
import type { DemoPartyKey } from './lib/types';
import { Trades } from './sections/Trades';
import { MyAllocations } from './sections/MyAllocations';
import { Holdings } from './sections/Holdings';
import './App.css';

// PartyLayerKit uses the public SDK default wallet catalog.
// WalletConnect needs your own project id (see .env.example). Without one the
// WalletConnect row stays hidden and development builds log how to enable it.
const walletConnectProjectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;
const walletConnect = walletConnectProjectId ? { projectId: walletConnectProjectId } : undefined;

const SYNCHRONIZERS: SynchronizerOption[] = [
  { networkId: 'canton:da-devnet', label: 'DevNet' },
  { networkId: 'canton:da-testnet', label: 'TestNet' },
];

export default function App() {
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [party, setParty] = useState<DemoPartyKey>('venue');
  const [synchronizer, setSynchronizer] = useState('canton:da-devnet');

  const theme = mode === 'dark' ? themes.gold.dark : themes.gold.light;

  return (
    <PartyLayerKit network="devnet" appName="PartyLayer DvP" theme={theme} walletConnect={walletConnect}>
      <DemoProvider value={{ party, setParty, backend: demoBackend, mode }}>
        <div className={'app app-' + mode}>
          <header className="topbar">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true" />
              <div>
                <div className="brand-title">DvP</div>
                <div className="brand-sub">delivery versus payment, CIP-0056 allocations</div>
              </div>
            </div>

            <div className="topbar-controls">
              <div className="party-switch" role="group" aria-label="demo party">
                <span className="party-switch-label">demo party</span>
                {PARTY_ORDER.map((p) => (
                  <button
                    key={p}
                    className={'party-chip' + (party === p ? ' party-chip-on' : '')}
                    onClick={() => setParty(p)}
                  >
                    {PARTIES[p].label}
                  </button>
                ))}
              </div>

              <SynchronizerSwitcher
                networkId={synchronizer}
                options={SYNCHRONIZERS}
                onSwitch={setSynchronizer}
              />

              <button
                className="btn btn-ghost"
                onClick={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))}
              >
                {mode === 'dark' ? 'Light' : 'Dark'}
              </button>

              <ConnectButton />
            </div>
          </header>

          <p className="acting-line">
            Acting as <strong>{PARTIES[party].label}</strong>{' '}
            <code>{PARTIES[party].partyId}</code>.{' '}
            {party === 'venue'
              ? 'The venue creates trades and settles atomically once both legs are allocated.'
              : 'Allocate your leg of a trade, or reject it.'}
          </p>

          <main className="grid">
            <Trades />
            <MyAllocations />
            <Holdings />
          </main>

          <footer className="footer">
            Demo backend, in-memory fixtures. Model 2: the dApp supplies every read and submit.
            See the README for the atomic settle semantics and real-mode wiring.
          </footer>
        </div>
      </DemoProvider>
    </PartyLayerKit>
  );
}
