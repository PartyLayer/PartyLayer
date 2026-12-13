'use client';

/**
 * WalletModal: Premium wallet selection modal for Canton dApps.
 *
 * Premium quality wallet selection experience:
 *   - Multi-state flow: idle -> connecting -> success -> error
 *   - RainbowKit-style dual-transport connect (extension + QR/mobile)
 *   - Smooth backdrop blur + scale animations
 *   - Dynamic wallet icons with graceful fallback
 *   - CIP-0103 native wallet priority display
 *   - Full dark/light theme support
 *
 * Uses existing hooks (useWallets, useConnect) under the hood.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useWallets, useConnect } from './hooks';
import { useTheme } from './theme';
import { useLocale, type Translate } from './localization';
import { useDialogFocus } from './dialog-focus';
import { usePartyLayerContext } from './context';
import { useWalletIcons, useWalletOrder, useAttribution, resolveWalletIcon } from './kit';
import type { WalletInfo } from '@partylayer/sdk';
import { isCip0103Native } from '@partylayer/sdk';
import type { WalletIconMap } from './kit';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface WalletModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Optional callback fired with the new session id once a wallet connects.
   * The modal already self-closes via `onClose` on success, and the session is
   * observable via hooks (`useSession`/`useAccount`), so wiring this is only
   * needed if you want the session id directly at connect time.
   */
  onConnect?: (sessionId: string) => void;
  // `onConnect` fires as soon as the wallet connects. Only `onClose` waits for
  // the short success animation, so a host that closes the modal on the
  // session event still receives the session id.
  /** Custom wallet icon URLs (merged with PartyLayerKit context) */
  walletIcons?: WalletIconMap;
  /**
   * Wallet ids in display order; wallets not listed fall to the end. Sorts
   * within the CIP-0103 Native / Available sections, preserving the section
   * structure. When omitted, the discovered order is preserved (default).
   */
  walletOrder?: readonly string[];
  /**
   * Show the muted "Powered by PartyLayer" attribution line in the footer.
   * Default: true. Set false to hide it. The CIP-0103 compliance note is
   * independent of this and always shown.
   */
  showAttribution?: boolean;
  /**
   * Optional legal disclaimer (e.g. Terms / Privacy) rendered as a small muted
   * line above the footer notes. Accepts any node, so you can include links.
   */
  disclaimer?: React.ReactNode;
  /**
   * Show the muted "New to Canton wallets?" education row at the bottom of the
   * list, which opens a short in-modal explainer. Default: true. Set false to hide it.
   */
  showWalletGuide?: boolean;
}

type ModalView = 'list' | 'connecting' | 'success' | 'error' | 'not-installed' | 'unavailable' | 'network-mismatch' | 'wallet-guide';

/**
 * Sub-view for the connecting state when a wallet supports dual transport
 * (extension + mobile). Follows the RainbowKit/WalletConnect industry pattern.
 */
type ConnectPhase =
  | 'default'           // Standard connecting (non-dual-transport wallets)
  | 'extension'         // Waiting for extension approval
  | 'extension-timeout' // Extension timed out, offer retry + mobile fallback
  | 'qr';              // Showing QR code for mobile wallet scanning

/** Timeout for extension connection before showing fallback (ms) */
const EXTENSION_TIMEOUT_MS = 15_000;

/** ID of the DOM element injected by Console SDK for QR code display */
const SDK_QR_CONTAINER_ID = 'console-wallet-connect-placeholder';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Predicate for the canonical "CIP-0103 NATIVE" section.
 *
 * Pure registry decision (Prompt 7.6 simplification): a wallet is
 * native iff its registry entry has `cip0103.native === true`. No more
 * runtime detection, no more synthetic generic entries, no more
 * `metadata.source === 'native-cip0103'` runtime promotion. The picker
 * is now a static directory; transport-specific install probing happens
 * at connect time inside each adapter.
 */
function isNativeWallet(wallet: WalletInfo): boolean {
  return isCip0103Native(wallet);
}

/** Normalize a wallet id for order matching (case-insensitive, strip cip0103: prefix). */
function normalizeWalletId(id: string): string {
  return id.replace(/^cip0103:/, '').toLowerCase();
}

/**
 * Stable sort of wallets by an explicit `walletOrder` (ids in display order).
 * Wallets whose id isn't listed keep their relative order at the end. Returns a
 * new array; the input is untouched.
 */
function sortByWalletOrder(items: readonly WalletInfo[], order: readonly string[]): WalletInfo[] {
  const normalized = order.map(normalizeWalletId);
  const rank = (id: string) => {
    const i = normalized.indexOf(normalizeWalletId(id));
    return i === -1 ? normalized.length : i;
  };
  return [...items].sort((a, b) => rank(a.walletId) - rank(b.walletId));
}

/**
 * True when an error originates from Send's auth backend timing out.
 * Uses the typed `SendAuthTimeoutError` class identity AND a structural
 * fallback (details.cause) so the modal can offer a graceful retry
 * affordance even if the error tunnels through a wrapper that loses
 * `instanceof`.
 */
function isSendAuthTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if ((err as { name?: unknown }).name === 'SendAuthTimeoutError') return true;
  const details = (err as { details?: unknown }).details;
  if (details && typeof details === 'object') {
    return (details as { cause?: unknown }).cause === 'send-auth-timeout';
  }
  return false;
}

/** Check if a wallet supports both browser extension and mobile transports */
function isDualTransportWallet(wallet: WalletInfo): boolean {
  const caps = wallet.capabilities;
  const hasExtension = caps.includes('injected');
  const hasMobile = caps.includes('deeplink') || caps.includes('remoteSigner');
  return hasExtension && hasMobile;
}

/**
 * Pure-remote / QR-only wallet: NO browser extension, reached only via a
 * remote signer / mobile transport (e.g. WalletConnect). These deliver a
 * pairing URI at connect time (via `onDisplayUri`) which the modal renders as
 * a QR / deep-link itself, they have no `#console-wallet-connect-placeholder`
 * DOM injection. (Wallets whose own SDK draws the QR simply never emit a URI,
 * so the QR view is only entered once a URI actually arrives.)
 */
function isPureRemoteWallet(wallet: WalletInfo): boolean {
  const caps = wallet.capabilities;
  if (caps.includes('injected')) return false;
  return (
    caps.includes('remoteSigner') || caps.includes('deeplink') || caps.includes('popup')
  );
}

/**
 * What the picker should do when a wallet is clicked but the wallet is not present,
 * driven by what the registry DECLARES (the registry-derived `metadata.transport`
 * plus the transport capability tokens) rather than a hardcoded predicate.
 *
 * The ecosystem convention (RainbowKit) is that an install affordance exists ONLY
 * for a wallet that actually has a browser extension (its connector declares
 * `downloadUrls.browserExtension`); a wallet that is never an extension gets the
 * path it actually supports and can never surface an "install extension" prompt.
 * We follow that: only `install` and `extensionThenFallback` ever mention installing
 * an extension, and both require a real extension signal.
 *
 *  - `install`               a browser extension that is simply not installed
 *                            (nightly, send). Telling the user to install it is correct.
 *  - `extensionThenFallback` a wallet that is EITHER an extension OR mobile/remote
 *                            (console). The extension being absent starts a live
 *                            attempt on its other transport (preferInstalled: false);
 *                            if that is absent too, the install view with Try Again.
 *  - `deeplink`              never an extension; reached by a mobile deep link
 *                            (cantor8). Its absence needs the link, not an install.
 *  - `pairing`              never an extension; reached remotely by a pairing URI
 *                            (walletconnect). Its absence needs the pairing surface.
 *  - `unavailable`          never an extension; loaded by a script-tag SDK (loop),
 *                            supplied by the dApp as a discovery adapter (walley), or
 *                            reached by a hosted OAuth sign-in the dApp configures
 *                            (bron). Its absence is an app-configuration problem the
 *                            end user cannot fix, so the message says so.
 */
type WalletAbsentAction = 'install' | 'extensionThenFallback' | 'deeplink' | 'pairing' | 'unavailable';

function getWalletAbsentAction(wallet: WalletInfo): WalletAbsentAction {
  const t = wallet.metadata?.transport;
  const caps = wallet.capabilities;
  const hasExtension = t === 'extension' || t === 'extensionMobile' || caps.includes('injected');
  const isRemote = caps.includes('remoteSigner');
  const hasDeeplink = caps.includes('deeplink');

  // Has a browser extension: install prompts are legitimate here (only here).
  if (t === 'extensionMobile' || (hasExtension && (hasDeeplink || isRemote))) {
    return 'extensionThenFallback';
  }
  if (t === 'extension' || hasExtension) {
    return 'install';
  }
  // No browser extension below: an install-extension prompt is NEVER correct.
  if (isRemote) return 'pairing'; // remote pairing (walletconnect: remote + mobileConnect)
  if (hasDeeplink) return 'deeplink'; // mobile deep link (cantor8)
  // script-tag SDK (loop, transport 'scan'), discovery adapter (walley, 'popup'),
  // hosted OAuth (bron, 'enterprise'): the app loads or configures these.
  return 'unavailable';
}

function errorCode(error: Error | null | undefined): string {
  return error && 'code' in error ? String((error as { code: unknown }).code) : '';
}

/**
 * Re-warm the client's connect plans so the next click can open a popup wallet
 * inside the user gesture. Uses `client.prewarm()` when the SDK provides it and
 * falls back to `listWallets()`, which warms the same plans on older SDKs.
 */
function prewarmClient(client: unknown): void {
  if (!client || typeof client !== 'object') return;
  const target = client as { prewarm?: () => unknown; listWallets?: () => unknown };
  try {
    const result = typeof target.prewarm === 'function' ? target.prewarm()
      : typeof target.listWallets === 'function' ? target.listWallets() : undefined;
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).then(undefined, () => { /* best effort */ });
    }
  } catch {
    /* Warming is best effort; a cold click still connects on the slow path. */
  }
}

/** A readable network name: Devnet / Testnet / Mainnet, else the id as given. */
function networkName(network: string, t: Translate): string {
  const id = network.replace(/^canton:(da-)?/, '');
  if (id === 'devnet') return t('networkDevnet');
  if (id === 'testnet') return t('networkTestnet');
  if (id === 'mainnet') return t('networkMainnet');
  return network;
}

/**
 * The user-facing copy for a connect error, translated per code. The SDK's own
 * message is English and sometimes meant for the developer (for example how to
 * register an adapter), so it is never the main copy; the error view keeps it
 * under "Details".
 */
function getErrorMessage(error: Error, t: Translate): string {
  const code = errorCode(error);
  switch (code) {
    case 'WALLET_NOT_INSTALLED':
      return t('notDetected');
    case 'TIMEOUT':
      return t('connectionTimeout');
    case 'USER_REJECTED':
      return t('cancelled');
    case 'ORIGIN_NOT_ALLOWED':
      return t('originDenied');
    case 'NETWORK_MISMATCH': {
      const e = error as { expected?: string; actual?: string };
      if (e.actual && e.expected) {
        return t('networkMismatch', { actual: networkName(e.actual, t), expected: networkName(e.expected, t) });
      }
      return t('networkDifferent');
    }
    case 'WALLET_REFUSED':
      return t('errWalletRefused');
    case 'SESSION_EXPIRED':
      return t('errSessionExpired');
    case 'TRANSPORT_ERROR': {
      const details = (error as { details?: { busy?: unknown } }).details;
      return details?.busy === true ? t('errBusy') : t('errUnreachable');
    }
    case 'WALLET_NOT_FOUND':
      return t('errWalletUnavailable');
    case 'ADAPTER_NOT_REGISTERED':
    case 'CAPABILITY_NOT_SUPPORTED':
      return t('errAppMisconfigured');
    case 'REGISTRY_VERIFICATION_FAILED':
    case 'REGISTRY_FETCH_FAILED':
    case 'REGISTRY_SCHEMA_INVALID':
    case 'REGISTRY_SIGNATURE_MISSING':
      return t('errRegistry');
    default:
      return t('errGeneric');
  }
}

