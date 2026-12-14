// @vitest-environment jsdom
/**
 * A wallet with an extension AND a mobile transport whose extension is absent
 * falls back with a LIVE attempt. The QR phase must never be shown with no
 * connect running behind it, and when the fallback is not available either the
 * user gets the install view with Try Again, not a spinner that never ends.
 */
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
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: () => true }));
vi.mock('qrcode', () => ({ toString: vi.fn(async () => '<svg data-qr="1"></svg>') }));

const notInstalled = () => Object.assign(new Error('not installed'), { code: 'WALLET_NOT_INSTALLED' });

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  state.wallets = [{ walletId: 'console', name: 'Console Wallet',
    capabilities: ['connect', 'injected', 'deeplink', 'remoteSigner'], icons: {}, website: '',
    adapter: { packageName: 'builtin', versionRange: '*' }, docs: [], networks: ['devnet'],
    metadata: { transport: 'extensionMobile' } } as unknown as WalletInfo];
  state.client.connect.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

it('extension absent: starts a live non-extension attempt that can fill the QR', async () => {
  let pending: { signal: AbortSignal; onDisplayUri?: (uri: string) => void } | null = null;
  state.client.connect
    .mockImplementationOnce(() => Promise.reject(notInstalled()))
    .mockImplementationOnce((opts: { signal: AbortSignal; onDisplayUri?: (uri: string) => void }) => {
      pending = opts;
      return new Promise(() => {});
    });
  render(<WalletModal isOpen onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /Console Wallet/ }));
  await flush();

  expect(state.client.connect).toHaveBeenCalledTimes(2);
  expect(state.client.connect.mock.calls[1][0]).toMatchObject({ walletId: 'console', preferInstalled: false });
  expect(pending!.signal.aborted).toBe(false);
  // The fallback attempt is live, so it can deliver the pairing URI the QR shows.
  await act(async () => { pending!.onDisplayUri?.('wc:abc@2?relay-protocol=irn&symKey=1'); });
  await flush();
  // The connecting view appears once the attempt has run 150 ms (anti-flicker).
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
  expect(document.querySelector('img[src^="data:image/svg+xml"]')).not.toBeNull();
});

it('fallback not available either: install view with Try Again, never an endless QR spinner', async () => {
  state.client.connect.mockImplementation(() => Promise.reject(notInstalled()));
  render(<WalletModal isOpen onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /Console Wallet/ }));
  await flush();

  expect(state.client.connect).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/Generating QR code/i)).toBeNull();
  expect(screen.getByText(/browser extension isn't installed/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
  await flush();
  // Try Again runs the extension attempt and its fallback again.
  expect(state.client.connect).toHaveBeenCalledTimes(4);
  expect(state.client.connect.mock.calls[2][0]).toMatchObject({ preferInstalled: true });
});
