// @vitest-environment jsdom
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { toPartyId, toWalletId, type Session } from '@partylayer/core';
import type { WalletInfo } from '@partylayer/sdk';
import { ConnectButton, preloadWalletModal } from './connect-button';

// The picker is its own chunk; load it once so clicks open it synchronously.
beforeAll(async () => { await preloadWalletModal(); });

const wallet = { walletId: 'console', name: 'Console Wallet', capabilities: ['connect'],
  icons: {}, website: '', adapter: { packageName: 'test', versionRange: '*' }, docs: [],
  networks: ['devnet'], metadata: { transport: 'popup' } } as unknown as WalletInfo;
const state = vi.hoisted(() => ({ session: null as Session | null, connect: vi.fn(), reset: vi.fn() }));
vi.mock('./hooks', () => ({
  useClientSession: () => state.session,
  useWallets: () => ({ wallets: [wallet], isLoading: false }),
  useConnect: () => ({ connect: state.connect, error: null, reset: state.reset, isConnecting: false }),
  useDisconnect: () => ({ disconnect: vi.fn() }),
}));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => null }));

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('matchMedia', () => ({ matches: true })); state.session = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const base = { sessionId: 's1', partyId: toPartyId('party::alice'), walletId: toWalletId('console'), network: 'devnet' };

it('keeps the picker open on its network-mismatch view when the session is on the wrong network', async () => {
  const mismatched = { ...base, network: 'mainnet',
    networkMismatch: { expected: 'canton:da-devnet', actual: 'canton:da-mainnet' } } as unknown as Session;
  state.connect.mockResolvedValue(mismatched);
  const view = render(<ConnectButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Connect Wallet' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Console Wallet/ })); });
  // The SDK session event lands while the picker is still open.
  state.session = mismatched;
  view.rerender(<ConnectButton />);
  act(() => { vi.advanceTimersByTime(500); });
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('Mainnet');
  expect(dialog.textContent).not.toContain('canton:da-mainnet');
  expect(dialog.textContent).toContain('Devnet');
});

it('still closes the picker for a session on the right network', async () => {
  state.connect.mockResolvedValue(base as unknown as Session);
  const view = render(<ConnectButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Connect Wallet' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Console Wallet/ })); });
  state.session = base as unknown as Session;
  view.rerender(<ConnectButton />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.queryByRole('dialog')).toBeNull();
});