/** Known wallet install/website URLs as fallback */
const KNOWN_WALLET_URLS: Record<string, string> = {
  console: 'https://consolewallet.io',
  loop: 'https://loop.5n.app',
  cantor8: 'https://cantor8.io',
  bron: 'https://bron.dev',
  nightly: 'https://nightly.app',
  send: 'https://cantonwallet.com',
};

function getWalletUrl(wallet: WalletInfo): string | null {
  if (wallet.website) return wallet.website;
  const id = String(wallet.walletId).replace(/^cip0103:/, '');
  for (const [key, url] of Object.entries(KNOWN_WALLET_URLS)) {
    if (id.toLowerCase().includes(key)) return url;
  }
  if (wallet.docs?.length > 0) return wallet.docs[0];
  return null;
}

function getWalletInstallUrl(wallet: WalletInfo): string | null {
  const website = getWalletUrl(wallet);
  const extensionId = wallet.installHints?.extensionId;
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (extensionId && /^[a-p]{32}$/.test(extensionId) &&
      /\b(?:Chrome|Chromium)\//.test(agent) && !/\b(?:Android|Mobile)\b/.test(agent)) {
    const store = 'https://chromewebstore.google.com/detail/';
    if (website?.startsWith(store) && website.endsWith(`/${extensionId}`)) return website;
    return `${store}${extensionId}`;
  }
  return website;
}

/**
 * Transport class (from the registry) → the picker's clean subtitle label.
 *
 * For a wallet with NO LOCAL INSTALL the subtitle is the only thing telling the
 * user what a click will do, so it says so. Loop and Cantor8 are the two we
 * measured causing real harm: both sat in the list looking like any other tile,
 * and clicking them opened a QR overlay and a hosted tab respectively — after a
 * wait, because nothing said that was coming. The same rule that makes the
 * adapters answer `no-local-install` (a `scan`/`popup`/`enterprise` transport
 * has nothing on the machine) is what makes these labels safe to derive here,
 * with no probe on the render path.
 */
const TRANSPORT_LABELS: Record<string, Parameters<Translate>[0]> = {
  extension: 'extensionTransport',
  extensionMobile: 'extensionMobileTransport',
  mobile: 'mobileTransport',
  popup: 'popupTransport',
  // `relay` is Loop AND WalletConnect: a QR scanned by a phone app, and a
  // mobile pairing. One label covers both because the axis is WHERE THE
  // CONNECTION HAPPENS, not what the UI looks like. If a future wallet makes
  // this read badly, the fix is not a fourth label — it is that the wallet's
  // `connect` value is wrong.
  relay: 'remoteTransport',
  // Retained for registry entries that have not declared `connect` yet. `scan`
  // was derived from `scriptTag`, which says how the SDK is LOADED, so it
  // mislabelled Cantor8 — script-loaded, but it opens a popup.
  scan: 'scanTransport',
  enterprise: 'enterpriseTransport',
};

function getWalletTransportLabel(wallet: WalletInfo, t: Translate): string {
  // Primary: the registry-derived transport class, surfaced on metadata by the
  // registry read (installation hints + adapter transport). This is the correct
  // source; the old code read the capability method list and leaked raw method
  // names (e.g. "connect, disconnect, signMessage") for wallets like Walley.
  const key = wallet.metadata?.transport;
  if (key && TRANSPORT_LABELS[key]) return t(TRANSPORT_LABELS[key]);

  // Fallback for registry snapshots without the transport metadata: infer from
  // the transport capability tokens the conversion adds (injected/deeplink/
  // remoteSigner). Console/Send/etc. still read correctly here.
  const hasInjected = wallet.capabilities.includes('injected');
  const hasDeeplink = wallet.capabilities.includes('deeplink');
  const hasRemoteSigner = wallet.capabilities.includes('remoteSigner');
  if (hasInjected && (hasDeeplink || hasRemoteSigner)) return t(TRANSPORT_LABELS.extensionMobile);
  if (hasInjected) return t(TRANSPORT_LABELS.extension);
  if (hasDeeplink) return t(TRANSPORT_LABELS.mobile);
  if (hasRemoteSigner) return t(TRANSPORT_LABELS.enterprise);

  // Safe generic. NEVER a raw capability/method join; no wallet, present or
  // future, should surface method names as its subtitle.
  return t('cantonWallet');
}

/**
 * Extract the QR code SVG from the Console SDK's injected DOM container
 * and hide the SDK's container so we can display the QR in our own modal.
 */
function extractSdkQrCode(): { svgHtml: string; deepLinkUrl: string | null } | null {
  const container = document.getElementById(SDK_QR_CONTAINER_ID);
  if (!container) return null;

  // Extract SVG
  const svg = container.querySelector('svg');
  if (!svg) return null;

  // Extract deep link URL from any button/anchor with consolewallet.io
  let deepLinkUrl: string | null = null;
  const links = Array.from(container.querySelectorAll('a, button'));
  for (let i = 0; i < links.length; i++) {
    const el = links[i];
    const href = (el as HTMLAnchorElement).href || el.getAttribute('data-href') || '';
    try {
      const url = new URL(href);
      if (url.protocol === 'https:' && ['consolewallet.io', 'www.consolewallet.io'].includes(url.hostname) &&
        !url.username && !url.password && url.pathname.replace(/\/$/, '') === '/wallet-connect') {
        deepLinkUrl = url.href;
        break;
      }
    } catch { /* Ignore malformed SDK links. */ }
  }

  return { svgHtml: svg.outerHTML, deepLinkUrl };
}

/** Cleanup: remove SDK's injected QR container if present */
function removeSdkQrContainer() {
  const container = document.getElementById(SDK_QR_CONTAINER_ID);
  if (container) {
    container.remove();
  }
}

// ─── SVG Icons ───────────────────────────────────────────────────────────────

