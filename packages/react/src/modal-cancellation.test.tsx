// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WalletInfo } from '@partylayer/sdk';
import { WalletModal } from './modal';

const state = vi.hoisted(() => ({
  client: { connect: vi.fn() }, wallets: [] as WalletInfo[], isLoading: false,
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => state }));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => undefined }));
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: () => false }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  state.wallets = [{ walletId: 'test-wallet', name: 'Test Wallet', capabilities: ['connect'],
    icons: {}, website: '', adapter: { packageName: 'test', versionRange: '*' }, docs: [],
    networks: ['devnet'], metadata: { transport: 'popup' } } as unknown as WalletInfo];
  state.client.connect.mockReset().mockImplementation(({ signal }: { signal: AbortSignal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(['Back', 'Close'])('cancels approval on %s and allows a fresh click', async (action) => {
  const onClose = vi.fn();
  const view = render(<WalletModal isOpen onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ }));
  // The connecting view appears once the attempt has run 150 ms (anti-flicker).
  act(() => { vi.advanceTimersByTime(300); });
  const previous = state.client.connect.mock.calls[0][0].signal as AbortSignal;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: action })); });
  expect(previous.aborted).toBe(true);
  if (action === 'Close') {
    view.rerender(<WalletModal isOpen={false} onClose={onClose} />);
    view.rerender(<WalletModal isOpen onClose={onClose} />);
  }
  fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ }));
  expect(state.client.connect).toHaveBeenCalledTimes(2);
  expect(state.client.connect.mock.calls[1][0].signal.aborted).toBe(false);
});
