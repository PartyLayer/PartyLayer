// @vitest-environment jsdom
/**
 * Wallet-picker classification lock-down + truth table.
 *
 * Drives the real picker with browser extension, popup and pairing entries.
 * The connection error and wallet transport determine which action appears.
 *
 * The WalletInfo shapes below match what registry-client's registryEntryToWalletInfo
 * produces for the stable entries (metadata.transport + the injected/deeplink/
 * remoteSigner capability tokens), verified against packages/registry-client/src/
 * schema.ts. React.createElement (no JSX) matches the package's test toolchain.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import {
  WalletNotFoundError,
  WalletNotInstalledError,
  toWalletId,
  type CapabilityKey,
  type WalletInfo,
} from '@partylayer/core';

const connectionError = vi.fn<[walletId: string], Error>();
const store = 'https://chromewebstore.google.com/detail/';
const chromeUserAgent = 'Mozilla/5.0 Chrome/149.0.0.0';
let userAgent = chromeUserAgent;

function w(
  id: string,
  name: string,
  transport: string,
  transportCaps: CapabilityKey[],
  extra: Partial<WalletInfo> = {},
): WalletInfo {
  return {
    walletId: toWalletId(id),
    name,
    capabilities: ['connect', 'disconnect', 'signMessage', ...transportCaps],
    icons: {},
    website: '',
    adapter: { packageName: 'builtin', versionRange: '*' },
    docs: [],
    networks: ['devnet'],
    channel: 'stable',
    metadata: { transport },
    ...extra,
  };
}

const WALLETS = [
  w('console', 'Console Wallet', 'extensionMobile', ['injected', 'deeplink', 'remoteSigner'], {
    cip0103: { native: true }, installHints: { extensionId: 'lpnfhpbpmlobjlgkdmnjieeihjmihhjd' },
  }),
  w('send', 'Send', 'extension', ['injected'], {
    cip0103: { native: true }, installHints: { extensionId: 'ldmohiccoioolenadmogclhoklmanpgi' },
  }),
  w('nightly', 'Nightly', 'extension', ['injected'], {
    installHints: { extensionId: 'fiikommddbeccaoicoejoniammnalkfa' },
  }),
  w('ekiden', 'Ekiden Wallet', 'extension', ['injected'], {
    installHints: { extensionId: 'dafiiombcijhkeajodhdclhmaajnjajb' },
  }),
  w('grofty', 'Grofty Wallet', '', [], {
    website: 'https://grofty.cc', installHints: { extensionId: 'ojlgdkgfbpkjceancgnniegbgadgmhig' },
  }),
  w('cantor8', 'Cantor8', 'mobile', ['deeplink']),
  w('loop', '5N Loop', 'scan', []),
  w('bron', 'Bron', 'enterprise', []),
  w('walletconnect', 'WalletConnect', 'mobile', ['deeplink', 'remoteSigner'], { cip0103: { native: false } }),
  w('walley', 'Walley', 'popup', [], { cip0103: { native: true } }),
  // A future entry with a novel installation shape and NO extension signal must
  // default to the unavailable view, never the install prompt.
  w('futurewallet', 'FutureWallet', 'somethingnew', []),
  w('injected-wallet', 'Injected Wallet', 'extension', ['injected'], { website: 'javascript:void(0)' }),
];

vi.mock('./hooks', () => ({
  useWallets: () => ({ wallets: WALLETS, isLoading: false }),
  useConnect: () => {
    const [error, setError] = useState<Error | null>(null);
    return {
      connect: async ({ walletId }: { walletId: string }) => {
        setError(connectionError(walletId));
        return null;
      },
      error,
      reset: () => setError(null),
    };
  },
  useRegistryStatus: () => ({ status: { verified: true }, refresh: vi.fn() }),
}));
vi.mock('./theme', () => ({
  useTheme: () => ({
    mode: 'light',
    fontFamily: 'sans-serif',
    colors: {
      background: '#fff', surface: '#fff', border: '#ccc', overlay: 'rgba(0,0,0,0.5)',
      text: '#000', textSecondary: '#666', primary: '#fc0', primaryHover: '#e6b800',
      success: '#0a0', error: '#f00', warning: '#fa0',
    },
  }),
}));
vi.mock('./kit', () => ({
  useWalletIcons: () => ({}),
  resolveWalletIcon: () => null,
  useWalletOrder: () => null,
  useAttribution: () => null,
}));
vi.mock('@partylayer/sdk', () => ({
  isCip0103Native: (x: { cip0103?: { native?: boolean } }) => !!x?.cip0103?.native,
}));
vi.mock('qrcode', () => ({ toString: vi.fn(async () => '<svg></svg>') }));

// eslint-disable-next-line import/first
import { WalletModal } from './modal';

beforeEach(() => {
  connectionError.mockImplementation((walletId) => new WalletNotInstalledError(walletId));
  userAgent = chromeUserAgent;
  vi.spyOn(window.navigator, 'userAgent', 'get').mockImplementation(() => userAgent);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openAndClick(name: string) {
  render(createElement(WalletModal, { isOpen: true, onClose: () => {}, onConnect: () => {} }));
  fireEvent.click(screen.getByText(name));
}

const INSTALL_PROMPT = /browser extension isn't installed/i;

describe('picker classification: browser-extension wallets show the install prompt', () => {
  it.each(WALLETS.filter((wallet) => typeof wallet.installHints?.extensionId === 'string'))(
    '$name links to its Chrome Web Store listing after a failed connection',
    async (wallet) => {
      openAndClick(wallet.name);
      expect(await screen.findByText(INSTALL_PROMPT)).toBeTruthy();
      const link = screen.getByRole('link', { name: `Install ${wallet.name}` });
      expect(link.getAttribute('href')).toBe(store + wallet.installHints?.extensionId);
      expect(screen.queryByText(/generating qr code/i)).toBeNull();
    },
  );

  it('offers the vendor website outside desktop Chromium', async () => {
    userAgent = 'Mozilla/5.0 Firefox/149.0';
    openAndClick('Grofty Wallet');
    const link = await screen.findByRole('link', { name: 'Install Grofty Wallet' });
    expect(link.getAttribute('href')).toBe('https://grofty.cc');
  });

  it('does not use a non-web URL as an installer', async () => {
    openAndClick('Injected Wallet');
    expect(await screen.findByText(INSTALL_PROMPT)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Install Injected Wallet' })).toBeNull();
  });
});

describe('picker classification: non-extension wallets NEVER show an install prompt', () => {
  it('Cantor8 (deep link) → mobile-wallet view, no install prompt', async () => {
    openAndClick('Cantor8');
    expect(await screen.findByText(/is a mobile wallet/i)).toBeTruthy();
    expect(screen.queryByText(INSTALL_PROMPT)).toBeNull();
  });

  it('WalletConnect (remote) → pairing view, no install prompt', async () => {
    openAndClick('WalletConnect');
    expect(await screen.findByText(/pair with walletconnect/i)).toBeTruthy();
    expect(screen.queryByText(INSTALL_PROMPT)).toBeNull();
  });

  it.each([['5N Loop'], ['Bron'], ['Walley'], ['FutureWallet']])(
    '%s (SDK / discovery / oauth / novel) → configuration view, no install prompt',
    async (name) => {
      openAndClick(name);
      expect(await screen.findByText(/is not available here/i)).toBeTruthy();
      expect(screen.queryByText(INSTALL_PROMPT)).toBeNull();
    },
  );
});

describe('picker recovery when the SDK cannot find the selected wallet', () => {
  it('gives neutral installation guidance for a known extension', async () => {
    connectionError.mockImplementation((walletId) => new WalletNotFoundError(walletId));
    openAndClick('Send');
    expect(await screen.findByText(/wallet not detected/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Install Send' }).getAttribute('href'))
      .toBe(store + 'ldmohiccoioolenadmogclhoklmanpgi');
    expect(screen.queryByText(INSTALL_PROMPT)).toBeNull();
  });

  it('preserves a network-specific error for a browser wallet', async () => {
    connectionError.mockReturnValue(new WalletNotFoundError('send is unavailable on devnet'));
    openAndClick('Send');
    expect(await screen.findByText(/unavailable on devnet/i)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Install Send' })).toBeNull();
  });

  it('preserves the connection error for a hosted wallet', async () => {
    connectionError.mockImplementation((walletId) => new WalletNotFoundError(walletId));
    openAndClick('Walley');
    expect(await screen.findByText('Wallet "walley" not found')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Install Walley' })).toBeNull();
  });
});
