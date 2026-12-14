// @vitest-environment jsdom
/**
 * The connect UI redesign: party-id display, last-used ordering, the network
 * chip, Copy link, the shared focus/hover stylesheet, theme foreground on
 * accent surfaces, the anti-flicker connecting delay, the stall hint and the
 * guarded disconnect.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { formatPartyId, toPartyId, toWalletId, type Session } from '@partylayer/core';
import type { WalletInfo } from '@partylayer/sdk';
import { WalletModal } from './modal';
import { ConnectButton, preloadWalletModal, truncatePartyId } from './connect-button';
import { ThemeProvider, midnightLightTheme, lightTheme, darkTheme, themes } from './theme';
import { LAST_WALLET_KEY, pickLastWallet, readLastWallet, writeLastWallet } from './last-wallet';
import { copyableDeepLink, deepLinkTarget } from './deep-link';
import { contrast } from './color';
import { networkVars, themeVars } from './ui-styles';

const FP = `1220abcd${'0'.repeat(56)}wxyz`;
const wallet = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  walletId: id, name, capabilities: ['connect'], icons: {}, website: '', docs: [],
  adapter: { packageName: 'test', versionRange: '*' }, networks: ['devnet'], metadata: { transport: 'popup' }, ...extra,
}) as unknown as WalletInfo;

const state = vi.hoisted(() => ({
  session: null as Session | null,
  wallets: [] as WalletInfo[],
  connect: vi.fn(),
  disconnect: vi.fn(),
  error: null as Error | null,
  network: 'devnet' as string | undefined,
  records: [] as Array<{ status: string; id: string }>,
  reset: vi.fn(),
}));
vi.mock('./hooks', () => ({
  useClientSession: () => state.session,
  useWallets: () => ({ wallets: state.wallets, isLoading: false }),
  useConnect: () => ({ connect: state.connect, error: state.error, reset: state.reset, isConnecting: false }),
  useDisconnect: () => ({ disconnect: state.disconnect }),
}));
vi.mock('./context', () => ({ usePartyLayerContext: () => ({ client: null, network: state.network, isRestoring: false }) }));
vi.mock('./transaction-history', () => ({
  useRecentTransactions: () => state.records,
  RecentTransactions: () => null,
}));
vi.mock('./kit', () => ({ useWalletIcons: () => ({}), useWalletOrder: () => undefined,
  useAttribution: () => undefined, resolveWalletIcon: () => null }));
vi.mock('@partylayer/sdk', () => ({ isCip0103Native: (w: { cip0103?: { native?: boolean } }) => !!w?.cip0103?.native }));
const qr = vi.hoisted(() => vi.fn(async () => '<svg></svg>'));
vi.mock('qrcode', () => ({ toString: qr }));

beforeAll(async () => { await preloadWalletModal(); });
beforeEach(() => {
  vi.useFakeTimers();
  state.session = null;
  state.wallets = [wallet('alpha', 'Alpha Wallet'), wallet('beta', 'Beta Wallet'), wallet('gamma', 'Gamma Wallet')];
  state.connect.mockReset();
  state.disconnect.mockReset();
  state.error = null;
  state.network = 'devnet';
  state.records = [];
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const rowNames = () => Array.from(document.querySelectorAll('.pl-row')).map((row) => row.querySelector('.pl-row-name > span')?.textContent);

describe('formatPartyId in the connect button', () => {
  it('shows the hint and the fingerprint, skipping 1220, isolated left-to-right', () => {
    state.session = { partyId: toPartyId(`alice::${FP}`), walletId: toWalletId('alpha'), network: 'mainnet' } as Session;
    render(<ConnectButton />);
    const button = screen.getByRole('button', { name: /^Account alice, ID ending w x y z, alice::abcd…wxyz$/ });
    const bdi = button.querySelector('bdi[dir="ltr"]');
    expect(bdi?.textContent).toBe('alice::abcd…wxyz');
    expect(button.textContent).not.toContain('1220');
  });

  // axe label-content-name-mismatch (WCAG 2.5.3): the shown text must be part of the name.
  it.each([
    ['address', {}],
    ['wallet', { connectedLabel: 'wallet' as const }],
    ['custom', { connectedLabel: 'custom' as const, formatAddress: () => 'my-alice' }],
    ['balance', { balance: '12.5 CC' }],
  ])('the account button name contains its visible text (%s)', (_kind, props) => {
    state.session = { partyId: toPartyId(`alice::${FP}`), walletId: toWalletId('alpha'), network: 'mainnet' } as Session;
    render(<ConnectButton {...props} />);
    const button = screen.getByRole('button', { name: /^Account alice/ });
    // As axe compares them: the shown text's words, in order, inside the name's words.
    const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const shown = words(button.textContent ?? '');
    const name = words(button.getAttribute('aria-label') ?? '');
    expect(shown.length).toBeGreaterThan(0);
    const at = name.findIndex((_, i) => shown.every((word, j) => name[i + j] === word));
    expect(at, `${shown.join(' ')} in ${name.join(' ')}`).toBeGreaterThanOrEqual(0);
  });

  it('copies the full party id, not the short form, and announces it', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    state.session = { partyId: toPartyId(`alice::${FP}`), walletId: toWalletId('alpha') } as Session;
    render(<ConnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /^Account alice/ }));
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Copy party ID' })); });
    expect(writeText).toHaveBeenCalledWith(`alice::${FP}`);
    expect(screen.getByRole('menuitem', { name: 'Copied' })).toBeTruthy();
    expect(document.querySelector('.pl-menu-wrap [role="status"]')?.textContent).toContain('Party ID copied');
  });

  it('keeps truncatePartyId unchanged for compatibility', () => {
    expect(truncatePartyId('party-abc123def')).toBe('party-abc123def');
    expect(truncatePartyId('party-abc123def456ghi')).toBe('party-...456ghi');
    expect(formatPartyId('party-abc123def456ghi').short).toBe(truncatePartyId('party-abc123def456ghi'));
  });

  it('labels connectedLabel="wallet" with the registry name, not the raw wallet id', () => {
    state.session = { partyId: toPartyId('alice::party'), walletId: toWalletId('cip0103:alpha') } as Session;
    render(<ConnectButton connectedLabel="wallet" />);
    const button = screen.getByRole('button', { name: /^Account alice/ });
    expect(button.textContent).toContain('Alpha Wallet');
    expect(button.textContent).not.toContain('cip0103:alpha');
  });

  it('renders the wrong-network label in the UI font, not the mono party span', () => {
    state.session = { partyId: toPartyId('alice::party'), walletId: toWalletId('alpha'), network: 'mainnet',
      networkMismatch: { expected: 'canton:da-devnet', actual: 'canton:da-mainnet' } } as unknown as Session;
    render(<ConnectButton />);
    const button = screen.getByRole('button', { name: /^Wrong network: Account alice/ });
    expect(button.textContent).toContain('Wrong network');
    expect(button.querySelector('.pl-mono')).toBeNull();
  });
});

describe('network chip on the connected button', () => {
  const connect = (network: string) => {
    state.session = { partyId: toPartyId('alice::party'), walletId: toWalletId('alpha'), network } as Session;
  };
  const chip = () => document.querySelector('.pl-menu-wrap > .pl-chip');

  it.each([['devnet', 'Devnet'], ['testnet', 'Testnet'], ['canton:da-testnet', 'Testnet']])('shows %s by default', (network, label) => {
    connect(network);
    render(<ConnectButton />);
    expect(chip()?.textContent).toBe(label);
    // Not a separate stop: hidden from the tree and folded into the account label.
    expect(chip()?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: new RegExp(`^Account alice, ID ending a r t y, ${label}, alice::party$`) })).toBeTruthy();
    expect(document.querySelectorAll('.pl-menu-wrap > button')).toHaveLength(1);
  });

  it('hides Mainnet under auto, shows it under always, and never shows a chip under never', () => {
    connect('mainnet');
    const view = render(<ConnectButton />);
    expect(chip()).toBeNull();
    view.rerender(<ConnectButton showNetwork="always" />);
    expect(chip()?.textContent).toBe('Mainnet');
    connect('testnet');
    view.rerender(<ConnectButton showNetwork="never" />);
    expect(chip()).toBeNull();
  });

  it('chip colour pairs reach 4.5:1 in every built-in theme', () => {
    const all = [lightTheme(), darkTheme(), ...Object.values(themes).flatMap((family) => [family.light(), family.dark()])];
    expect(all.length).toBeGreaterThanOrEqual(12);
    for (const theme of all) {
      const vars = networkVars(theme);
      for (const net of ['devnet', 'testnet', 'mainnet']) {
        expect(contrast(vars[`--pl-network-${net}-fg`], vars[`--pl-network-${net}-bg`])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('last-used wallet', () => {
  it('lists the last wallet first with a Last used chip, once, on the same network', () => {
    writeLastWallet('gamma', 'canton:da-devnet');
    render(<WalletModal isOpen onClose={() => {}} />);
    expect(rowNames()).toEqual(['Gamma Wallet', 'Alpha Wallet', 'Beta Wallet']);
    expect(document.querySelectorAll('.pl-row')[0].textContent).toContain('Last used');
    expect(document.querySelectorAll('.pl-badge-last')).toHaveLength(1);
  });

  it('ignores a wallet used on another network, one no longer listed, and opt-out', () => {
    writeLastWallet('gamma', 'testnet');
    const view = render(<WalletModal isOpen onClose={() => {}} />);
    expect(rowNames()[0]).toBe('Alpha Wallet');
    view.unmount();
    writeLastWallet('removed', 'devnet');
    const second = render(<WalletModal isOpen onClose={() => {}} />);
    expect(rowNames()[0]).toBe('Alpha Wallet');
    second.unmount();
    writeLastWallet('gamma', 'devnet');
    render(<WalletModal isOpen onClose={() => {}} rememberLastWallet={false} />);
    expect(rowNames()[0]).toBe('Alpha Wallet');
    expect(document.querySelector('.pl-badge-last')).toBeNull();
  });

  it('survives storage that throws, and records a successful connect', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readLastWallet()).toBeNull();
    render(<WalletModal isOpen onClose={() => {}} />);
    expect(rowNames()[0]).toBe('Alpha Wallet');
    getItem.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(() => writeLastWallet('alpha')).not.toThrow();
    vi.restoreAllMocks();
    state.connect.mockResolvedValue({ sessionId: 's', network: 'canton:da-devnet' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Beta Wallet/ })); });
    expect(JSON.parse(localStorage.getItem(LAST_WALLET_KEY)!)).toEqual({ walletId: 'beta', network: 'devnet' });
  });

  it('picks by normalized id and only when networks agree', () => {
    const list = [wallet('cip0103:alpha', 'A')];
    expect(pickLastWallet(list, { walletId: 'ALPHA', network: 'devnet' }, 'canton:da-devnet')?.name).toBe('A');
    expect(pickLastWallet(list, { walletId: 'alpha', network: 'mainnet' }, 'devnet')).toBeNull();
    expect(pickLastWallet(list, { walletId: 'alpha' }, undefined)?.name).toBe('A');
  });
});

describe('QR Copy link', () => {
  const remote = () => wallet('walletconnect', 'WalletConnect', { capabilities: ['connect', 'remoteSigner', 'deeplink'], metadata: { transport: 'relay' } });

  it('accepts only bounded wc: URIs and the allowlisted Console page; custom schemes open in the same tab', () => {
    expect(copyableDeepLink('wc:abc@2?relay-protocol=irn')).toBe(true);
    expect(copyableDeepLink(`wc:${'a'.repeat(8200)}`)).toBe(false);
    expect(copyableDeepLink('https://consolewallet.io/wallet-connect?x=1')).toBe(true);
    expect(copyableDeepLink('https://evil.example/wallet-connect')).toBe(false);
    expect(copyableDeepLink('javascript:alert(1)')).toBe(false);
    expect(deepLinkTarget('wc:abc')).toBe('_self');
    expect(deepLinkTarget('https://consolewallet.io/wallet-connect')).toBe('_blank');
  });

  it('copies the pairing link, says "Link copied" for 1.5 s and announces it', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    state.wallets = [remote()];
    state.connect.mockImplementation((options: { onDisplayUri?: (uri: string) => void }) => {
      options.onDisplayUri?.('wc:pair@2?relay-protocol=irn&symKey=1');
      return new Promise(() => {});
    });
    render(<WalletModal isOpen onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /WalletConnect/ })); });
    await act(async () => { vi.advanceTimersByTime(300); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Link' })); });
    expect(writeText).toHaveBeenCalledWith('wc:pair@2?relay-protocol=irn&symKey=1');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Copied');
    act(() => { vi.advanceTimersByTime(1600); });
    expect(screen.getByRole('button', { name: 'Copy Link' })).toBeTruthy();
  });

  it('says "Couldn\'t copy" without throwing when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
    state.wallets = [remote()];
    state.connect.mockImplementation((options: { onDisplayUri?: (uri: string) => void }) => {
      options.onDisplayUri?.('wc:pair@2');
      return new Promise(() => {});
    });
    render(<WalletModal isOpen onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /WalletConnect/ })); });
    await act(async () => { vi.advanceTimersByTime(300); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Link' })); });
    expect(screen.getByRole('button', { name: "Couldn't copy" })).toBeTruthy();
  });

  it('never offers Copy link for a display URI that is not a wc: pairing URI', async () => {
    state.wallets = [remote()];
    state.connect.mockImplementation((options: { onDisplayUri?: (uri: string) => void }) => {
      options.onDisplayUri?.('https://attacker.example/phish');
      return new Promise(() => {});
    });
    render(<WalletModal isOpen onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /WalletConnect/ })); });
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(screen.queryByRole('button', { name: 'Copy Link' })).toBeNull();
  });
});

describe('focus and hover styles', () => {
  const source = (file: string) => readFileSync(join(__dirname, file), 'utf8');

  it('uses no JavaScript hover handlers and no outline:none on the search', () => {
    for (const file of ['./modal.tsx', './connect-button.tsx']) {
      expect(source(file)).not.toMatch(/onMouseEnter|onMouseLeave/);
      expect(source(file)).not.toMatch(/outline:\s*'none'/);
    }
  });

  it('injects one stylesheet with a focus-visible ring from --pl-focus-ring, once per document', () => {
    render(<><ConnectButton /><ConnectButton /><WalletModal isOpen onClose={() => {}} /></>);
    const base = document.querySelectorAll('style#partylayer-ui-base');
    expect(base).toHaveLength(1);
    expect(base[0].textContent).toMatch(/:focus-visible[^{]*\{outline:2px solid var\(--pl-focus-ring\)/);
    expect(document.querySelectorAll('style#partylayer-ui-modal')).toHaveLength(1);
    // Every keyboard stop in the picker carries a class the ring applies to (inside .pl-root).
    const stops = Array.from(document.querySelectorAll<HTMLElement>('.pl-panel button, .pl-panel a[href], .pl-panel input'));
    expect(stops.length).toBeGreaterThan(3);
    for (const stop of stops) expect(stop.closest('.pl-root')).not.toBeNull();
  });

  it('derives the focus ring from the accent only when it reaches 3:1 on the background', () => {
    expect(themeVars(lightTheme())['--pl-focus-ring']).toBe(lightTheme().colors.text); // yellow on white is too faint
    expect(themeVars(darkTheme())['--pl-focus-ring']).toBe(darkTheme().colors.primary);
    expect(themeVars(midnightLightTheme())['--pl-focus-ring']).toBe(midnightLightTheme().colors.primary);
  });
});

describe('theme foreground on accent surfaces', () => {
  it('never hard-codes the dark label colour in the modal', () => {
    const modal = readFileSync(join(__dirname, 'modal.tsx'), 'utf8');
    expect(modal).not.toMatch(/#0B0F1A/i);
  });

  it.each([
    ['timeout', () => { state.wallets = [wallet('dual', 'Dual Wallet', { capabilities: ['connect', 'injected', 'deeplink'], metadata: { transport: 'extensionMobile' } })]; state.connect.mockImplementation(() => new Promise(() => {})); }],
    ['error', () => { state.connect.mockResolvedValue(null); }],
  ])('uses the theme primaryForeground on the %s view primary button', async (_name, arrange) => {
    arrange();
    const view = render(<ThemeProvider theme={midnightLightTheme}><WalletModal isOpen onClose={() => {}} /></ThemeProvider>);
    await act(async () => { fireEvent.click(document.querySelector('.pl-row')!); });
    if (_name === 'error') {
      state.error = Object.assign(new Error('boom'), { code: 'TRANSPORT_ERROR' });
      view.rerender(<ThemeProvider theme={midnightLightTheme}><WalletModal isOpen onClose={() => {}} /></ThemeProvider>);
    }
    act(() => { vi.advanceTimersByTime(_name === 'timeout' ? 15_500 : 400); });
    const primary = document.querySelector('.pl-btn-primary') as HTMLElement;
    expect(primary).not.toBeNull();
    const overlay = document.querySelector('.pl-overlay') as HTMLElement;
    expect(overlay.style.getPropertyValue('--pl-primary-fg')).toBe('#FFFFFF');
    expect(primary.getAttribute('style') ?? '').not.toMatch(/color/);
  });
});

describe('connecting view timing', () => {
  it('never shows the connecting view for an attempt that settles within 150 ms', async () => {
    state.connect.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ sessionId: 's' }), 100)));
    render(<WalletModal isOpen onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Alpha Wallet/ }));
    for (let t = 0; t < 10; t++) {
      await act(async () => { vi.advanceTimersByTime(20); });
      expect(screen.queryByText('Opening Alpha Wallet…')).toBeNull();
    }
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.queryByText('Opening Alpha Wallet…')).toBeNull();
  });

  it('shows the connecting view after 150 ms, focuses its heading, and adds the stall hint at 8 s, announced once', async () => {
    state.connect.mockImplementation(() => new Promise(() => {}));
    render(<WalletModal isOpen onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    // The dialog keeps the name "Connect Wallet"; its visible title reads "Connect a Wallet".
    expect(dialog.getAttribute('aria-label')).toBe('Connect Wallet');
    fireEvent.click(screen.getByRole('button', { name: /Alpha Wallet/ }));
    await act(async () => { vi.advanceTimersByTime(400); });
    const heading = screen.getByRole('heading', { name: 'Opening Alpha Wallet…' });
    expect(document.activeElement).toBe(heading);
    // The dialog keeps its name across views; on the list it is the visible title.
    expect(screen.getByRole('dialog', { name: 'Connect Wallet' })).toBe(dialog);
    expect(screen.getByText('Approve in the Alpha Wallet window, then come back here.')).toBeTruthy();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(8_000); });
    expect(screen.getByRole('status').textContent).toBe('The Alpha Wallet window may be behind this one.');
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.getByRole('status').textContent).toBe('The Alpha Wallet window may be behind this one.');
  });

  it('closes the sheet after its 200 ms exit', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') }));
    const onClose = vi.fn();
    render(<WalletModal isOpen onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    act(() => { vi.advanceTimersByTime(160); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(50); });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not autofocus the search on a coarse pointer', () => {
    state.wallets = Array.from({ length: 7 }, (_, i) => wallet(`w${i}`, `Wallet ${i}`));
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    render(<WalletModal isOpen onClose={() => {}} />);
    expect(document.activeElement?.tagName).toBe('BUTTON');
    expect((document.activeElement as HTMLElement).className).toContain('pl-row');
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)' }));
    render(<WalletModal isOpen onClose={() => {}} />);
    expect(document.activeElement?.tagName).toBe('INPUT');
  });
});

describe('activity on the account and the guarded disconnect', () => {
  const connected = () => {
    state.session = { partyId: toPartyId('alice::party'), walletId: toWalletId('alpha') } as Session;
  };

  it('marks the avatar for an unknown outcome and says so in the label', () => {
    connected();
    state.records = [{ id: '1', status: 'unknown' }];
    render(<ConnectButton />);
    const button = screen.getByRole('button', { name: /Transaction needs attention$/ });
    expect(button.querySelector('[data-activity="unknown"]')).not.toBeNull();
  });

  it('asks before disconnecting with an open transaction, defaulting to Stay connected', () => {
    connected();
    state.records = [{ id: '1', status: 'submitted' }];
    render(<ConnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /^Account alice/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect' }));
    expect(state.disconnect).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog', { name: 'Disconnect with a transaction in progress?' })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Stay Connected');
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Anyway' }));
    expect(state.disconnect).toHaveBeenCalledOnce();
  });

  it('disconnects in one step when nothing is open', () => {
    connected();
    state.records = [{ id: '1', status: 'confirmed' }];
    render(<ConnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /^Account alice/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect' }));
    expect(state.disconnect).toHaveBeenCalledOnce();
  });

  it('shows the unknown-outcome callout in the menu', () => {
    connected();
    state.records = [{ id: '1', status: 'unknown' }];
    render(<ConnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /^Account alice/ }));
    expect(screen.getByText("A transaction's outcome is unknown")).toBeTruthy();
  });
});
