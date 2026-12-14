// @vitest-environment jsdom
/**
 * Reload with a saved session: while it restores, the button is a disabled
 * "Connecting..." (not a clickable "Connect Wallet" whose picker the restore
 * then closes). After a connect from the picker, focus lands on the account
 * button, not on <body>.
 */
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { toPartyId, toWalletId, type Session } from '@partylayer/core';
import type { WalletInfo } from '@partylayer/sdk';
import { renderToString } from 'react-dom/server';
import { ConnectButton, preloadWalletModal } from './connect-button';

// The picker is its own chunk; load it once so clicks open it synchronously.
beforeAll(async () => { await preloadWalletModal(); });

const wallet = { walletId: 'console', name: 'Console Wallet', capabilities: ['connect'],
  icons: {}, website: '', adapter: { packageName: 'test', versionRange: '*' }, docs: [],
  networks: ['devnet'], metadata: { transport: 'popup' } } as unknown as WalletInfo;
const state = vi.hoisted(() => ({ session: null as Session | null, isRestoring: false, connect: vi.fn(), reset: vi.fn() }));
vi.mock('./hooks', () => ({
  useClientSession: () => state.session,
  useWallets: () => ({ wallets: [wallet], isLoading: false }),
  useConnect: () => ({ connect: state.connect, error: null, reset: state.reset, isConnecting: false }),
  useDisconnect: () => ({ disconnect: vi.fn() }),
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => ({ isRestoring: state.isRestoring, client: null }) }));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => null }));

beforeEach(() => { vi.stubGlobal('matchMedia', () => ({ matches: true })); state.session = null; state.isRestoring = false; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const session = { sessionId: 's1', partyId: toPartyId('party::alice'), walletId: toWalletId('console'), network: 'devnet' } as unknown as Session;

it('shows a disabled "Connecting..." while the saved session restores, then the account', async () => {
  state.isRestoring = true;
  const view = render(<ConnectButton />);
  await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
  const button = screen.getByRole('button');
  expect(button.textContent).toContain('Connecting...');
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Connect Wallet' })).toBeNull();
  state.isRestoring = false;
  state.session = session;
  view.rerender(<ConnectButton />);
  expect(screen.getByRole('button', { name: /^Account party, ID ending l i c e/ })).toBeTruthy();
});

it('moves focus to the account button after a connect from the picker', async () => {
  state.connect.mockResolvedValue(session);
  const view = render(<ConnectButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Connect Wallet' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Console Wallet/ })); });
  state.session = session;
  await act(async () => { view.rerender(<ConnectButton />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
  expect(document.activeElement?.tagName).toBe('BUTTON');
  expect(document.activeElement?.textContent).toMatch(/party::alice/);
});

it('renders the server and first paint as an inert "Connect Wallet", never "Connecting...", for a visitor with nothing to restore', async () => {
  state.isRestoring = true;
  const html = renderToString(<ConnectButton />);
  expect(html).not.toContain('Connecting...');
  expect(html).toContain('Connect Wallet');
  expect(html).toContain('disabled');
  const view = render(<ConnectButton />);
  const button = screen.getByRole('button', { name: 'Connect Wallet' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  // No saved session: the restore answers at once and the button is usable.
  state.isRestoring = false;
  view.rerender(<ConnectButton />);
  expect((screen.getByRole('button', { name: 'Connect Wallet' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByText('Connecting...')).toBeNull();
});
