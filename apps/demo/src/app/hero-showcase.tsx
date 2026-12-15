'use client';

/**
 * Demo-only kit for the hero's staged product shots.
 *
 * The hero shows the shipped components (ConnectButton in both of its states,
 * the picker in both layouts) side by side. A page can only be in one session
 * state at a time, so each staged piece runs on its own scripted client (the
 * one the /ui-states review page uses): one that is disconnected, one that is
 * already connected. They never touch the page's real session, never write
 * "last used", and are inert: no focus, no clicks, hidden from assistive tech.
 */
import { useState, type ReactNode } from 'react';
import { PartyLayerProvider, ThemeProvider, ConnectButton, useAccount, type WalletInfo } from '@partylayer/react';
import { createMockClient, PARTY } from './ui-states/mock-client';

/** A neutral, unbranded mark for the staged connected account: not any real wallet. */
const SHOWCASE_WALLET_ICON = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0B0F1A"/>' +
  '<rect x="15" y="20" width="34" height="25" rx="6" fill="none" stroke="#fff" stroke-width="4"/>' +
  '<path d="M38 32.5h11" stroke="#fff" stroke-width="4" stroke-linecap="round"/><circle cx="39.5" cy="32.5" r="2.6" fill="#fff"/></svg>',
);

const SHOWCASE_WALLET = {
  walletId: 'showcase',
  name: 'Canton Wallet',
  website: '',
  docs: [],
  networks: ['devnet', 'testnet', 'mainnet'],
  capabilities: ['connect'],
  adapter: { packageName: 'mock', versionRange: '*' },
  icons: { sm: SHOWCASE_WALLET_ICON },
  metadata: {},
} as unknown as WalletInfo;

/**
 * A scripted kit around staged components. `wallets` are the page's real
 * registry wallets (as the real picker lists them), so a staged picker shows
 * the same list; `connected` starts it with an account already connected.
 */
export function ShowcaseKit({ wallets, connected = false, theme, children }: {
  wallets: readonly WalletInfo[];
  connected?: boolean;
  theme?: 'light' | 'dark';
  children: ReactNode;
}) {
  const [client] = useState(() => createMockClient({
    // The neutral account wallet is only listed where an account is staged, so
    // a staged picker lists exactly the registry's wallets.
    wallets: connected ? [...wallets, SHOWCASE_WALLET] : [...wallets],
    session: connected ? { walletId: 'showcase', partyId: PARTY } as never : null,
    network: 'devnet',
  }));
  const kit = <PartyLayerProvider client={client} network="devnet">{children}</PartyLayerProvider>;
  return theme ? <ThemeProvider theme={theme}>{kit}</ThemeProvider> : kit;
}

/** The staged connected account: shown once its scripted session is in, so
 *  it never paints as a Connect button first. */
export function ShowcaseAccount() {
  const { status } = useAccount();
  return status === 'connected' ? <ConnectButton showNetwork="never" /> : null;
}