function CloseIcon({ size = 20, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function SearchIcon({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function HelpIcon({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function ArrowIcon({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function BackIcon({ size = 18, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function ErrorXIcon({ size = 32, color = '#EF4444' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  );
}

function ShieldIcon({ size = 14, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

/**
 * The PartyLayer wordless mark: a brand-yellow gradient rounded square with the
 * ring + dot motif. Self-contained inline SVG (no external asset) so it renders in
 * any consumer environment, and crisp at footer size (~16-18px) on light and dark.
 */
function PartyLayerMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
      <defs>
        {/* Vertical gradient, matching the real mark: #F6C400 -> #E6B800 (75%) -> #C99700. */}
        <linearGradient id="pl-mark-grad" x1="16" y1="0" x2="16" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#F6C400" />
          <stop offset="0.75" stopColor="#E6B800" />
          <stop offset="1" stopColor="#C99700" />
        </linearGradient>
      </defs>
      {/* Proportions scaled from the 289px source: rx 24.2%, ring r 32% + stroke 6.9%, dot r 12.1%. */}
      <rect width="32" height="32" rx="7.7" fill="url(#pl-mark-grad)" />
      <circle cx="16" cy="16" r="10.2" stroke="#0F0F0F" strokeWidth="2.2" />
      <circle cx="16" cy="16" r="3.9" fill="#0F0F0F" />
    </svg>
  );
}

function DownloadIcon({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function ExternalLinkIcon({ size = 12, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function QrCodeIcon({ size = 20, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2" width="8" height="8" rx="1" />
      <rect x="14" y="2" width="8" height="8" rx="1" />
      <rect x="2" y="14" width="8" height="8" rx="1" />
      <rect x="14" y="14" width="4" height="4" rx="0.5" />
      <line x1="22" y1="14" x2="22" y2="18" />
      <line x1="18" y1="22" x2="22" y2="22" />
    </svg>
  );
}

function SmartphoneIcon({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );
}

function RefreshIcon({ size = 14, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  );
}

function ClockIcon({ size = 16, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

// ─── Wallet Icon Component ───────────────────────────────────────────────────

function ModalWalletIcon({
  wallet,
  size = 48,
  iconUrl,
}: {
  wallet: WalletInfo;
  size?: number;
  iconUrl: string | null;
}) {
  const { colors } = useTheme();
  const [imgError, setImgError] = useState(false);
  const radius = size >= 44 ? '12px' : '10px';

  if (iconUrl && !imgError) {
    return (
      <img
        src={iconUrl}
        alt={wallet.name}
        loading="lazy"
        decoding="async"
        onError={() => setImgError(true)}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: radius,
          flexShrink: 0,
          // contain, not cover: show the whole mark rather than cropping a
          // non-square logo (e.g. WalletConnect's 480x332 landscape asset).
          // Matches the React Native renderer, where SvgXml preserves the viewBox.
          objectFit: 'contain',
        }}
      />
    );
  }

  // Neutral, letter-free fallback (never initials) for a missing or non-image
  // CDN asset. `<img onError>` fires whenever the response will not decode as an
  // image -- a network failure, a 404, or an HTTP 200 whose body is not an image
  // (e.g. an HTML soft-404) -- so this path replaces a blank tile, never renders
  // a letter, and mirrors the React Native NeutralWalletGlyph.
  return (
    <div
      aria-label={wallet.name}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: radius,
        background: colors.surface,
        border: `1px solid ${colors.border}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          width: `${Math.round(size * 0.5)}px`,
          height: `${Math.round(size * 0.34)}px`,
          borderRadius: `${Math.max(2, Math.round(size * 0.08))}px`,
          background: colors.textSecondary,
        }}
      />
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

export function WalletModal({
  isOpen,
  onClose,
  onConnect,
  walletIcons: propIcons,
  walletOrder: propWalletOrder,
  showAttribution: propShowAttribution,
  disclaimer: propDisclaimer,
  showWalletGuide = true,
}: WalletModalProps) {
  const { wallets, isLoading, error: listError, refetch: refetchWallets } = useWallets();
  const { connect, error, reset: resetConnect } = useConnect();
  // The modal also renders in isolated tests and custom hosts without a
  // provider; warming is skipped there.
  let client: unknown = null;
  try { client = usePartyLayerContext().client; } catch { /* no provider */ }
  const clientRef = useRef(client);
  clientRef.current = client;
  const theme = useTheme();
  const { t, locale, direction } = useLocale();

  let contextIcons: WalletIconMap = {};
  try { contextIcons = useWalletIcons(); } catch { /* no Kit context */ }

  // Merge prop icons over context icons
  const walletIcons: WalletIconMap = { ...contextIcons, ...propIcons };

  // Wallet display-order override: prop takes precedence over Kit context.
  let contextWalletOrder: readonly string[] | undefined;
  try { contextWalletOrder = useWalletOrder(); } catch { /* no Kit context */ }
  const walletOrder = propWalletOrder ?? contextWalletOrder;

  // Footer attribution: prop > Kit context > default (shown). The disclaimer is
  // opt-in (undefined = none). Compliance note is independent and always shown.
  let contextAttribution: { showAttribution?: boolean; disclaimer?: React.ReactNode } | undefined;
  try { contextAttribution = useAttribution(); } catch { /* no Kit context */ }
  const showAttribution = propShowAttribution ?? contextAttribution?.showAttribution ?? true;
  const disclaimer = propDisclaimer ?? contextAttribution?.disclaimer;

  const [view, setView] = useState<ModalView>('list');
  // `view` is the logical state the connect flow drives. `displayedView` is what is
  // actually rendered; on a view change we play an exit on the old displayed view,
  // then swap. This is display-only and never gates the connect logic (which reads
  // `view`), so the connect flow / hooks / QR observer are untouched.
  const [displayedView, setDisplayedView] = useState<ModalView>('list');
  const [viewExiting, setViewExiting] = useState(false);
  const [selectedWallet, setSelectedWallet] = useState<WalletInfo | null>(null);
  const [mismatchInfo, setMismatchInfo] = useState<{ expected: string; actual: string } | null>(null);
  const [closing, setClosing] = useState(false);
  const [connectError, setConnectError] = useState<Error | null>(null);
  const [walletQuery, setWalletQuery] = useState('');

  // Dual-transport connect state (RainbowKit-style flow)
  const [connectPhase, setConnectPhase] = useState<ConnectPhase>('default');
  const [qrSvgHtml, setQrSvgHtml] = useState<string | null>(null);
  const [deepLinkUrl, setDeepLinkUrl] = useState<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const attemptRef = useRef(0);
  // True while the running attempt is a dual wallet's non-extension fallback
  // (preferInstalled: false), so a second "not installed" ends on the install
  // view instead of falling back again.
  const mobileAttemptRef = useRef(false);
  const switchToMobileRef = useRef<() => void>(() => {});
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cleanup MutationObserver and timeout
  const cleanupConnectResources = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }
    removeSdkQrContainer();
  }, []);

  const invalidateAttempt = useCallback(() => {
    attemptRef.current++;
    if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
    if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
    successTimeoutRef.current = null;
    closeTimeoutRef.current = null;
    cleanupConnectResources();
  }, [cleanupConnectResources]);

  // Closing, reopening, or replacing the client retires all previous UI work.
  useEffect(() => {
    invalidateAttempt();
    resetConnect();
    setClosing(false);
    if (isOpen) {
      setView('list');
      setDisplayedView('list'); // start on the list with no transition
      setViewExiting(false);
      setSelectedWallet(null);
      setConnectError(null);
      setMismatchInfo(null);
      setConnectPhase('default');
      setQrSvgHtml(null);
      setDeepLinkUrl(null);
      setWalletQuery('');
    }
    return invalidateAttempt;
  }, [isOpen, invalidateAttempt, resetConnect]);

  // Opening the picker warms connect plans so the first click on a popup wallet
  // reaches window.open synchronously, inside the user gesture.
  useEffect(() => {
    if (isOpen) prewarmClient(client);
  }, [isOpen, client]);

  // Cross-fade between views: when `view` changes, exit the currently-displayed
  // view, then swap. Skipped while closing (the panel exit handles that) and under
  // reduced motion (instant swap). Display-only: the connect logic reads `view`.
  //
  // Robust to RAPID view sequences: a change during a pending exit cancels the
  // timer (the cleanup) and this effect re-evaluates against the LATEST view. The
  // view===displayedView branch must clear a stale `viewExiting`: in a fast
  // A -> B -> A bounce the B-exit timer is cancelled and the effect lands here
  // with the exit class still applied, which would otherwise park the container
  // at opacity 0 (a blank modal). Always converge to the entered, visible state.
  useEffect(() => {
    if (closing) return;
    if (view === displayedView) {
      setViewExiting(false);
      return;
    }
    const reduce =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setDisplayedView(view);
      setViewExiting(false);
      return;
    }
    setViewExiting(true);
    const t = setTimeout(() => {
      setDisplayedView(view);
      setViewExiting(false);
    }, 120); // must match the pl-view-exit animation duration
    return () => clearTimeout(t);
  }, [view, displayedView, closing]);

  // Transition to error/not-installed view when connect fails
  useEffect(() => {
    if (error && view === 'connecting') {
      setConnectError(error);
      cleanupConnectResources();
      const code = 'code' in error ? (error as { code: string }).code : '';
      if (code === 'WALLET_NOT_INSTALLED') {
        // Registry-driven: only a wallet that actually HAS a browser extension may
        // ever be told to install one. Everything else gets the path it supports.
        const action = getWalletAbsentAction(selectedWallet!);
        if (action === 'extensionThenFallback' && !mobileAttemptRef.current) {
          // Extension absent for a dual wallet: fall back to its other transport
          // with a LIVE attempt (preferInstalled: false). The QR phase is only
          // ever shown while a connect is running that can fill it.
          switchToMobileRef.current();
          return;
        } else if (action === 'install' || action === 'extensionThenFallback') {
          // A browser extension that is not installed, or a dual wallet whose
          // other transport is not available here either: install + Try Again.
          setView('not-installed'); // a real browser extension, just not installed
        } else {
          // deeplink / pairing / unavailable: never an extension, so an install
          // prompt is wrong. The unavailable view reads getWalletAbsentAction and
          // renders the deep link, the pairing surface, or a configuration message.
          setView('unavailable');
        }
      } else if (code === 'NETWORK_MISMATCH'
        && typeof (error as { expected?: unknown }).expected === 'string'
        && typeof (error as { actual?: unknown }).actual === 'string') {
        // A strict network policy refused the wallet's network: the same view
        // as a connected wrong-network session, which says what to switch.
        const mismatch = error as unknown as { expected: string; actual: string };
        setMismatchInfo({ expected: mismatch.expected, actual: mismatch.actual });
        setView('network-mismatch');
      } else {
        setView('error');
      }
      // A failed or cancelled attempt consumes the warm plan. Re-warm now so
      // "Try again" / "Open {wallet}" opens the wallet inside its own click.
      prewarmClient(clientRef.current);
    }
  }, [error, view, selectedWallet, cleanupConnectResources]);

  const handleClose = useCallback(() => {
    invalidateAttempt();
    resetConnect();
    setView('list');
    setSelectedWallet(null);
    setConnectError(null);
    setConnectPhase('default');
    setQrSvgHtml(null);
    setDeepLinkUrl(null);
    setClosing(true);
    closeTimeoutRef.current = setTimeout(() => {
      setClosing(false);
      onClose();
    }, 150);
  }, [onClose, resetConnect, invalidateAttempt]);

  useDialogFocus(modalRef, isOpen || closing, displayedView, handleClose);

  /**
   * Start a MutationObserver that watches for the Console SDK's QR code
   * DOM injection. When detected, extracts the QR SVG and transitions
   * the modal to the QR view.
   */
  const startQrObserver = useCallback(() => {
    // Check if QR is already in DOM (SDK might have injected before observer started)
    const existing = extractSdkQrCode();
    if (existing) {
      setQrSvgHtml(existing.svgHtml);
      setDeepLinkUrl(existing.deepLinkUrl);
      setConnectPhase('qr');
      return;
    }

    const observer = new MutationObserver(() => {
      const result = extractSdkQrCode();
      if (result) {
        setQrSvgHtml(result.svgHtml);
        setDeepLinkUrl(result.deepLinkUrl);
        setConnectPhase('qr');
        observer.disconnect();
        observerRef.current = null;
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    observerRef.current = observer;
  }, []);

  /**
   * Receives a pairing/display URI from the adapter (e.g. a WalletConnect `wc:`
   * URI) during connect, renders it as a QR in the modal, and keeps the raw URI
   * as a mobile deep-link. Only adapters that emit a URI (WalletConnect) trigger
   * this; everything else keeps its existing flow.
   */
  const handleDisplayUri = useCallback(async (uri: string, attempt: number) => {
    if (attempt !== attemptRef.current) return;
    // This callback is the WalletConnect pairing path, never an arbitrary browser URL.
    if (!uri.startsWith('wc:') || uri.length > 8192) return;
    setDeepLinkUrl(uri);
    setConnectPhase('qr');
    try {
      const QRCode = await import('qrcode');
      const svg = await QRCode.toString(uri, { type: 'svg', margin: 1, width: 240 });
      if (attempt === attemptRef.current) setQrSvgHtml(svg);
    } catch {
      // Keep the "Generating QR code..." spinner; the deep-link still works.
    }
  }, []);

  // Notify the host at once; only the close waits for the success animation.
  // A host that closes the modal on the session event (as ConnectButton does)
  // would otherwise cancel the timer and never receive `onConnect`.
  const finishConnected = useCallback((session: { sessionId: string; networkMismatch?: { expected: string; actual: string } | null }, attempt: number) => {
    if (session.networkMismatch) {
      setMismatchInfo(session.networkMismatch);
      setView('network-mismatch');
      return;
    }
    setView('success');
    onConnect?.(session.sessionId);
    if (attempt !== attemptRef.current) return;
    successTimeoutRef.current = setTimeout(() => {
      if (attempt !== attemptRef.current) return;
      onClose();
    }, 800);
  }, [onConnect, onClose]);

  const handleWalletClick = useCallback(async (wallet: WalletInfo) => {
    invalidateAttempt();
    mobileAttemptRef.current = false;
    const attempt = attemptRef.current;
    setSelectedWallet(wallet);
    setConnectError(null);
    setView('connecting');
    setQrSvgHtml(null);
    setDeepLinkUrl(null);

    const isDual = isDualTransportWallet(wallet);
    const connectOptions: {
      walletId: typeof wallet.walletId;
      preferInstalled: boolean;
      onDisplayUri?: (uri: string) => void;
    } = {
      walletId: wallet.walletId,
      preferInstalled: true,
    };

    if (isDual) {
      // Dual-transport wallet: start extension flow with timeout + QR observer
      // (Console SDK injects its QR into #console-wallet-connect-placeholder).
      setConnectPhase('extension');

      // Watch for SDK's QR DOM injection (signals extension not found)
      startQrObserver();

      // Start timeout for extension flow
      timeoutRef.current = setTimeout(() => {
        // Only trigger timeout if we're still in extension phase
        setConnectPhase((current) => {
          if (current === 'extension') return 'extension-timeout';
          return current;
        });
      }, EXTENSION_TIMEOUT_MS);
    } else {
      setConnectPhase('default');
      // QR-only / remote-signer wallets (e.g. WalletConnect): when the adapter
      // emits a pairing URI, render the QR in-modal. Wallets that drive their
      // own QR never call onDisplayUri, so their flow is unchanged.
      connectOptions.onDisplayUri = uri => { void handleDisplayUri(uri, attempt); };
    }

    const session = await connect(connectOptions);

    if (attempt !== attemptRef.current) return;

    cleanupConnectResources();

    if (session) {
      // 'guard'/'off' policy: connect succeeds but the wallet is on the wrong
      // network → show the switch-network state instead of success.
      finishConnected(session, attempt);
    }
    // If session is null, the useConnect hook's error state will trigger
    // the useEffect above to route to the appropriate error view ('strict'
    // policy throws NetworkMismatchError → handled there via getErrorMessage).
  }, [connect, finishConnected, startQrObserver, cleanupConnectResources, handleDisplayUri, invalidateAttempt]);

  const handleRetry = useCallback(() => {
    if (selectedWallet) {
      resetConnect();
      handleWalletClick(selectedWallet);
    }
  }, [selectedWallet, handleWalletClick, resetConnect]);

  const handleSwitchToMobile = useCallback(() => {
    if (!selectedWallet) return;
    // Cancel current connect and restart with QR flow
    invalidateAttempt();
    const attempt = attemptRef.current;
    mobileAttemptRef.current = true;
    resetConnect();
    setView('connecting');
    setConnectPhase('qr');
    setConnectError(null);

    // Start observer before connecting (SDK will inject QR)
    startQrObserver();

    // Reconnect: the adapter in combined mode will show QR if extension is unresponsive
    // We start a fresh connect; the observer will capture the QR
    (async () => {
      const session = await connect({
        walletId: selectedWallet.walletId,
        preferInstalled: false,
        onDisplayUri: uri => { void handleDisplayUri(uri, attempt); },
      });

      if (attempt !== attemptRef.current) return;

      cleanupConnectResources();

      if (session) finishConnected(session, attempt);
    })();
  }, [selectedWallet, connect, resetConnect, finishConnected, startQrObserver, cleanupConnectResources, invalidateAttempt, handleDisplayUri]);
  switchToMobileRef.current = handleSwitchToMobile;

  const handleBackToList = useCallback(() => {
    invalidateAttempt();
    resetConnect();
    setView('list');
    setSelectedWallet(null);
    setConnectPhase('default');
    setQrSvgHtml(null);
    setDeepLinkUrl(null);
    // Back cancels the attempt, which consumes its warm plan.
    prewarmClient(clientRef.current);
  }, [resetConnect, invalidateAttempt]);

  if (!isOpen && !closing) return null;

  // Split wallets
  // Split into sections first, then (optionally) order WITHIN each section by
  // `walletOrder`, preserving the section structure. Default: discovered order.
  const nativeWalletsRaw = wallets.filter(isNativeWallet);
  const registryWalletsRaw = wallets.filter((w) => !isNativeWallet(w));
  const nativeWallets = walletOrder ? sortByWalletOrder(nativeWalletsRaw, walletOrder) : nativeWalletsRaw;
  const registryWallets = walletOrder ? sortByWalletOrder(registryWalletsRaw, walletOrder) : registryWalletsRaw;

  // Presentational search filter over the existing wallet arrays (does not touch
  // the connect flow). Gated on a list long enough to warrant it, so a short
  // list stays uncluttered.
  const totalWallets = nativeWallets.length + registryWallets.length;
  const showSearch = totalWallets > 5;
  const query = walletQuery.trim().toLowerCase();
  const matchesQuery = (w: WalletInfo) => !query || w.name.toLowerCase().includes(query);
  const nativeShown = query ? nativeWallets.filter(matchesQuery) : nativeWallets;
  const registryShown = query ? registryWallets.filter(matchesQuery) : registryWallets;
  const noMatches = query.length > 0 && nativeShown.length === 0 && registryShown.length === 0;

  const isDark = theme.mode === 'dark';

  // ─── Styles ──────────────────────────────────────────────────────────

  const overlayStyle: React.CSSProperties = {
    // The backdrop blur target comes from the theme (theme.overlayBlur) via this CSS
    // variable, so it drives BOTH the static value and the entrance/exit blur
    // animations below (which ramp to var(--pl-overlay-blur)). Default 5px = today's look.
    ['--pl-overlay-blur' as string]: theme.overlayBlur ?? '5px',
    ['--pl-placeholder-color' as string]: theme.colors.textSecondary,
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.colors.overlay,
    backdropFilter: 'blur(var(--pl-overlay-blur, 5px))',
    WebkitBackdropFilter: 'blur(var(--pl-overlay-blur, 5px))',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10000,
    opacity: closing ? 0 : 1,
    // Entrance ramps the dim + blur in; close ramps them back out (symmetric).
    // Both are 150ms so the close animation fits the 150ms unmount in handleClose.
    animation: closing
      ? 'pl-backdrop-exit 150ms ease forwards'
      : 'pl-backdrop-enter 220ms ease forwards',
  };

  const panelStyle: React.CSSProperties = {
    backgroundColor: theme.colors.background,
    borderRadius: '16px',
    width: '480px',
    maxWidth: '94vw',
    maxHeight: '85vh',
    overflow: 'hidden',
    // Flex column so the body scrolls WITHIN the panel and the header/footer stay
    // pinned. Avoids the old fragile `maxHeight: calc(85vh - Npx)` on the body,
    // which broke when the header grew (e.g. the search field pushed the footer
    // out of view). The body now flexes to whatever space is left.
    display: 'flex',
    flexDirection: 'column',
    fontFamily: theme.fontFamily,
    color: theme.colors.text,
    boxShadow: isDark
      ? '0 8px 32px rgba(0,0,0,0.5), 0 24px 80px rgba(0,0,0,0.4)'
      : '0 8px 32px rgba(15,23,42,0.12), 0 24px 80px rgba(15,23,42,0.08)',
    border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'}`,
    // Open: tasteful, subtle overshoot (premium, not bouncy). Close: mirror it with
    // a scale-down + fade so opening and closing feel symmetric (150ms, fits the
    // 150ms unmount in handleClose).
    animation: closing
      ? 'pl-panel-exit 150ms cubic-bezier(0.4, 0, 0.2, 1) forwards'
      : 'pl-panel-enter 260ms cubic-bezier(0.34, 1.18, 0.64, 1) forwards',
  };

  const headerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '20px 24px 16px',
    flexShrink: 0,
  };

  const closeBtnBase: React.CSSProperties = {
    height: '32px',
    borderRadius: '8px',
    border: 'none',
    backgroundColor: theme.colors.surface,
    color: theme.colors.textSecondary,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background-color 150ms',
    flexShrink: 0,
  };

  const closeBtnStyle: React.CSSProperties = { ...closeBtnBase, width: '32px' };
  const hoverBg = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)';

  const primaryBtnStyle: React.CSSProperties = {
    padding: '10px 20px',
    border: 'none',
    borderRadius: '10px',
    backgroundColor: theme.colors.primary,
    color: '#0B0F1A',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: 600,
    fontFamily: theme.fontFamily,
    transition: 'all 150ms cubic-bezier(0.2, 0.8, 0.2, 1)',
  };

  const ghostBtnStyle: React.CSSProperties = {
    padding: '10px 20px',
    border: `1px solid ${theme.colors.border}`,
    borderRadius: '10px',
    backgroundColor: 'transparent',
    color: theme.colors.textSecondary,
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: 500,
    fontFamily: theme.fontFamily,
    transition: 'all 150ms',
  };

  const linkStyle: React.CSSProperties = {
    fontSize: '12px',
    color: theme.colors.textSecondary,
    cursor: 'pointer',
    border: 'none',
    background: 'none',
    fontFamily: theme.fontFamily,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    transition: 'color 150ms',
  };

  // ─── Back + Close Header ─────────────────────────────────────────────

  const renderSubHeader = (backAction: () => void) => (
    <div style={headerStyle}>
      <button
        type="button"
        onClick={backAction}
        style={{ ...closeBtnBase, width: 'auto', padding: '0 10px', gap: '4px' }}
        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = hoverBg; }}
        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
      >
        <span style={{ display: 'inline-flex', transform: direction === 'rtl' ? 'scaleX(-1)' : undefined }}><BackIcon size={14} color={theme.colors.textSecondary} /></span>
        <span style={{ fontSize: '12px', color: theme.colors.textSecondary, fontWeight: 500 }}><bdi dir="auto">{t('back')}</bdi></span>
      </button>
      <button
        type="button"
        onClick={handleClose}
        style={closeBtnStyle}
        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = hoverBg; }}
        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
        aria-label={t('close')}
      >
        <CloseIcon size={16} color={theme.colors.textSecondary} />
      </button>
    </div>
  );

  // ─── Wallet Card Renderer ──────────────────────────────────────────

  const renderWalletItem = (wallet: WalletInfo, index: number = 0) => {
    const isNative = isNativeWallet(wallet);
    const iconUrl = resolveWalletIcon(wallet.walletId, walletIcons, wallet.icons?.sm);
    // Staggered entrance: incremental delay per row, capped at 8 rows so a long
    // list never feels slow. Read by the `.pl-stagger-item` keyframe.
    const staggerDelay = `${Math.min(index, 8) * 40}ms`;

    return (
      <button
        type="button"
        key={wallet.walletId}
        className="pl-wallet-row pl-stagger-item"
        onClick={() => handleWalletClick(wallet)}
        disabled={view === 'connecting'}
        style={{
          ['--pl-stagger-delay' as string]: staggerDelay,
          width: '100%',
          padding: '14px 18px',
          border: `1px solid ${isNative
            ? (isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)')
            : theme.colors.border}`,
          borderRadius: '12px',
          cursor: view === 'connecting' ? 'wait' : 'pointer',
          textAlign: 'start',
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          backgroundColor: isNative
            ? (isDark ? 'rgba(99,102,241,0.06)' : 'rgba(99,102,241,0.03)')
            : theme.colors.surface,
          color: theme.colors.text,
          fontFamily: theme.fontFamily,
          transition: 'all 150ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
        onMouseEnter={(e) => {
          const el = e.currentTarget;
          el.style.transform = 'translateY(-1px)';
          el.style.boxShadow = isDark
            ? '0 4px 12px rgba(0,0,0,0.3)'
            : '0 4px 12px rgba(15,23,42,0.08)';
          el.style.borderColor = isNative
            ? (isDark ? 'rgba(99,102,241,0.4)' : 'rgba(99,102,241,0.3)')
            : (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.15)');
        }}
        onMouseLeave={(e) => {
          const el = e.currentTarget;
          el.style.transform = 'translateY(0)';
          el.style.boxShadow = 'none';
          el.style.borderColor = isNative
            ? (isDark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)')
            : theme.colors.border;
        }}
      >
        <span className="pl-wallet-row-icon" aria-hidden="true">
          <ModalWalletIcon wallet={wallet} size={48} iconUrl={iconUrl} />
        </span>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            <span style={{
              fontWeight: 600,
              fontSize: '15px',
              color: theme.colors.text,
              // Truncate a long name with an ellipsis so the badge stays on one line
              // (prevents the awkward two-line wrap at narrow widths).
              minWidth: 0,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}>
              {wallet.name}
            </span>
            {isNative && (
              <span
                title={
                  wallet.cip0103?.evidence
                    ? t('cip0103Evidence', { evidence: wallet.cip0103.evidence })
                    : t('cip0103Native')
                }
                style={{
                  fontSize: '10px',
                  padding: '2px 6px',
                  background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
                  color: '#FFFFFF',
                  borderRadius: '5px',
                  fontWeight: 600,
                  letterSpacing: '0.3px',
                  lineHeight: '14px',
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                  cursor: wallet.cip0103?.evidence ? 'help' : 'default',
                }}
              >
                CIP-0103
              </span>
            )}
            {wallet.metadata?.beta === 'true' && (
              <span style={{
                fontSize: '10px',
                padding: '2px 6px',
                background: isDark ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.12)',
                color: isDark ? '#fbbf24' : '#92400e',
                border: `1px solid ${isDark ? 'rgba(245,158,11,0.35)' : 'rgba(245,158,11,0.25)'}`,
                borderRadius: '5px',
                fontWeight: 600,
                letterSpacing: '0.3px',
                lineHeight: '14px',
                flexShrink: 0,
                whiteSpace: 'nowrap',
              }}>
                <bdi dir="auto">{t('beta')}</bdi>
              </span>
            )}
          </div>
          {/*
            Prompt 7.6: status indicators removed entirely. The picker is
            now a registry-driven static directory, install / connect
            state is decided by the adapter at click-time, not pre-shown
            in the row. The transport-label line stays (it's static
            registry-derived metadata: "Browser Extension" / "Mobile
            wallet" / "Enterprise" etc.) so users still get a hint of
            HOW the wallet connects.
          */}
          <div style={{
            fontSize: '12px',
            color: theme.colors.textSecondary,
            marginTop: '2px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}>
            <bdi dir="auto">{getWalletTransportLabel(wallet, t)}</bdi>
          </div>
        </div>

        <span className="pl-wallet-row-arrow">
          <ArrowIcon size={16} color={theme.colors.textSecondary} />
        </span>
      </button>
    );
  };

  // ─── Section Header ────────────────────────────────────────────────

  const renderSectionHeader = (title: string, count: number, dotColor: string) => (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '4px 0 8px',
    }}>
      <span style={{
        width: '6px',
        height: '6px',
        borderRadius: '50%',
        backgroundColor: dotColor,
        flexShrink: 0,
      }} />
      <span style={{
        fontSize: '11px',
        fontWeight: 600,
        color: theme.colors.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: '0.5px',
      }}>
        <bdi dir="auto">{title}</bdi>
      </span>
      <span style={{
        fontSize: '11px',
        color: theme.colors.textSecondary,
        opacity: 0.6,
      }}>
        {count}
      </span>
      <div style={{
        flex: 1,
        height: '1px',
        backgroundColor: theme.colors.border,
      }} />
    </div>
  );

  // ─── Views ─────────────────────────────────────────────────────────

  const renderListView = () => (
    <>
      {/* Header */}
      <div style={headerStyle}>
        <h2 style={{
          margin: 0,
          fontSize: '18px',
          fontWeight: 700,
          color: theme.colors.text,
          letterSpacing: '-0.01em',
        }}>
          <bdi dir="auto">{t('connectWallet')}</bdi>
        </h2>
        <button
          type="button"
          onClick={handleClose}
          style={closeBtnStyle}
          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = hoverBg; }}
          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
          aria-label={t('close')}
        >
          <CloseIcon size={16} color={theme.colors.textSecondary} />
        </button>
      </div>

      {/* Search: shown only when the list is long enough to warrant it, so a
          short list stays uncluttered. Filters by name across both sections. */}
      {showSearch && !isLoading && wallets.length > 0 && (
        <div style={{ padding: '0 24px 12px', flexShrink: 0 }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <span style={{ position: 'absolute', insetInlineStart: '12px', display: 'inline-flex', pointerEvents: 'none' }}>
              <SearchIcon size={16} color={theme.colors.textSecondary} />
            </span>
            <input
              className="pl-wallet-search"
              type="text"
              value={walletQuery}
              onChange={(e) => setWalletQuery(e.target.value)}
              placeholder={t('searchWallets')}
              aria-label={t('searchWallets')}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '10px 12px', paddingInlineStart: '38px',
                fontSize: '14px',
                fontFamily: theme.fontFamily,
                color: theme.colors.text,
                backgroundColor: theme.colors.surface,
                border: `1px solid ${theme.colors.border}`,
                borderRadius: '10px',
                outline: 'none',
                transition: 'border-color 150ms, box-shadow 150ms',
              }}
              onFocus={(e) => {
                e.currentTarget.style.borderColor = theme.colors.text;
                e.currentTarget.style.boxShadow = `0 0 0 3px ${theme.colors.primary}22`;
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = theme.colors.border;
                e.currentTarget.style.boxShadow = 'none';
              }}
            />
          </div>
        </div>
      )}

      {/* Content: flexes to fill the space between the (pinned) header/search and
          footer, and scrolls internally. No magic height constant. */}
      <div style={{
        padding: '0 24px 20px',
        flex: '1 1 auto',
        minHeight: 0,
        overflowY: 'auto',
      }}>
        {/* Mount before the search changes so assistive technology can announce
            the empty-result message without moving focus out of the input. */}
        <div role="status" aria-atomic="true">
          {!isLoading && wallets.length > 0 && noMatches && (
            <div style={{ padding: '36px 20px', textAlign: 'center' }}>
              <div style={{ fontSize: '13px', color: theme.colors.textSecondary }}>
                <bdi dir="auto">{t('noMatches', { query: walletQuery.trim() })}</bdi>
              </div>
            </div>
          )}
        </div>
        {isLoading ? (
          // Prompt 7.6: spinner now only covers the registry HTTP fetch
          // (which can briefly delay the very first modal open). All
          // runtime detection that previously contributed to this loading
          // window has been removed.
          <div style={{ padding: '40px 0', textAlign: 'center' }}>
            <div style={{
              width: '32px',
              height: '32px',
              border: `3px solid ${theme.colors.border}`,
              borderTop: `3px solid ${theme.colors.primary}`,
              borderRadius: '50%',
              animation: 'partylayer-spin 0.8s linear infinite',
              margin: '0 auto 16px',
            }} />
            <div role="status" style={{ fontSize: '14px', color: theme.colors.textSecondary }}>
              <bdi dir="auto">{t('loadingWallets')}</bdi>
            </div>
          </div>
        ) : wallets.length === 0 && listError ? (
          <div role="alert" style={{ padding: '40px 20px', textAlign: 'center' }}>
            <div style={{ fontSize: '15px', fontWeight: 600, color: theme.colors.text, marginBottom: '8px' }}>
              <bdi dir="auto">{t('walletListFailed')}</bdi>
            </div>
            <div style={{ fontSize: '13px', color: theme.colors.textSecondary, lineHeight: 1.5, marginBottom: '16px' }}>
              <bdi dir="auto">{errorCode(listError).startsWith('REGISTRY_') ? t('errRegistry') : t('walletListFailedBody')}</bdi>
            </div>
            <button
              type="button"
              onClick={() => { void refetchWallets?.(); }}
              style={{ ...ghostBtnStyle, fontSize: '13px' }}
            >
              <bdi dir="auto">{t('tryAgain')}</bdi>
            </button>
          </div>
        ) : wallets.length === 0 ? (
          <div style={{ padding: '40px 20px', textAlign: 'center' }}>
            <div style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              backgroundColor: theme.colors.surface,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
            }}>
              <ShieldIcon size={24} color={theme.colors.textSecondary} />
            </div>
            <div style={{ fontSize: '15px', fontWeight: 600, color: theme.colors.text, marginBottom: '8px' }}>
              <bdi dir="auto">{t('noWallets')}</bdi>
            </div>
            <div style={{ fontSize: '13px', color: theme.colors.textSecondary, lineHeight: 1.5 }}>
              <bdi dir="auto">{t('installCompatible')}</bdi>
            </div>
          </div>
        ) : noMatches ? null : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {/* CIP-0103 Native */}
            {nativeShown.length > 0 && (
              <>
                <bdi dir="auto">{renderSectionHeader(t('native'), nativeShown.length, '#6366f1')}</bdi>
                {nativeShown.map(renderWalletItem)}
              </>
            )}

            {/* Registry */}
            {registryShown.length > 0 && (
              <>
                {nativeShown.length > 0 && <div style={{ height: '8px' }} />}
                <bdi dir="auto">{renderSectionHeader(
                  nativeShown.length > 0 ? t('available') : t('wallets'),
                  registryShown.length,
                  theme.colors.primary,
                )}</bdi>
                {registryShown.map(renderWalletItem)}
              </>
            )}

            {/* New to Canton wallets? A subtle education row (toggleable via
                showWalletGuide) that opens a short in-modal explainer. Hidden
                while searching so it never competes with results. */}
            {showWalletGuide && !query && (
              <button
                type="button"
                onClick={() => setView('wallet-guide')}
                style={{
                  marginTop: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '7px',
                  width: '100%',
                  padding: '12px',
                  border: 'none',
                  background: 'transparent',
                  color: theme.colors.textSecondary,
                  cursor: 'pointer',
                  fontFamily: theme.fontFamily,
                  fontSize: '13px',
                  fontWeight: 500,
                  borderRadius: '10px',
                  transition: 'color 150ms, background-color 150ms',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = theme.colors.text;
                  e.currentTarget.style.backgroundColor = theme.colors.surface;
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = theme.colors.textSecondary;
                  e.currentTarget.style.backgroundColor = 'transparent';
                }}
              >
                <HelpIcon size={15} color="currentColor" />
                <bdi dir="auto">{t('guideTitle')}</bdi>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer: an optional disclaimer line, then the muted "Powered by PartyLayer"
          attribution (toggleable). Centered and compact, not competing with the list.
          Rendered only when there is something to show, so hiding both leaves no
          empty bordered strip. */}
      {(disclaimer || showAttribution) && (
        <div style={{
          padding: '14px 24px 16px',
          borderTop: `1px solid ${theme.colors.border}`,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '8px',
        }}>
          {disclaimer && (
            <div style={{
              fontSize: '11px',
              lineHeight: 1.4,
              color: theme.colors.textSecondary,
              textAlign: 'center',
              maxWidth: '340px',
            }}>
              {disclaimer}
            </div>
          )}

          {/* Powered by PartyLayer (toggleable via showAttribution, default true) */}
          {showAttribution && (
            <a
              className="pl-attribution"
              href="https://partylayer.xyz"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                color: theme.colors.textSecondary,
                textDecoration: 'none',
              }}
            >
              <PartyLayerMark size={16} />
              <span>
                <bdi dir="auto">{t('poweredBy')}</bdi> <span style={{ fontWeight: 600, color: theme.colors.text }}>PartyLayer</span>
              </span>
            </a>
          )}
        </div>
      )}
    </>
  );

  // ─── Wallet Guide View ─────────────────────────────────────────────
  // A short, jargon-free explainer for users new to Canton wallets. Reuses the
  // shared sub-header (Back + Close) and the same view-transition machinery as
  // every other view, so it animates consistently.

  const renderWalletGuideView = () => (
    <>
      {renderSubHeader(handleBackToList)}
      <div style={{ padding: '4px 28px 28px', textAlign: 'center' }}>
        <div style={{
          width: '56px',
          height: '56px',
          borderRadius: '16px',
          backgroundColor: theme.colors.surface,
          border: `1px solid ${theme.colors.border}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '4px auto 18px',
        }}>
          <HelpIcon size={26} color={theme.colors.primary} />
        </div>
        <h2 style={{
          margin: '0 0 10px',
          fontSize: '18px',
          fontWeight: 700,
          color: theme.colors.text,
          letterSpacing: '-0.01em',
        }}>
          <bdi dir="auto">{t('guideTitle')}</bdi>
        </h2>
        <p style={{
          margin: '0 auto 20px',
          maxWidth: '330px',
          fontSize: '14px',
          lineHeight: 1.6,
          color: theme.colors.textSecondary,
        }}>
          <bdi dir="auto">{t('guideText')}</bdi>
        </p>
        <button
          type="button"
          onClick={handleBackToList}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '10px 18px',
            border: `1px solid ${theme.colors.border}`,
            borderRadius: '10px',
            backgroundColor: theme.colors.surface,
            color: theme.colors.text,
            cursor: 'pointer',
            fontFamily: theme.fontFamily,
            fontSize: '14px',
            fontWeight: 600,
            transition: 'background-color 150ms, border-color 150ms',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.borderColor = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.18)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.borderColor = theme.colors.border; }}
        >
          <bdi dir="auto">{t('browseWallets')}</bdi>
        </button>
      </div>
    </>
  );

  // ─── Connecting View ───────────────────────────────────────────────

  const renderConnectingView = () => {
    if (!selectedWallet) return null;

    // Route to the appropriate sub-view based on connect phase
    if (connectPhase === 'extension') return renderExtensionPhase();
    if (connectPhase === 'extension-timeout') return renderTimeoutPhase();
    if (connectPhase === 'qr') return renderQrPhase();

    // Default: standard connecting view for non-dual-transport wallets
    return renderDefaultConnecting();
  };

  /** Standard connecting spinner (for wallets without dual transport) */
  const renderDefaultConnecting = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);

    return (
      <>
        {renderSubHeader(handleBackToList)}

        <div style={{ padding: '24px 32px 40px', textAlign: 'center' }}>
          {/* Animated ring around icon */}
          <div style={{
            position: 'relative',
            width: '80px',
            height: '80px',
            margin: '0 auto 24px',
          }}>
            {/* Soft, diffuse breathing halo (behind the icon + spinner). Much larger
                than the icon plate + heavy blur + a radial gradient, so it reads as a
                gentle glow rather than a hard rim. Peak opacity is theme-aware
                (lower in dark mode) via --pl-glow-peak, so it never dominates. */}
            <div className="pl-pulse-ring" style={{
              position: 'absolute',
              inset: '-42px',
              borderRadius: '50%',
              // Color follows the active accent (theme.colors.primary), set as a
              // per-element CSS variable so it is scoped to THIS modal (two themed
              // instances never share it) and the gradient reads it below.
              ['--pl-glow-color' as string]: theme.colors.primary,
              background: 'radial-gradient(circle at center, var(--pl-glow-color) 0%, transparent 62%)',
              filter: 'blur(24px)',
              ['--pl-glow-peak' as string]: isDark ? '0.12' : '0.20',
              zIndex: 0,
              pointerEvents: 'none',
            }} />
            <div style={{
              position: 'absolute',
              inset: '-6px',
              borderRadius: '18px',
              border: `3px solid ${theme.colors.border}`,
              borderTopColor: theme.colors.primary,
              animation: 'partylayer-spin 1.2s linear infinite',
            }} />
            <div style={{
              position: 'relative',
              width: '80px',
              height: '80px',
              borderRadius: '16px',
              overflow: 'hidden',
            }}>
              <ModalWalletIcon wallet={selectedWallet} size={80} iconUrl={iconUrl} />
            </div>
          </div>

          <div role="status" style={{
            fontSize: '17px',
            fontWeight: 600,
            color: theme.colors.text,
            marginBottom: '8px',
          }}>
            <bdi dir="auto">{t('openingWallet', { wallet: selectedWallet.name })}</bdi>
          </div>
          <div style={{
            fontSize: '14px',
            color: theme.colors.textSecondary,
            lineHeight: 1.5,
            marginBottom: '32px',
          }}>
            <bdi dir="auto">{t('confirmWallet')}</bdi>
          </div>

          <button
            type="button"
            onClick={handleBackToList}
            style={ghostBtnStyle}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
          >
            <bdi dir="auto">{t('cancel')}</bdi>
          </button>
        </div>
      </>
    );
  };

  /**
   * Extension connect phase: waiting for user to approve in browser extension.
   * Shows spinner with "Confirm in your wallet extension" message and
   * a fallback link to switch to mobile QR flow.
   */
  const renderExtensionPhase = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);

    return (
      <>
        {renderSubHeader(handleBackToList)}

        <div style={{ padding: '24px 32px 36px', textAlign: 'center' }}>
          {/* Animated ring around icon */}
          <div style={{
            position: 'relative',
            width: '80px',
            height: '80px',
            margin: '0 auto 24px',
          }}>
            {/* Soft, diffuse breathing halo (behind the icon + spinner). Much larger
                than the icon plate + heavy blur + a radial gradient, so it reads as a
                gentle glow rather than a hard rim. Peak opacity is theme-aware
                (lower in dark mode) via --pl-glow-peak, so it never dominates. */}
            <div className="pl-pulse-ring" style={{
              position: 'absolute',
              inset: '-42px',
              borderRadius: '50%',
              // Color follows the active accent (theme.colors.primary), set as a
              // per-element CSS variable so it is scoped to THIS modal (two themed
              // instances never share it) and the gradient reads it below.
              ['--pl-glow-color' as string]: theme.colors.primary,
              background: 'radial-gradient(circle at center, var(--pl-glow-color) 0%, transparent 62%)',
              filter: 'blur(24px)',
              ['--pl-glow-peak' as string]: isDark ? '0.12' : '0.20',
              zIndex: 0,
              pointerEvents: 'none',
            }} />
            <div style={{
              position: 'absolute',
              inset: '-6px',
              borderRadius: '18px',
              border: `3px solid ${theme.colors.border}`,
              borderTopColor: theme.colors.primary,
              animation: 'partylayer-spin 1.2s linear infinite',
            }} />
            <div style={{
              position: 'relative',
              width: '80px',
              height: '80px',
              borderRadius: '16px',
              overflow: 'hidden',
            }}>
              <ModalWalletIcon wallet={selectedWallet} size={80} iconUrl={iconUrl} />
            </div>
          </div>

          <div role="status" style={{
            fontSize: '17px',
            fontWeight: 600,
            color: theme.colors.text,
            marginBottom: '8px',
          }}>
            <bdi dir="auto">{t('openingWallet', { wallet: selectedWallet.name })}</bdi>
          </div>
          <div style={{
            fontSize: '14px',
            color: theme.colors.textSecondary,
            lineHeight: 1.5,
            marginBottom: '28px',
          }}>
            <bdi dir="auto">{t('confirmExtension')}</bdi>
          </div>

          <button
            type="button"
            onClick={handleBackToList}
            style={ghostBtnStyle}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
          >
            <bdi dir="auto">{t('cancel')}</bdi>
          </button>

          {/* Mobile fallback link */}
          <div style={{ marginTop: '20px' }}>
            <button
              type="button"
              onClick={handleSwitchToMobile}
              style={linkStyle}
              onMouseEnter={(e) => { e.currentTarget.style.color = theme.colors.text; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = theme.colors.textSecondary; }}
            >
              <SmartphoneIcon size={12} color="currentColor" />
              <bdi dir="auto">{t('tryMobile')}</bdi>
              <ArrowIcon size={10} color="currentColor" />
            </button>
          </div>
        </div>
      </>
    );
  };

  /**
   * Timeout phase: extension didn't respond within EXTENSION_TIMEOUT_MS.
   * Shows timeout message with retry + mobile fallback buttons.
   */
  const renderTimeoutPhase = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);

    return (
      <>
        {renderSubHeader(handleBackToList)}

        <div style={{ padding: '16px 32px 36px', textAlign: 'center' }}>
          <div style={{
            position: 'relative',
            width: '64px',
            height: '64px',
            margin: '0 auto 20px',
          }}>
            <div style={{ width: '64px', height: '64px', borderRadius: '14px', overflow: 'hidden', opacity: 0.7 }}>
              <ModalWalletIcon wallet={selectedWallet} size={64} iconUrl={iconUrl} />
            </div>
            <div style={{
              position: 'absolute',
              bottom: '-4px',
              right: '-4px',
              width: '24px',
              height: '24px',
              borderRadius: '50%',
              backgroundColor: theme.colors.warning,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: `3px solid ${theme.colors.background}`,
            }}>
              <ClockIcon size={11} color="#FFFFFF" />
            </div>
          </div>

          <div style={{
            fontSize: '17px',
            fontWeight: 600,
            color: theme.colors.text,
            marginBottom: '8px',
          }}>
            <bdi dir="auto">{t('timedOut')}</bdi>
          </div>
          <div style={{
            fontSize: '13px',
            color: theme.colors.textSecondary,
            lineHeight: 1.6,
            maxWidth: '300px',
            margin: '0 auto 24px',
          }}>
            <bdi dir="auto">{t('extensionNoResponse')}</bdi>
          </div>

          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
            <button
              type="button"
              onClick={handleRetry}
              style={primaryBtnStyle}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = theme.colors.primaryHover;
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = theme.colors.primary;
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <RefreshIcon size={13} color="#0B0F1A" />
              {' '}<bdi dir="auto">{t('tryAgain')}</bdi>
            </button>

            <button
              type="button"
              onClick={handleSwitchToMobile}
              style={ghostBtnStyle}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
            >
              <QrCodeIcon size={14} color="currentColor" />
              {' '}<bdi dir="auto">{t('connectMobile')}</bdi>
            </button>
          </div>
        </div>
      </>
    );
  };

  /**
   * QR code phase: shows the QR code for mobile wallet scanning.
   * QR SVG is extracted from the Console SDK's injected DOM.
   * Also shows deep link button for mobile browsers and install link.
   */
  const renderQrPhase = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);
    const installUrl = getWalletUrl(selectedWallet);
    // Generic (WalletConnect / QR-only) entries are wallet-agnostic: the same
    // QR works with any Canton WC wallet, so don't name a specific wallet.
    const isGenericRemote = isPureRemoteWallet(selectedWallet);
    const scanCopy = isGenericRemote
      ? t('scanWallet')
      : t('scanNamedWallet', { wallet: selectedWallet.name });
    const openCopy = isGenericRemote ? t('openWallet') : t('openNamedWallet', { wallet: selectedWallet.name });

    return (
      <>
        {renderSubHeader(handleBackToList)}

        <div style={{ padding: '0 32px 32px', textAlign: 'center' }}>
          {/* Wallet name + icon row */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px',
            marginBottom: '20px',
          }}>
            <ModalWalletIcon wallet={selectedWallet} size={28} iconUrl={iconUrl} />
            <span style={{ fontSize: '16px', fontWeight: 600, color: theme.colors.text }}>
              {selectedWallet.name}
            </span>
          </div>

          {/* QR Code container */}
          <div style={{
            width: '260px',
            height: '260px',
            margin: '0 auto 16px',
            borderRadius: '16px',
            backgroundColor: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            border: `1px solid ${theme.colors.border}`,
          }}>
            {qrSvgHtml ? (
              <img
                data-testid="partylayer-qr-image"
                alt={scanCopy}
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgHtml)}`}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  objectFit: 'contain',
                }}
              />
            ) : (
              /* Loading state while waiting for SDK to generate QR */
              <div style={{ textAlign: 'center' }}>
                <div style={{
                  width: '32px',
                  height: '32px',
                  border: `3px solid ${theme.colors.border}`,
                  borderTop: `3px solid ${theme.colors.primary}`,
                  borderRadius: '50%',
                  animation: 'partylayer-spin 0.8s linear infinite',
                  margin: '0 auto 12px',
                }} />
                <div style={{ fontSize: '13px', color: theme.colors.textSecondary }}>
                  <bdi dir="auto">{t('generatingQr')}</bdi>
                </div>
              </div>
            )}
          </div>

          <div style={{
            fontSize: '13px',
            color: theme.colors.textSecondary,
            marginBottom: '20px',
          }}>
            <bdi dir="auto">{scanCopy}</bdi>
          </div>

          {/* Deep link button for mobile browsers */}
          {deepLinkUrl && (
            <a
              href={deepLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                ...primaryBtnStyle,
                textDecoration: 'none',
                marginBottom: '12px',
              }}
            >
              <SmartphoneIcon size={14} color="#0B0F1A" />
              <bdi dir="auto">{openCopy}</bdi>
            </a>
          )}

          {/* Install extension link */}
          {installUrl && (
            <div style={{ marginTop: '4px' }}>
              <a
                href={installUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  ...linkStyle,
                  textDecoration: 'none',
                }}
              >
                <DownloadIcon size={11} color="currentColor" />
                <bdi dir="auto">{t('installExtension')}</bdi>
                <ExternalLinkIcon size={10} color="currentColor" />
              </a>
            </div>
          )}
        </div>
      </>
    );
  };

  // ─── Success View ──────────────────────────────────────────────────

  const renderSuccessView = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);

    return (
      <>
        <div style={headerStyle}>
          <div />
          <button type="button" onClick={handleClose} style={closeBtnStyle} aria-label={t('close')}>
            <CloseIcon size={16} color={theme.colors.textSecondary} />
          </button>
        </div>

        <div className="pl-success-anim" style={{
          padding: '24px 32px 40px',
          textAlign: 'center',
          animation: 'pl-success-pop 300ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}>
          <div style={{
            position: 'relative',
            width: '80px',
            height: '80px',
            margin: '0 auto 20px',
          }}>
            <div style={{
              width: '80px',
              height: '80px',
              borderRadius: '16px',
              overflow: 'hidden',
            }}>
              <ModalWalletIcon wallet={selectedWallet} size={80} iconUrl={iconUrl} />
            </div>
            {/* Success badge: pops in, then the checkmark stroke draws. */}
            <div className="pl-badge-pop" style={{
              position: 'absolute',
              bottom: '-4px',
              right: '-4px',
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              backgroundColor: theme.colors.success,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: `3px solid ${theme.colors.background}`,
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  className="pl-check-draw"
                  d="M5 12.5l4.5 4.5L19 7"
                  stroke="#FFFFFF"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          <div style={{
            fontSize: '17px',
            fontWeight: 600,
            color: theme.colors.text,
            marginBottom: '6px',
          }}>
            <bdi dir="auto">{t('connected')}</bdi>
          </div>
          <div style={{ fontSize: '14px', color: theme.colors.success }}>
            <bdi dir="auto">{t('readyWallet', { wallet: selectedWallet.name })}</bdi>
          </div>
        </div>
      </>
    );
  };

  // ─── Error View ────────────────────────────────────────────────────

  const renderErrorView = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);
    const surfacedError = connectError || error;
    const isAuthTimeout = isSendAuthTimeoutError(surfacedError);
    // A blocked approval window is not a cancellation: nothing reached the
    // wallet. Offer a button that opens it again inside a fresh click.
    const isPopupBlocked = errorCode(surfacedError) === 'POPUP_BLOCKED';
    // A cancellation is the user's decision, not a failure: neutral title and badge.
    const isCancelled = errorCode(surfacedError) === 'USER_REJECTED';
    const walletName = selectedWallet.name;
    const friendly = surfacedError && !isPopupBlocked && !isAuthTimeout ? getErrorMessage(surfacedError, t) : null;
    const rawDetail = surfacedError?.message && surfacedError.message !== friendly ? surfacedError.message : null;
    const helpUrl = (() => {
      if (!isAuthTimeout || !surfacedError) return 'https://cantonwallet.com';
      const details = (surfacedError as unknown as { details?: { helpUrl?: unknown } }).details;
      if (details && typeof details === 'object' && typeof details.helpUrl === 'string') {
        return details.helpUrl;
      }
      return 'https://cantonwallet.com';
    })();

    // Amber-toned palette for the auth-timeout case, reads as "external
    // hiccup, please retry" rather than the red "fatal failure" tone we
    // use for unrecognised connection errors.
    const badgeColor = isAuthTimeout || isPopupBlocked ? '#F59E0B'
      : isCancelled ? theme.colors.textSecondary : theme.colors.error;

    return (
      <>
        {renderSubHeader(handleBackToList)}

        <div style={{ padding: '16px 32px 32px', textAlign: 'center' }}>
          <div style={{
            position: 'relative',
            width: '64px',
            height: '64px',
            margin: '0 auto 20px',
            opacity: 0.7,
          }}>
            <div style={{ width: '64px', height: '64px', borderRadius: '14px', overflow: 'hidden' }}>
              <ModalWalletIcon wallet={selectedWallet} size={64} iconUrl={iconUrl} />
            </div>
            <div style={{
              position: 'absolute',
              bottom: '-4px',
              right: '-4px',
              width: '24px',
              height: '24px',
              borderRadius: '50%',
              backgroundColor: badgeColor,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: `3px solid ${theme.colors.background}`,
            }}>
              <ErrorXIcon size={12} color="#FFFFFF" />
            </div>
          </div>

          {/* Announced to screen readers when the view appears. */}
          <div role="alert">
          <div style={{
            fontSize: '17px',
            fontWeight: 600,
            color: theme.colors.text,
            marginBottom: '8px',
          }}>
            <bdi dir="auto">{isPopupBlocked ? t('popupBlocked', { wallet: walletName })
              : isAuthTimeout ? t('authTimedOut') : isCancelled ? t('requestCancelled') : t('connectionFailed')}</bdi>
          </div>

          {surfacedError && (
            <div style={{
              fontSize: '13px',
              color: theme.colors.textSecondary,
              lineHeight: 1.5,
              maxWidth: '320px',
              margin: '0 auto 16px',
            }}>
              <bdi dir="auto">{isPopupBlocked
                ? t('popupBlockedHint', { wallet: walletName })
                : isAuthTimeout
                ? t('sendAuthExplanation')
                : friendly}</bdi>
            </div>
          )}
          </div>

          {friendly && rawDetail && !isCancelled && (
            <details style={{ margin: '0 auto 16px', maxWidth: '320px', fontSize: '12px', color: theme.colors.textSecondary, textAlign: 'start' }}>
              <summary style={{ cursor: 'pointer' }}><bdi dir="auto">{t('errorDetails')}</bdi></summary>
              <div dir="auto" style={{ marginTop: '6px', overflowWrap: 'anywhere' }}>{rawDetail}</div>
            </details>
          )}

          {isAuthTimeout && (
            <div
              role="status"
              style={{
                margin: '0 auto 20px',
                maxWidth: '320px',
                padding: '10px 14px',
                borderRadius: '10px',
                background: isDark ? 'rgba(245,158,11,0.10)' : 'rgba(245,158,11,0.08)',
                border: `1px solid ${isDark ? 'rgba(245,158,11,0.30)' : 'rgba(245,158,11,0.25)'}`,
                color: isDark ? '#fbbf24' : '#92400E',
                fontSize: '12px',
                lineHeight: 1.5,
                textAlign: 'start',
              }}
            >
              <bdi dir="auto">{t('sendAuthNotice', { host: 'auth.cantonwallet.com', retry: t('tryAgain') })}</bdi>
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleRetry}
              style={primaryBtnStyle}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = theme.colors.primaryHover;
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = theme.colors.primary;
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <bdi dir="auto">{isPopupBlocked ? t('openWalletWindow', { wallet: walletName }) : t('tryAgain')}</bdi>
            </button>
            {isAuthTimeout && (
              <a
                href={helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ ...ghostBtnStyle, textDecoration: 'none', display: 'inline-block' }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
              >
                <bdi dir="auto">{t('visitSendStatus')}</bdi>
              </a>
            )}
            <button
              type="button"
              onClick={handleBackToList}
              style={ghostBtnStyle}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
            >
              <bdi dir="auto">{t('allWallets')}</bdi>
            </button>
          </div>
        </div>
      </>
    );
  };

  // ─── Network Mismatch View ─────────────────────────────────────────

  const renderNetworkMismatchView = () => {
    const iconUrl = selectedWallet
      ? resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm)
      : null;
    return (
      <>
        {renderSubHeader(handleBackToList)}
        <div style={{ padding: '16px 32px 32px', textAlign: 'center' }}>
          {selectedWallet && (
            <div style={{ width: '64px', height: '64px', borderRadius: '14px', overflow: 'hidden', margin: '0 auto 20px', opacity: 0.85 }}>
              <ModalWalletIcon wallet={selectedWallet} size={64} iconUrl={iconUrl} />
            </div>
          )}
          <div role="alert">
          <div style={{ fontSize: '17px', fontWeight: 600, color: theme.colors.text, marginBottom: '8px' }}>
            <bdi dir="auto">{t('wrongNetwork')}</bdi>
          </div>
          <div style={{ fontSize: '13px', color: theme.colors.textSecondary, lineHeight: 1.5, maxWidth: '320px', margin: '0 auto 20px' }}>
            <bdi dir="auto">{mismatchInfo
              ? t('networkMismatch', { actual: networkName(mismatchInfo.actual, t), expected: networkName(mismatchInfo.expected, t) })
              : t('networkDifferent')}</bdi>
          </div>
          </div>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleRetry}
              style={primaryBtnStyle}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.primaryHover; e.currentTarget.style.transform = 'translateY(-1px)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.colors.primary; e.currentTarget.style.transform = 'translateY(0)'; }}
            >
              <bdi dir="auto">{t('reconnect')}</bdi>
            </button>
            <button
              type="button"
              onClick={handleBackToList}
              style={ghostBtnStyle}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
            >
              <bdi dir="auto">{t('allWallets')}</bdi>
            </button>
          </div>
        </div>
      </>
    );
  };

  // ─── Not Installed View ────────────────────────────────────────────

  /**
   * Shape-aware view for a wallet that is NOT a browser extension and is absent.
   * It never offers an install-extension link. It reads getWalletAbsentAction and
   * shows the path the wallet actually supports: a mobile deep link, a remote pairing
   * surface, or, for an SDK/discovery/OAuth wallet, a message saying the absence is an
   * app configuration matter the end user cannot fix.
   */
  const renderUnavailableView = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);
    const action = getWalletAbsentAction(selectedWallet);
    const site = getWalletUrl(selectedWallet);
    const name = selectedWallet.name;
    const transport = selectedWallet.metadata?.transport;

    let title: string;
    let body: string;
    if (action === 'deeplink') {
      title = t('mobileWallet', { wallet: name });
      body = t('mobileWalletBody', { wallet: name });
    } else if (action === 'pairing') {
      title = t('pairWallet', { wallet: name });
      body = t('pairWalletBody', { wallet: name });
    } else {
      title = t('notAvailable', { wallet: name });
      const key = transport === 'scan' ? 'missingSdkBody' : transport === 'enterprise'
        ? 'missingHostedBody' : transport === 'popup' ? 'missingPopupBody' : 'missingConfigBody';
      body = t(key, { wallet: name });
    }

    return (
      <>
        {renderSubHeader(handleBackToList)}
        <div style={{ padding: '16px 32px 36px', textAlign: 'center' }}>
          <div
            style={{
              width: '80px',
              height: '80px',
              borderRadius: '16px',
              overflow: 'hidden',
              opacity: 0.85,
              margin: '0 auto 24px',
            }}
          >
            <ModalWalletIcon wallet={selectedWallet} size={80} iconUrl={iconUrl} />
          </div>
          <div role="alert">
          <div style={{ fontSize: '17px', fontWeight: 600, color: theme.colors.text, marginBottom: '8px' }}>
            <bdi dir="auto">{title}</bdi>
          </div>
          <div
            style={{
              fontSize: '13px',
              color: theme.colors.textSecondary,
              lineHeight: 1.6,
              maxWidth: '320px',
              margin: '0 auto 28px',
            }}
          >
            <bdi dir="auto">{body}</bdi>
          </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
            {site && (
              <a
                href={site}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '12px 28px',
                  borderRadius: '10px',
                  border: `1px solid ${theme.colors.border}`,
                  color: theme.colors.text,
                  textDecoration: 'none',
                  fontSize: '14px',
                  fontWeight: 600,
                  fontFamily: theme.fontFamily,
                }}
              >
                <bdi dir="auto">{t('aboutWallet', { wallet: name })}</bdi>
                <ExternalLinkIcon size={11} color={theme.colors.textSecondary} />
              </a>
            )}
            <button
              type="button"
              onClick={handleBackToList}
              style={{ ...ghostBtnStyle, fontSize: '13px' }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = theme.colors.surface;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
              }}
            >
              <bdi dir="auto">{t('chooseWallet')}</bdi>
            </button>
          </div>
        </div>
      </>
    );
  };

  const renderNotInstalledView = () => {
    if (!selectedWallet) return null;
    const iconUrl = resolveWalletIcon(selectedWallet.walletId, walletIcons, selectedWallet.icons?.sm);
    const installUrl = getWalletInstallUrl(selectedWallet);

    return (
      <>
        {renderSubHeader(handleBackToList)}

        <div style={{ padding: '16px 32px 36px', textAlign: 'center' }}>
          {/* Wallet icon with download badge */}
          <div style={{
            position: 'relative',
            width: '80px',
            height: '80px',
            margin: '0 auto 24px',
          }}>
            <div style={{
              width: '80px',
              height: '80px',
              borderRadius: '16px',
              overflow: 'hidden',
              opacity: 0.85,
            }}>
              <ModalWalletIcon wallet={selectedWallet} size={80} iconUrl={iconUrl} />
            </div>
            <div style={{
              position: 'absolute',
              bottom: '-4px',
              right: '-4px',
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              backgroundColor: theme.colors.warning,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: `3px solid ${theme.colors.background}`,
            }}>
              <DownloadIcon size={13} color="#FFFFFF" />
            </div>
          </div>

          <div role="alert">
          <div style={{
            fontSize: '17px',
            fontWeight: 600,
            color: theme.colors.text,
            marginBottom: '8px',
          }}>
            <bdi dir="auto">{t('walletNotFound', { wallet: selectedWallet.name })}</bdi>
          </div>

          <div style={{
            fontSize: '13px',
            color: theme.colors.textSecondary,
            lineHeight: 1.6,
            maxWidth: '300px',
            margin: '0 auto 28px',
          }}>
            <bdi dir="auto">{t('extensionMissing', { wallet: selectedWallet.name })}</bdi>
          </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
            {installUrl && (
              <a
                href={installUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '12px 28px',
                  border: 'none',
                  borderRadius: '10px',
                  backgroundColor: theme.colors.primary,
                  color: '#0B0F1A',
                  cursor: 'pointer',
                  fontSize: '14px',
                  fontWeight: 600,
                  fontFamily: theme.fontFamily,
                  textDecoration: 'none',
                  transition: 'all 150ms cubic-bezier(0.2, 0.8, 0.2, 1)',
                }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLElement).style.backgroundColor = theme.colors.primaryHover;
                  (e.currentTarget as HTMLElement).style.transform = 'translateY(-1px)';
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLElement).style.backgroundColor = theme.colors.primary;
                  (e.currentTarget as HTMLElement).style.transform = 'translateY(0)';
                }}
              >
                <DownloadIcon size={15} color="#0B0F1A" />
                <bdi dir="auto">{t('installWallet', { wallet: selectedWallet.name })}</bdi>
                <ExternalLinkIcon size={11} color="#0B0F1A" />
              </a>
            )}

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={handleRetry}
                style={{ ...ghostBtnStyle, fontSize: '13px' }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
              >
                <bdi dir="auto">{t('tryAgain')}</bdi>
              </button>
              <button
                type="button"
                onClick={handleBackToList}
                style={{ ...ghostBtnStyle, fontSize: '13px' }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.colors.surface; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
              >
                <bdi dir="auto">{t('allWallets')}</bdi>
              </button>
            </div>
          </div>
        </div>
      </>
    );
  };

  // ─── Render ────────────────────────────────────────────────────────

  return (
    <div
      lang={locale}
      dir={direction}
      className="pl-overlay"
      style={overlayStyle}
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('connectWallet')}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="pl-panel"
        style={panelStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Keyed by `displayedView` so a swap remounts this container and plays the
            `pl-view` entrance; while a view change is pending, the outgoing view
            wears `pl-view-exit` (fade + rise out) for a real cross-fade. The connect
            flow, hooks, and QR observer live at the component level, not inside these
            view renders, so this two-state display is visual-only. */}
        <div key={displayedView} className={viewExiting ? 'pl-view pl-view-exit' : 'pl-view'}>
          {displayedView === 'list' && renderListView()}
          {displayedView === 'wallet-guide' && renderWalletGuideView()}
          {displayedView === 'connecting' && renderConnectingView()}
          {displayedView === 'success' && renderSuccessView()}
          {displayedView === 'error' && renderErrorView()}
          {displayedView === 'network-mismatch' && renderNetworkMismatchView()}
          {displayedView === 'not-installed' && renderNotInstalledView()}
          {displayedView === 'unavailable' && renderUnavailableView()}
        </div>
      </div>

      <style>{`
        .pl-wallet-search::placeholder {
          color: var(--pl-placeholder-color);
          opacity: 1;
        }
        @keyframes partylayer-spin {
          to { transform: rotate(360deg); }
        }
        @keyframes pl-panel-enter {
          from { opacity: 0; transform: scale(0.95) translateY(8px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes pl-success-pop {
          0% { transform: scale(0.9); opacity: 0; }
          50% { transform: scale(1.02); }
          100% { transform: scale(1); opacity: 1; }
        }

        /* Backdrop: ramp the dim + blur in (softer open) and back out on close. */
        @keyframes pl-backdrop-enter {
          from { opacity: 0; backdrop-filter: blur(0); -webkit-backdrop-filter: blur(0); }
          to { opacity: 1; backdrop-filter: blur(var(--pl-overlay-blur, 5px)); -webkit-backdrop-filter: blur(var(--pl-overlay-blur, 5px)); }
        }
        @keyframes pl-backdrop-exit {
          from { opacity: 1; backdrop-filter: blur(var(--pl-overlay-blur, 5px)); -webkit-backdrop-filter: blur(var(--pl-overlay-blur, 5px)); }
          to { opacity: 0; backdrop-filter: blur(0); -webkit-backdrop-filter: blur(0); }
        }
        /* Panel close mirrors the open (scale down + fade), so it feels symmetric. */
        @keyframes pl-panel-exit {
          from { opacity: 1; transform: scale(1) translateY(0); }
          to { opacity: 0; transform: scale(0.95) translateY(4px); }
        }

        /* View transition: a genuine cross-fade. The displayed view is tracked in
           state; on a view change the OUTGOING view gets .pl-view-exit (fade + rise
           out), then it is swapped and the incoming view plays .pl-view (enter). The
           connect flow / hooks / QR observer live at component level, never inside
           the keyed view, so this is visual-only. */
        @keyframes pl-view-enter {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes pl-view-exit {
          from { opacity: 1; transform: translateY(0); }
          to { opacity: 0; transform: translateY(-6px); }
        }
        /* Fills the flex-column panel and is itself a flex column, so the view's
           body can flex + scroll while its header/footer stay pinned. */
        .pl-view {
          animation: pl-view-enter 220ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
          display: flex;
          flex-direction: column;
          flex: 1 1 auto;
          min-height: 0;
        }
        .pl-view-exit { animation: pl-view-exit 120ms cubic-bezier(0.4, 0, 1, 1) both; }

        /* Wallet list: staggered fade + rise per row (delay set inline, capped). */
        @keyframes pl-list-item-enter {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .pl-stagger-item {
          animation: pl-list-item-enter 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
          animation-delay: var(--pl-stagger-delay, 0ms);
        }

        /* Wallet row micro-interactions: icon scale + arrow nudge on hover, and a
           tactile press scale. (Row translateY/shadow on hover stays in JS.) */
        .pl-wallet-row-icon, .pl-wallet-row-arrow {
          display: inline-flex;
          transition: transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
        }
        .pl-wallet-row:hover .pl-wallet-row-icon { transform: scale(1.04); }
        .pl-wallet-row:hover .pl-wallet-row-arrow { transform: translateX(3px); }
        /* !important so the press scale beats the inline translateY the JS hover
           handlers set on the row (otherwise the inline transform would win). */
        .pl-wallet-row:active { transform: translateY(0) scale(0.985) !important; }

        /* Keep footer text at its readable theme contrast, including on hover. */
        .pl-attribution:hover { text-decoration: underline; }

        /* Connecting: a soft, diffuse breathing halo behind the wallet icon. The
           element is a large blurred radial gradient (see the inline style); this
           keyframe breathes its scale + opacity between the theme-aware peak
           (--pl-glow-peak, lower in dark mode) and a 0.4x floor, so it stays gently
           present at the trough (never fully vanishing) while still never dominating. */
        @keyframes pl-pulse-ring {
          0%, 100% { transform: scale(0.94); opacity: calc(var(--pl-glow-peak, 0.18) * 0.4); }
          50%      { transform: scale(1.08); opacity: var(--pl-glow-peak, 0.18); }
        }
        .pl-pulse-ring { animation: pl-pulse-ring 2.4s cubic-bezier(0.4, 0, 0.6, 1) infinite; }

        /* Success: the badge pops, then the checkmark stroke draws in. */
        @keyframes pl-badge-pop {
          0%   { transform: scale(0); }
          60%  { transform: scale(1.12); }
          100% { transform: scale(1); }
        }
        .pl-badge-pop { animation: pl-badge-pop 360ms cubic-bezier(0.34, 1.3, 0.64, 1) 140ms both; }
        @keyframes pl-check-draw { to { stroke-dashoffset: 0; } }
        .pl-check-draw {
          stroke-dasharray: 26;
          stroke-dashoffset: 26;
          animation: pl-check-draw 380ms cubic-bezier(0.65, 0, 0.35, 1) 340ms forwards;
        }

        /* Accessibility: when the user prefers reduced motion, drop the non-essential
           motion (view slide, stagger, pulse, draw, panel/backdrop entrance) so the
           UI settles instantly. The spinner is kept (it conveys progress). */
        @media (prefers-reduced-motion: reduce) {
          .pl-view, .pl-view-exit, .pl-stagger-item, .pl-pulse-ring, .pl-badge-pop,
          .pl-check-draw, .pl-overlay, .pl-panel, .pl-success-anim {
            animation: none !important;
            transition: none !important;
          }
          .pl-wallet-row-icon, .pl-wallet-row-arrow { transition: none !important; }
          .pl-check-draw { stroke-dashoffset: 0 !important; }
          /* The decorative connecting halo is purely motion; hide it entirely. */
          .pl-pulse-ring { opacity: 0 !important; }
        }
        /* Hide Console SDK's injected QR/connector modal, we extract its
           content and render in our own modal. Using off-screen positioning
           instead of display:none so the SDK can fully render its DOM
           (QR SVG, connector buttons) before we extract them. */
        #${SDK_QR_CONTAINER_ID} {
          opacity: 0 !important;
          pointer-events: none !important;
          position: fixed !important;
          top: -9999px !important;
          left: -9999px !important;
        }
      `}</style>
    </div>
  );
}
