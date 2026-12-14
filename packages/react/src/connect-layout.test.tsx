// @vitest-environment jsdom
/**
 * The compact and wide layouts, the identicon account panel (explorer link,
 * flip at the viewport edge), and the development-only WalletConnect setup row.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { toPartyId, toWalletId, type Session } from '@partylayer/core';
import type { WalletInfo } from '@partylayer/sdk';
import { WalletModal } from './modal';
import { dotQrSvg } from './qr-dots';
import { ConnectButton, preloadWalletModal } from './connect-button';
import { checkWalletConnectSetup, layoutClass, WALLETCONNECT_SETUP_URL, type WalletConnectSetupStatus } from './connect-layout';

const wallet = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  walletId: id, name, capabilities: ['connect'], icons: {}, website: '', docs: [],
  adapter: { packageName: 'test', versionRange: '*' }, networks: ['devnet'], metadata: { transport: 'popup' }, ...extra,
}) as unknown as WalletInfo;

const state = vi.hoisted(() => ({
  session: null as Session | null,
  wallets: [] as WalletInfo[],
  connect: vi.fn(),
  attribution: undefined as Record<string, unknown> | undefined,
  reset: vi.fn(),
}));
vi.mock('./hooks', () => ({
  useClientSession: () => state.session,
  useWallets: () => ({ wallets: state.wallets, isLoading: false }),
  useConnect: () => ({ connect: state.connect, error: null, reset: state.reset, isConnecting: false }),
  useDisconnect: () => ({ disconnect: vi.fn() }),
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => ({ client: null, network: 'devnet', isRestoring: false }) }));
vi.mock('./transaction-history', () => ({ useRecentTransactions: () => [], RecentTransactions: () => null }));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => state.attribution, resolveWalletIcon: () => null }));
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: (w: { cip0103?: { native?: boolean } }) => !!w?.cip0103?.native }));
vi.mock('qrcode', () => ({ toString: vi.fn(async () => '<svg></svg>') }));

const needs = (issue: 'not-configured' | 'empty-project-id' | 'placeholder-project-id'): WalletConnectSetupStatus =>
  ({ status: 'needs-setup', issue, message: `WalletConnect is off (${issue}).`, setupUrl: WALLETCONNECT_SETUP_URL });
const setupRow = () => document.querySelector<HTMLAnchorElement>('a.pl-row-setup');

beforeAll(async () => { await preloadWalletModal(); });
beforeEach(() => {
  state.session = null;
  state.attribution = undefined;
  state.connect.mockReset();
  state.wallets = [wallet('alpha', 'Alpha Wallet'), wallet('beta', 'Beta Wallet', { metadata: { transport: 'popup', announced: 'true' } })];
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('layout', () => {
  it('defaults to compact, takes the prop, then PartyLayerKit, and keeps any other value on the base look', () => {
    expect(layoutClass('wide')).toBe('pl-l-wide');
    expect(layoutClass('previous')).toBe('pl-l-base');
    const { rerender } = render(<WalletModal isOpen onClose={() => {}} />);
    expect(screen.getByRole('dialog').className).toContain('pl-l-compact');
    state.attribution = { layout: 'wide' };
    rerender(<WalletModal isOpen onClose={() => {}} />);
    expect(screen.getByRole('dialog').className).toContain('pl-l-wide');
    rerender(<WalletModal isOpen onClose={() => {}} layout="compact" />);
    expect(screen.getByRole('dialog').className).toContain('pl-l-compact');
  });

  it('wide: the list stays beside the explainer, groups detected wallets and marks the wallet being connected', () => {
    state.connect.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    render(<WalletModal isOpen onClose={() => {}} layout="wide" />);
    expect(screen.getByText('What is a Canton wallet?')).toBeTruthy();
    const sections = Array.from(document.querySelectorAll('.pl-sec > span:first-child')).map((el) => el.textContent);
    expect(sections).toEqual(['Detected', 'Wallets']);
    fireEvent.click(screen.getByText('Alpha Wallet'));
    act(() => { vi.advanceTimersByTime(400); });
    expect(document.querySelector('.pl-pane-l .pl-row[aria-current="true"]')?.textContent).toContain('Alpha Wallet');
    expect(document.querySelector('.pl-pane-r .pl-stage[data-tone="active"]')).not.toBeNull();
  });

  it('the dotted QR keeps its centre clear and draws three rounded finder eyes', () => {
    const size = 25;
    const svg = dotQrSvg({ size, data: new Array(size * size).fill(1) }, '#000');
    expect(svg).toContain('data-pl-qr="1"');
    expect(svg.match(/<rect /g)).toHaveLength(6);
    const lo = Math.floor(size * 0.38);
    expect(svg).not.toContain(`M${12 + 2 + 0.08} ${12 + 2 + 0.5}a`); // the centre module
    expect(svg).toContain(`M${lo - 1 + 2 + 0.08} ${12 + 2 + 0.5}a`); // just outside the clear zone
  });
});

describe('account panel', () => {
  const session = { partyId: toPartyId(`alice::1220${'ab'.repeat(32)}`), walletId: toWalletId('alpha'), network: 'devnet' } as Session;

  it('shows the identicon panel with an https explorer link, and never a non-https one', () => {
    state.session = session;
    const { unmount } = render(<ConnectButton explorerUrl={(party) => `https://explorer.example/p/${party}`} />);
    fireEvent.click(screen.getByRole('button', { name: /Account alice/ }));
    expect(document.querySelector('.pl-acct .pl-acct-hero svg')).not.toBeNull();
    const link = screen.getByRole('menuitem', { name: 'View on explorer' }) as HTMLAnchorElement;
    expect(link.href).toBe(`https://explorer.example/p/${session.partyId}`);
    expect(link.target).toBe('_blank');
    unmount();
    render(<ConnectButton explorerUrl={() => 'javascript:alert(1)'} />);
    fireEvent.click(screen.getByRole('button', { name: /Account alice/ }));
    expect(screen.queryByRole('menuitem', { name: 'View on explorer' })).toBeNull();
  });

  it('opens toward the other side when it would cross the viewport edge', () => {
    state.session = session;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { left: this.classList.contains('pl-menu') && !this.hasAttribute('data-flip') ? -120 : 10, right: 330, top: 0, bottom: 0, width: 340, height: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });
    render(<ConnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /Account alice/ }));
    expect(document.querySelector('.pl-menu')?.hasAttribute('data-flip')).toBe(true);
    rect.mockRestore();
  });
});

describe('WalletConnect setup row (development builds only)', () => {
  it.each([
    ['not-configured', 'Add your project id to enable QR connections.'],
    ['empty-project-id', 'Project id is empty. Is the env variable set?'],
    ['placeholder-project-id', 'Project id is still a placeholder.'],
  ] as const)('%s: a last-row link to the dashboard with its subtitle', (issue, subtitle) => {
    vi.stubEnv('NODE_ENV', 'development');
    render(<WalletModal isOpen onClose={() => {}} walletConnectSetup={needs(issue)} />);
    const row = setupRow()!;
    expect(row.href).toBe(`${WALLETCONNECT_SETUP_URL}/`);
    expect(row.target).toBe('_blank');
    expect(row.rel).toBe('noopener noreferrer');
    expect(row.getAttribute('aria-label')).toBe('WalletConnect setup needed (development only). Opens the Reown dashboard in a new tab.');
    expect(row.title).toBe(`WalletConnect is off (${issue}).`);
    expect(row.textContent).toContain(subtitle);
    const rows = Array.from(document.querySelectorAll('.pl-row'));
    expect(rows[rows.length - 1]).toBe(row);
    expect(screen.getByRole('link', { name: /How to enable/ }).getAttribute('href')).toContain('#enable-walletconnect');
  });

  it.each(['production', 'test'])('NODE_ENV=%s: no row', (env) => {
    vi.stubEnv('NODE_ENV', env);
    render(<WalletModal isOpen onClose={() => {}} walletConnectSetup={needs('not-configured')} />);
    expect(setupRow()).toBeNull();
  });

  it('a ready project id shows no row; PartyLayerKit passes the check through its context', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const ready = checkWalletConnectSetup({ projectId: '0123456789abcdef0123456789abcdef' });
    expect(ready.status).toBe('ready');
    const { rerender } = render(<WalletModal isOpen onClose={() => {}} walletConnectSetup={ready} />);
    expect(setupRow()).toBeNull();
    state.attribution = { walletConnectSetup: needs('not-configured') };
    rerender(<WalletModal isOpen onClose={() => {}} />);
    expect(setupRow()).not.toBeNull();
  });

  it('is not a wallet: clicking it never connects, and it is not counted or searchable', () => {
    vi.stubEnv('NODE_ENV', 'development');
    state.wallets = Array.from({ length: 6 }, (_, i) => wallet(`w${i}`, `Wallet ${i}`));
    render(<WalletModal isOpen onClose={() => {}} walletConnectSetup={needs('not-configured')} />);
    fireEvent.click(setupRow()!);
    expect(state.connect).not.toHaveBeenCalled();
    expect(document.querySelector('.pl-sec span + span')?.textContent).toBe('6');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'wallet' } });
    expect(setupRow()).toBeNull();
  });

  it('shows below the empty state, which still says no wallets were found', () => {
    vi.stubEnv('NODE_ENV', 'development');
    state.wallets = [];
    render(<WalletModal isOpen onClose={() => {}} walletConnectSetup={needs('not-configured')} />);
    expect(screen.getByText('No wallets found')).toBeTruthy();
    expect(setupRow()).not.toBeNull();
  });

  it('checks a project id the way core does', () => {
    expect(checkWalletConnectSetup(undefined)).toMatchObject({ status: 'needs-setup', issue: 'not-configured' });
    expect(checkWalletConnectSetup({ projectId: '  ' })).toMatchObject({ issue: 'empty-project-id' });
    expect(checkWalletConnectSetup({ projectId: 'YOUR_PROJECT_ID' })).toMatchObject({ issue: 'placeholder-project-id' });
    expect(checkWalletConnectSetup({ projectId: ' p ' })).toEqual({ status: 'ready', projectId: 'p' });
  });
});
