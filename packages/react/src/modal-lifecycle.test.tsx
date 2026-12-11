// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Session, WalletInfo } from '@partylayer/sdk';
import { WalletModal } from './modal';

const state = vi.hoisted(() => ({ connect: vi.fn(), reset: vi.fn(), qr: vi.fn() }));
const wallet = { walletId: 'test-wallet', name: 'Test Wallet', capabilities: ['connect'],
  icons: {}, website: '', adapter: { packageName: 'test', versionRange: '*' }, docs: [],
  networks: ['devnet'], metadata: { transport: 'popup' } } as unknown as WalletInfo;
vi.mock('./hooks', () => ({
  useWallets: () => ({ wallets: [wallet], isLoading: false }),
  useConnect: () => ({ connect: state.connect, error: null, reset: state.reset }),
  useRegistryStatus: () => ({ status: null, refresh: vi.fn() }),
}));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => undefined }));
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: () => false }));
vi.mock('qrcode', () => ({ toString: state.qr }));
beforeEach(() => { vi.useFakeTimers(); state.connect.mockReset(); state.reset.mockReset(); state.qr.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('does not close a reopened picker from a previous success timer', async () => {
  const onClose = vi.fn();
  const onConnect = vi.fn();
  state.connect.mockResolvedValue({ sessionId: 'previous' } as Session);
  const view = render(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ })); });
  // The connection did succeed, so the host learns about it at once.
  expect(onConnect).toHaveBeenCalledOnce();
  expect(onConnect).toHaveBeenCalledWith('previous');
  view.rerender(<WalletModal isOpen={false} onClose={onClose} onConnect={onConnect} />);
  view.rerender(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onClose).not.toHaveBeenCalled();
  expect(onConnect).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: /Test Wallet/ })).toBeTruthy();
});

it('notifies onConnect even when the host closes the modal during the success animation', async () => {
  const onConnect = vi.fn();
  const onClose = vi.fn();
  state.connect.mockResolvedValue({ sessionId: 'current' } as Session);
  const view = render(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ })); });
  // Like ConnectButton and partner apps: the host closes on the SDK session
  // event, inside the 800 ms success animation.
  view.rerender(<WalletModal isOpen={false} onClose={onClose} onConnect={onConnect} />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onConnect).toHaveBeenCalledOnce();
  expect(onConnect).toHaveBeenCalledWith('current');
  expect(onClose).not.toHaveBeenCalled();
});

it('calls onConnect before the success animation and onClose only after it', async () => {
  const onClose = vi.fn();
  const onConnect = vi.fn();
  state.connect.mockResolvedValue({ sessionId: 'current' } as Session);
  render(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ })); });
  expect(onConnect).toHaveBeenCalledWith('current');
  expect(onClose).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onClose).toHaveBeenCalledOnce();
});

it('ignores a pending connection after external close and reopen', async () => {
  let finish!: (session: Session) => void;
  state.connect.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const onClose = vi.fn();
  const onConnect = vi.fn();
  const view = render(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ }));
  view.rerender(<WalletModal isOpen={false} onClose={onClose} onConnect={onConnect} />);
  view.rerender(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  await act(async () => { finish({ sessionId: 'late' } as Session); });
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onClose).not.toHaveBeenCalled();
  expect(onConnect).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /Test Wallet/ })).toBeTruthy();
});

it('cancels its animated close callback on unmount', () => {
  const onClose = vi.fn();
  const view = render(<WalletModal isOpen onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  view.unmount();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onClose).not.toHaveBeenCalled();
});

it('finishes closing if its owner closes it during the exit animation', () => {
  const onClose = vi.fn();
  const view = render(<WalletModal isOpen onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  view.rerender(<WalletModal isOpen={false} onClose={onClose} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onClose).not.toHaveBeenCalled();
});

it('resets the picker and ignores a completion when the hook client changes', async () => {
  let finish!: (session: Session) => void;
  state.connect.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const onClose = vi.fn();
  const onConnect = vi.fn();
  const view = render(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ }));
  // useConnect's reset callback changes with the SDK client.
  state.reset = vi.fn();
  view.rerender(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  await act(async () => { finish({ sessionId: 'previous-client' } as Session); });
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onConnect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /Test Wallet/ })).toBeTruthy();
});

it('still notifies and closes once for the current successful attempt', async () => {
  state.connect.mockResolvedValue({ sessionId: 'current' } as Session);
  const onClose = vi.fn();
  const onConnect = vi.fn();
  render(<WalletModal isOpen onClose={onClose} onConnect={onConnect} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ })); });
  act(() => { vi.advanceTimersByTime(1000); });
  expect(onConnect).toHaveBeenCalledOnce();
  expect(onConnect).toHaveBeenCalledWith('current');
  expect(onClose).toHaveBeenCalledOnce();
});

it('does not show a previous attempt QR when its renderer finishes late', async () => {
  let finishQr!: (svg: string) => void;
  state.qr.mockImplementationOnce(() => new Promise(resolve => { finishQr = resolve; }))
    .mockImplementationOnce(() => new Promise(() => {}));
  state.connect.mockImplementation(() => new Promise(() => {}));
  const onClose = vi.fn();
  const view = render(<WalletModal isOpen onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ }));
  await act(async () => { state.connect.mock.calls[0][0].onDisplayUri('wc:previous'); });
  expect(state.qr).toHaveBeenCalledTimes(1);
  view.rerender(<WalletModal isOpen={false} onClose={onClose} />);
  view.rerender(<WalletModal isOpen onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: /Test Wallet/ }));
  await act(async () => { state.connect.mock.calls[1][0].onDisplayUri('wc:current'); });
  await act(async () => { finishQr('<svg data-testid="previous-qr"></svg>'); });
  act(() => { vi.advanceTimersByTime(200); });
  expect(screen.queryByTestId('previous-qr')).toBeNull();
  expect(state.qr).toHaveBeenCalledTimes(2);
});
