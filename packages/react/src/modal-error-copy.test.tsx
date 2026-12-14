// @vitest-environment jsdom
/**
 * Connect errors read as translated, user-facing copy (the SDK's English or
 * developer-facing message stays under "Details"), are announced to screen
 * readers, and a strict network refusal uses the wrong-network view.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WalletInfo } from '@partylayer/sdk';
import { WalletModal } from './modal';
import { PartyLayerLocaleProvider } from './localization';

const state = vi.hoisted(() => ({
  client: { connect: vi.fn() }, wallets: [] as WalletInfo[], isLoading: false,
  error: null as Error | null, refreshWallets: vi.fn(async () => {}),
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => state }));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => undefined }));
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: () => true }));

const wallet = (extra: Record<string, unknown> = {}) => ({ walletId: 'w', name: 'Test Wallet', capabilities: ['connect'],
  icons: {}, website: '', adapter: { packageName: 'x', versionRange: '*' }, docs: [], networks: ['devnet'],
  metadata: { transport: 'popup' }, ...extra }) as unknown as WalletInfo;

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  state.wallets = [wallet()];
  state.error = null;
  state.client.connect.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const fail = async (error: Error, locale?: string) => {
  state.client.connect.mockRejectedValue(error);
  render(<PartyLayerLocaleProvider locale={locale}><WalletModal isOpen onClose={() => {}} /></PartyLayerLocaleProvider>);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ })); });
  await act(async () => { await Promise.resolve(); });
};
const coded = (code: string, message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { code, ...extra });

it.each([
  ['WALLET_REFUSED', 'Wallet refused connect: tab is not active', /declined the request/],
  ['SESSION_EXPIRED', 'Session "s1" has expired', /session has ended/],
  ['TRANSPORT_ERROR', 'Not connected to Cantor8', /could not be reached/],
  ['WALLET_NOT_FOUND', 'Wallet "walley is unavailable on canton:da-testnet" not found', /not available on this network/],
  ['ADAPTER_NOT_REGISTERED', 'Register it with createPartyLayer: adapters: [...]', /not set up in this app/],
  ['REGISTRY_VERIFICATION_FAILED', 'Registry verification failed: bad signature', /could not be verified/],
  ['INTERNAL_ERROR', 'Unknown error in connect', /Something went wrong/],
])('%s shows user copy in an alert, with the SDK message only under Details', async (code, message, copy) => {
  await fail(coded(code, message));
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toMatch(copy);
  expect(alert.textContent).not.toContain(message);
  expect(screen.getByText('Details')).toBeTruthy();
});

it('a busy refusal says another connection is open', async () => {
  await fail(coded('TRANSPORT_ERROR', 'Another wallet connection is still in progress.', { details: { busy: true } }));
  expect(screen.getByRole('alert').textContent).toMatch(/Another wallet connection is still open/);
});

it('translates the copy (no English SDK text in Turkish)', async () => {
  await fail(coded('WALLET_REFUSED', 'Wallet refused connect: tab is not active'), 'tr');
  expect(screen.getByRole('alert').textContent).toContain('Cüzdan isteği reddetti');
});

it('a cancellation gets a neutral title, not "Connection Failed"', async () => {
  await fail(coded('USER_REJECTED', 'User rejected'));
  expect(screen.getByRole('alert').textContent).toContain('Request cancelled');
  expect(screen.queryByText('Connection Failed')).toBeNull();
});

it('a strict network refusal uses the wrong-network view with readable network names', async () => {
  await fail(coded('NETWORK_MISMATCH', 'mismatch', { expected: 'canton:da-devnet', actual: 'canton:da-mainnet' }));
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain('Wrong network');
  expect(alert.textContent).toContain('Mainnet');
  expect(alert.textContent).not.toContain('canton:da-mainnet');
});

it('a failed wallet list offers Try Again instead of "install a wallet"', async () => {
  state.wallets = [];
  state.error = coded('REGISTRY_FETCH_FAILED', 'registry down');
  render(<WalletModal isOpen onClose={() => {}} />);
  expect(screen.getByRole('alert').textContent).toMatch(/Couldn't load wallets/);
  expect(screen.queryByText(/Install a CIP-0103/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  expect(state.refreshWallets).toHaveBeenCalledTimes(1);
});

it('the Beta badge and the CIP-0103 tooltip are translated', async () => {
  state.wallets = [wallet({ metadata: { transport: 'popup', beta: 'true' }, cip0103: { native: true } })];
  render(<PartyLayerLocaleProvider locale="tr"><WalletModal isOpen onClose={() => {}} /></PartyLayerLocaleProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(screen.getByText('Beta')).toBeTruthy();
  expect(document.querySelector('[title="CIP-0103 yerel"]')).not.toBeNull();
});
