// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Session, WalletInfo } from '@partylayer/sdk';
import { PopupBlockedError } from '@partylayer/core';
import { WalletModal } from './modal';

const state = vi.hoisted(() => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: {} as Record<string, any>,
  wallets: [] as WalletInfo[], isLoading: false,
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => state }));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => undefined }));
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: () => false }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  state.wallets = [{ walletId: 'vala', name: 'Vala Wallet', capabilities: ['connect'],
    icons: {}, website: '', adapter: { packageName: 'test', versionRange: '*' }, docs: [],
    networks: ['devnet'], metadata: { transport: 'popup' } } as unknown as WalletInfo];
  state.client = {
    connect: vi.fn(),
    prewarm: vi.fn(async () => undefined),
    listWallets: vi.fn(async () => state.wallets),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows a blocked approval window as blocked, never as a cancellation, and reopens it in the click', async () => {
  const session = { sessionId: 'vala-session' } as Session;
  state.client.connect
    .mockRejectedValueOnce(new PopupBlockedError('connect', { walletId: 'vala' }))
    .mockResolvedValueOnce(session);
  const onConnect = vi.fn();
  render(<WalletModal isOpen onClose={vi.fn()} onConnect={onConnect} />);
  expect(state.client.prewarm).toHaveBeenCalledTimes(1);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Vala Wallet/ })); });
  expect(screen.getByText('Vala Wallet window was blocked by the browser')).toBeTruthy();
  expect(screen.queryByText('Connection was cancelled.')).toBeNull();
  // The failed attempt consumed the warm plan; the modal re-warms for the next click.
  expect(state.client.prewarm).toHaveBeenCalledTimes(2);

  const open = screen.getByRole('button', { name: 'Open Vala Wallet' });
  act(() => {
    fireEvent.click(open);
    // Same synchronous turn as the click: the popup can open inside the gesture.
    expect(state.client.connect).toHaveBeenCalledTimes(2);
  });
  expect(state.client.connect.mock.calls[1][0]).toMatchObject({ walletId: 'vala' });
  await act(async () => { await Promise.resolve(); });
  expect(onConnect).toHaveBeenCalledWith('vala-session');
});

it('still reports a real dismissal as cancelled', async () => {
  state.client.connect.mockRejectedValueOnce(Object.assign(new Error('Closed'), { code: 'USER_REJECTED' }));
  render(<WalletModal isOpen onClose={vi.fn()} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Vala Wallet/ })); });
  expect(screen.getByText('Connection was cancelled.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open Vala Wallet' })).toBeNull();
});

it('warms through listWallets when the SDK has no prewarm, and re-warms after Back', async () => {
  delete state.client.prewarm;
  state.client.connect.mockImplementation(() => new Promise(() => {}));
  render(<WalletModal isOpen onClose={vi.fn()} />);
  expect(state.client.listWallets).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: /Vala Wallet/ }));
  expect(state.client.connect).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(300); }); // past the 150 ms anti-flicker delay
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(state.client.listWallets).toHaveBeenCalledTimes(2);
});
