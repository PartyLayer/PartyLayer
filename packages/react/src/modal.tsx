'use client';

/**
 * WalletModal: the wallet picker and connect flow for Canton dApps.
 *
 *   - One flow, many transports: extension, extension + mobile, QR pairing,
 *     hosted popup, each with honest copy about where the connection happens.
 *   - A centred panel on wide screens and a bottom sheet on narrow ones, chosen
 *     by CSS. Motion follows `prefers-reduced-motion` and the theme's `motion`.
 *   - The last wallet used on this network is offered first.
 *   - Styling reads scoped `--pl-*` variables (see ui-styles.ts), so hover,
 *     press and keyboard focus share one stylesheet.
 *
 * Uses the public hooks (useWallets, useConnect) under the hood.
 */

import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, useId } from 'react';
import { useWallets, useConnect } from './hooks';
import { useTheme } from './theme';
import { useLocale, type Translate } from './localization';
import { useDialogFocus } from './dialog-focus';
import { usePartyLayerContext } from './context';
import { useWalletIcons, useWalletOrder, useAttribution, resolveWalletIcon } from './kit';
import type { WalletInfo } from '@partylayer/sdk';
import { isCip0103Native } from '@partylayer/sdk';
import type { WalletIconMap } from './kit';
import { Icon, type IconName } from './icons';
import { BASE_CSS, BASE_STYLE_ID, themeVars, rootClass, prefersReducedMotion, isSheetLayout, useStyles } from './ui-styles';
import { modalCss, MODAL_STYLE_ID } from './modal-styles';
import { readLastWallet, writeLastWallet, pickLastWallet, type LastWallet } from './last-wallet';
import { copyableDeepLink, deepLinkTarget, openSameTab } from './deep-link';
import { dotQrSvg } from './qr-dots';
import { WALLETCONNECT_SETUP_DOCS_URL } from '@partylayer/core';
import { DEFAULT_CONNECT_LAYOUT, isDevelopmentBuild, layoutClass, type ConnectLayout, type WalletConnectSetupStatus } from './connect-layout';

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
   * Default: false. Set true to show it. The CIP-0103 compliance note is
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
  /**
   * Remember the wallet of the last successful connection in `localStorage`
   * (key `partylayer:last-wallet:v1`: the wallet id and network only) and list
   * it first, marked "Last used", while it is still listed on that network.
   * Default: true (or PartyLayerKit's `rememberLastWallet`).
   */
  rememberLastWallet?: boolean;
  /**
   * `'compact'` (default, or PartyLayerKit's `layout`): one column with large
   * wallet cards. `'wide'`: on desktop, the grouped wallet list beside a
   * contextual pane (an explainer, the QR code, connecting and error states).
   * Both become a bottom sheet on phones.
   */
  layout?: ConnectLayout;
  /** The app's name for the brand header (default: PartyLayerKit's `appName`). */
  appName?: string;
  /** URL of the app's icon for the brand header. */
  appIcon?: string;
  /**
   * Development builds only: the result of `getWalletConnectSetup()`. When it
   * says `needs-setup`, the list ends with a "WalletConnect: setup needed" row
   * that links to the project dashboard. Ignored in production and test builds.
   * PartyLayerKit passes it for the default catalog.
   */
  walletConnectSetup?: WalletConnectSetupStatus | null;
}

type ModalView = 'list' | 'connecting' | 'success' | 'error' | 'not-installed' | 'unavailable' | 'network-mismatch' | 'wallet-guide' | 'get-wallet';

/**
 * Sub-view for the connecting state when a wallet supports dual transport
 * (extension + mobile).
 */
type ConnectPhase =
  | 'default'           // Standard connecting (non-dual-transport wallets)
  | 'extension'         // Waiting for extension approval
  | 'extension-timeout' // Extension timed out, offer retry + mobile fallback
  | 'qr';              // Showing QR code for mobile wallet scanning

/** Timeout for extension connection before showing fallback (ms) */
const EXTENSION_TIMEOUT_MS = 15_000;
/**
 * The connecting view appears only once an attempt has run this long. A wallet
 * that answers sooner goes straight to its outcome, with no flash of a spinner.
 */
const CONNECTING_DELAY_MS = 150;
/** After this long without an answer, a hint says where the request may be. */
const STALL_HINT_MS = 8_000;
/** How long "Link copied" / "Couldn't copy" stays on the button. */
const COPY_FEEDBACK_MS = 1_500;

/** ID of the DOM element injected by Console SDK for QR code display */
const SDK_QR_CONTAINER_ID = 'console-wallet-connect-placeholder';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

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

/**
 * Search: a substring, or the query's letters in order ("lmn" finds "Lumen"),
 * case- and space-insensitive.
 */
function fuzzyMatch(query: string, text: string): boolean {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const t = text.toLowerCase().replace(/\s+/g, '');
  if (!q || t.includes(q)) return true;
  let i = 0;
  for (const ch of t) if (ch === q[i] && ++i === q.length) return true;
  return false;
}

/** Normalize a wallet id for order matching (case-insensitive, strip cip0103: prefix). */
function normalizeWalletId(id: string): string {
  return id.replace(/^cip0103:/, '').toLowerCase();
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

/**
 * Order one section: the app's `walletOrder` first, then wallets that announced
 * themselves in this browser (`metadata.announced`, set passively by discovery,
 * never by probing here), then registry order. Stable; returns a new array.
 */
function orderSection(items: readonly WalletInfo[], order: readonly string[] | undefined): WalletInfo[] {
  const normalized = (order ?? []).map(normalizeWalletId);
  const key = (w: WalletInfo) => {
    const i = normalized.indexOf(normalizeWalletId(String(w.walletId)));
    if (i !== -1) return i;
    return normalized.length + (w.metadata?.announced === 'true' ? 0 : 1);
  };
  return [...items].sort((a, b) => key(a) - key(b));
}

/** The parts of the `qrcode` module the modal uses (`create` is absent in some test doubles). */
interface QrModule {
  toString: (text: string, options: object) => Promise<string>;
  create?: (text: string, options: object) => { modules: { size: number; data: ArrayLike<number | boolean> } };
}

// ─── Small pieces ────────────────────────────────────────────────────────────

/**
 * The PartyLayer wordless mark: a brand-yellow gradient rounded square with the
 * ring + dot motif. Self-contained inline SVG (no external asset).
 */
/**
 * The PartyLayer mark, drawn from the logo's own geometry (289x287 artboard):
 * a gold squircle, a ring whose inside sweeps from clear to black (a conic
 * gradient, which SVG cannot draw, so this is HTML), and a black centre. All
 * sizes are fractions of the artboard, so it stays true at any size.
 */
function PartyLayerMark({ size = 16 }: { size?: number }) {
  return (
    <span aria-hidden="true" style={{
      display: 'grid', placeItems: 'center', flexShrink: 0, width: size, height: size,
      borderRadius: '24.2%', background: 'linear-gradient(#F6C400, #E6B800 75%, #C99700)',
    }}>
      <span style={{
        display: 'grid', placeItems: 'center', width: '64%', height: '62.4%', borderRadius: '50%',
        background: 'conic-gradient(from 137.7deg, rgba(255,255,255,0), #000 359.5deg, rgba(255,255,255,0))',
        boxShadow: `inset 0 0 0 ${(size * 20) / 289}px #0F0F0F`,
      }}>
        <span style={{ width: '38%', height: '40%', borderRadius: '50%', background: '#000' }} />
      </span>
    </span>
  );
}

/**
 * A wallet's logo, or a neutral letter-free glyph when the asset is missing or
 * does not decode (`onError` also fires for an HTML soft-404). Never initials.
 */
function WalletGlyph({ wallet, size, iconUrl }: { wallet: WalletInfo; size: number; iconUrl: string | null }) {
  const [imgError, setImgError] = useState(false);
  const style = {
    width: `${size}px`,
    height: `${size}px`,
    ['--pl-wicon-r' as string]: size >= 64 ? 'var(--pl-radius-lg)' : size >= 40 ? 'max(0px, calc(var(--pl-radius-lg) - 2px))' : 'var(--pl-radius-sm)',
  } as React.CSSProperties;
  if (iconUrl && !imgError) {
    // contain, not cover: show the whole mark rather than crop a non-square logo.
    return <img className="pl-wicon" src={iconUrl} alt={wallet.name} decoding="async" onError={() => setImgError(true)} style={style} />;
  }
  return <div className="pl-wicon pl-wicon-fb" role="img" aria-label={wallet.name} style={style} />;
}

/** Where "Learn More" in the wallet explainer leads. */
const LEARN_MORE_URL = 'https://partylayer.xyz/docs/wallets';

/**
 * The explainer's icons: drawn on a 24px grid with a 1.75px round stroke, in
 * the theme's accent (see `.pl-point-icon`).
 */
const EDU_ICONS = {
  party: <><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="8.5" cy="10.75" r="2" /><path d="M5.6 15.6c.7-1.3 1.7-1.9 2.9-1.9s2.2.6 2.9 1.9M14 10h4M14 13.5h2.75" /></>,
  approve: <><path d="M12 3.25 19 6v5.1c0 4.3-2.9 7.75-7 9.65-4.1-1.9-7-5.35-7-9.65V6z" /><path d="m8.9 12.1 2.2 2.2 4.1-4.4" /></>,
  privacy: <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.25v2.75" /></>,
};

function EduIcon({ name }: { name: keyof typeof EDU_ICONS }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{EDU_ICONS[name]}</svg>
  );
}

/** A status mark on the corner of the 72px wallet icon (success, error, timeout, install). */
function Mark({ icon, color, big }: { icon: IconName | 'check'; color: string; big?: boolean }) {
  return (
    <span className={`pl-mark ${big ? 'pl-pop-lg' : 'pl-pop'}`} style={{ background: color, width: big ? 28 : 26, height: big ? 28 : 26 }}>
      {icon === 'check' && big ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path className="pl-check" d="M5 12.5l4.5 4.5L19 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : <Icon name={icon} size={12} width={2.6} />}
    </span>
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
  rememberLastWallet: propRemember,
  layout: propLayout,
  appName: propAppName,
  appIcon: propAppIcon,
  walletConnectSetup: propWalletConnectSetup,
}: WalletModalProps) {
  useStyles(BASE_STYLE_ID, BASE_CSS);
  useStyles(MODAL_STYLE_ID, modalCss);
  const { wallets, isLoading, error: listError, refetch: refetchWallets } = useWallets();
  const { connect, error, reset: resetConnect } = useConnect();
  // The modal also renders in isolated tests and custom hosts without a
  // provider; warming is skipped there.
  let client: unknown = null;
  let network: string | undefined;
  try {
    const context = usePartyLayerContext();
    client = context.client;
    network = context.network;
  } catch { /* no provider */ }
  const qrColorRef = useRef('#000000');
  const clientRef = useRef(client);
  clientRef.current = client;
  const theme = useTheme();
  qrColorRef.current = theme.colors.qrForeground ?? '#000000';
  const { t, locale, direction } = useLocale();
  const titleId = `${useId()}-title`;

  let contextIcons: WalletIconMap = {};
  try { contextIcons = useWalletIcons(); } catch { /* no Kit context */ }
  const walletIcons: WalletIconMap = { ...contextIcons, ...propIcons };

  let contextWalletOrder: readonly string[] | undefined;
  try { contextWalletOrder = useWalletOrder(); } catch { /* no Kit context */ }
  const walletOrder = propWalletOrder ?? contextWalletOrder;

  let contextAttribution: ReturnType<typeof useAttribution> | null;
  try { contextAttribution = useAttribution(); } catch { /* no Kit context */ }
  const showAttribution = propShowAttribution ?? contextAttribution?.showAttribution ?? false;
  const disclaimer = propDisclaimer ?? contextAttribution?.disclaimer;
  const remember = propRemember ?? contextAttribution?.rememberLastWallet ?? true;
  const layout = propLayout ?? contextAttribution?.layout ?? DEFAULT_CONNECT_LAYOUT;
  const wide = layout === 'wide';
  // The base look (no layout class) has none of the new chrome.
  const styled = layout === 'wide' || layout === 'compact';
  const appName = propAppName ?? contextAttribution?.appName;
  const appIcon = propAppIcon ?? contextAttribution?.appIcon;
  // Development builds only: never in production or under NODE_ENV=test.
  const setupCheck = isDevelopmentBuild() ? (propWalletConnectSetup ?? contextAttribution?.walletConnectSetup ?? null) : null;
  const walletConnectSetup = setupCheck && setupCheck.status === 'needs-setup' ? setupCheck : null;

  const [view, setView] = useState<ModalView>('list');
  // `view` is the logical state the connect flow drives. `displayedView` is what is
  // actually rendered; on a view change we play an exit on the old displayed view,
  // then swap. Display-only: the connect logic reads `view`.
  const [displayedView, setDisplayedView] = useState<ModalView>('list');
  const [viewExiting, setViewExiting] = useState(false);
  const [selectedWallet, setSelectedWallet] = useState<WalletInfo | null>(null);
  const [mismatchInfo, setMismatchInfo] = useState<{ expected: string; actual: string } | null>(null);
  const [closing, setClosing] = useState(false);
  const [connectError, setConnectError] = useState<Error | null>(null);
  const [walletQuery, setWalletQuery] = useState('');
  const [lastWallet, setLastWallet] = useState<LastWallet | null>(null);
  const [stalled, setStalled] = useState(false);
  const [linkCopy, setLinkCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [installReturn, setInstallReturn] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [offline, setOffline] = useState(false);

  // Dual-transport connect state
  const [connectPhase, setConnectPhase] = useState<ConnectPhase>('default');
  const [qrSvgHtml, setQrSvgHtml] = useState<string | null>(null);
  const [deepLinkUrl, setDeepLinkUrl] = useState<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const morphRef = useRef<HTMLDivElement>(null);
  const attemptRef = useRef(0);
  // True while the running attempt is a dual wallet's non-extension fallback
  // (preferInstalled: false), so a second "not installed" ends on the install
  // view instead of falling back again.
  const mobileAttemptRef = useRef(false);
  const switchToMobileRef = useRef<() => void>(() => {});
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((text: string) => {
    // A repeated message must still be announced: vary it invisibly.
    setAnnounce((previous) => (previous === text ? `${text}\u00A0` : text));
  }, []);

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
      setAnnounce('');
      // Storage is read here, never during render, so server and client agree.
      setLastWallet(remember ? readLastWallet() : null);
    }
    return invalidateAttempt;
  }, [isOpen, invalidateAttempt, resetConnect, remember]);

  useEffect(() => () => { if (copyTimerRef.current) clearTimeout(copyTimerRef.current); }, []);

  // Offline: say so instead of a generic failure, and reload the list by itself
  // once the browser is back online (a connection is never retried by itself:
  // the wallet's window must open inside the user's click).
  const listErrorRef = useRef(false);
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const update = () => setOffline(navigator.onLine === false);
    const back = () => {
      update();
      if (listErrorRef.current) void refetchWallets?.();
    };
    update();
    window.addEventListener('online', back);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', back); window.removeEventListener('offline', update); };
  }, [isOpen, refetchWallets]);

  // Opening the picker warms connect plans so the first click on a popup wallet
  // reaches window.open synchronously, inside the user gesture.
  useEffect(() => {
    if (isOpen) prewarmClient(client);
  }, [isOpen, client]);

  // Swap the displayed view: exit the current one, then show the new one.
  // Entering "connecting" from the list waits CONNECTING_DELAY_MS first: an
  // attempt that settles sooner replaces `view` before the timer fires, the
  // cleanup cancels it, and the outcome shows with no spinner flash.
  //
  // Robust to rapid sequences: a change during a pending exit cancels the timer
  // and this effect re-evaluates against the latest view. The view===displayedView
  // branch clears a stale `viewExiting`, so an A -> B -> A bounce never parks the
  // container at opacity 0.
  useEffect(() => {
    if (closing) return;
    if (view === displayedView) {
      setViewExiting(false);
      return;
    }
    const delay = view === 'connecting' && displayedView === 'list' ? CONNECTING_DELAY_MS : 0;
    const swap = () => {
      setDisplayedView(view);
      setViewExiting(false);
    };
    const reduce = prefersReducedMotion(theme);
    if (reduce && delay === 0) {
      swap();
      return;
    }
    let timer = setTimeout(() => {
      if (reduce) { swap(); return; }
      setViewExiting(true);
      timer = setTimeout(swap, 120); // must match the pl-view-exit duration
    }, delay);
    return () => clearTimeout(timer);
  }, [view, displayedView, closing, theme]);

  // Height morph between views (not on first paint, not on search filtering,
  // not under reduced motion). The overflow clip is removed afterwards so focus
  // rings are never cut off.
  const lastHeightRef = useRef(0);
  useIsoLayoutEffect(() => {
    const el = morphRef.current;
    if (!el) { lastHeightRef.current = 0; return; }
    const previous = lastHeightRef.current;
    el.style.height = '';
    const next = el.getBoundingClientRect().height;
    lastHeightRef.current = next;
    if (!previous || !next || Math.abs(previous - next) < 2 || prefersReducedMotion(theme)) return;
    el.style.height = `${previous}px`;
    el.style.overflow = 'hidden';
    void el.offsetHeight;
    el.style.height = `${next}px`;
    const done = () => { el.style.height = ''; el.style.overflow = ''; };
    const timer = setTimeout(done, 220);
    return () => { clearTimeout(timer); done(); };
  }, [displayedView]);
  useEffect(() => {
    const el = morphRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Track in-view growth (a QR arriving) so the next morph starts from the real height.
    const observer = new ResizeObserver(() => {
      if (!el.style.height) lastHeightRef.current = el.getBoundingClientRect().height;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isOpen, closing]);

  // After STALL_HINT_MS in a waiting phase, say where the request may be.
  useEffect(() => {
    setStalled(false);
    if (view !== 'connecting' || (connectPhase !== 'default' && connectPhase !== 'extension') || !selectedWallet) return;
    const popup = selectedWallet.metadata?.transport === 'popup';
    const text = popup ? t('stillWaitingPopup', { wallet: selectedWallet.name }) : t('stillWaitingDesktop');
    const timer = setTimeout(() => { setStalled(true); say(text); }, STALL_HINT_MS);
    return () => clearTimeout(timer);
  }, [view, connectPhase, selectedWallet, t, say]);

  // Returning to the tab on the install view (the user went to install it):
  // suggest Try Again. Never retries by itself: no probe, no surprise popup.
  useEffect(() => {
    setInstallReturn(false);
    if (view !== 'not-installed' || typeof document === 'undefined') return;
    const onVisible = () => { if (document.visibilityState === 'visible') setInstallReturn(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [view]);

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
          // with a LIVE attempt (preferInstalled: false).
          switchToMobileRef.current();
          return;
        } else if (action === 'install' || action === 'extensionThenFallback') {
          setView('not-installed');
        } else {
          // deeplink / pairing / unavailable: never an extension.
          setView('unavailable');
        }
      } else if (code === 'NETWORK_MISMATCH'
        && typeof (error as { expected?: unknown }).expected === 'string'
        && typeof (error as { actual?: unknown }).actual === 'string') {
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
    // The exit animation's length, read now: the sheet slides out for longer.
    const ms = prefersReducedMotion(theme) ? 120 : isSheetLayout() ? 200 : 150;
    closeTimeoutRef.current = setTimeout(() => {
      setClosing(false);
      onClose();
    }, ms);
  }, [onClose, resetConnect, invalidateAttempt, theme]);

  // Initial focus: the search on a fine pointer (a touch keyboard would cover
  // the list), else the first wallet, else the first control.
  // While the list is still loading, hold focus on the panel and move it to the
  // list once it arrives (below), instead of parking it on Close.
  const loadingRef = useRef(isLoading);
  loadingRef.current = isLoading;
  const initialFocus = useCallback((panel: HTMLElement) => {
    const fine = typeof window.matchMedia !== 'function' || window.matchMedia('(pointer: fine)').matches;
    return (fine ? panel.querySelector<HTMLElement>('.pl-search input') : null) ?? panel.querySelector<HTMLElement>('.pl-row')
      ?? (loadingRef.current ? panel : null);
  }, []);
  useDialogFocus(modalRef, isOpen || closing, displayedView, handleClose, initialFocus);
  useEffect(() => {
    const panel = modalRef.current;
    if (!isOpen || isLoading || !panel || document.activeElement !== panel) return;
    initialFocus(panel)?.focus();
  }, [isOpen, isLoading, wallets.length, initialFocus]);

  /**
   * Watch for the Console SDK's QR DOM injection; when it appears, take its SVG
   * and its allowlisted deep link into our own QR view.
   */
  const startQrObserver = useCallback(() => {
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
   * Receives a pairing URI from the adapter (a WalletConnect `wc:` URI), renders
   * it as a QR, and keeps the raw URI as the deep link and copy target.
   */
  const handleDisplayUri = useCallback(async (uri: string, attempt: number) => {
    if (attempt !== attemptRef.current) return;
    // This callback is the WalletConnect pairing path, never an arbitrary browser URL.
    if (!uri.startsWith('wc:') || uri.length > 8192) return;
    setDeepLinkUrl(uri);
    setConnectPhase('qr');
    try {
      const QRCode = (await import('qrcode')) as unknown as QrModule;
      // Some module doubles throw on a missing export: read `create` defensively.
      let create: QrModule['create'];
      try { create = QRCode.create; } catch { create = undefined; }
      const svg = styled && typeof create === 'function'
        ? dotQrSvg(create(uri, { errorCorrectionLevel: 'Q' }).modules, qrColorRef.current)
        : await QRCode.toString(uri, { type: 'svg', margin: 1, width: 240 });
      if (attempt === attemptRef.current) setQrSvgHtml(svg);
    } catch {
      // Keep the "Generating QR code..." spinner; the deep-link still works.
    }
  }, [styled]);

  // Notify the host at once; only the close waits for the success animation.
  const finishConnected = useCallback((session: { sessionId: string; network?: unknown; networkMismatch?: { expected: string; actual: string } | null }, attempt: number, wallet: WalletInfo) => {
    if (session.networkMismatch) {
      setMismatchInfo(session.networkMismatch);
      setView('network-mismatch');
      return;
    }
    setView('success');
    if (remember) writeLastWallet(String(wallet.walletId), typeof session.network === 'string' ? session.network : network);
    onConnect?.(session.sessionId);
    if (attempt !== attemptRef.current) return;
    successTimeoutRef.current = setTimeout(() => {
      if (attempt !== attemptRef.current) return;
      onClose();
    }, prefersReducedMotion(theme) ? 600 : 800);
  }, [onConnect, onClose, remember, network, theme]);

  const handleWalletClick = useCallback(async (wallet: WalletInfo) => {
    invalidateAttempt();
    mobileAttemptRef.current = false;
    const attempt = attemptRef.current;
    setSelectedWallet(wallet);
    setConnectError(null);
    setView('connecting');
    setQrSvgHtml(null);
    setDeepLinkUrl(null);
    setLinkCopy('idle');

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
      startQrObserver();
      timeoutRef.current = setTimeout(() => {
        setConnectPhase((current) => (current === 'extension' ? 'extension-timeout' : current));
      }, EXTENSION_TIMEOUT_MS);
    } else {
      setConnectPhase('default');
      // QR-only / remote-signer wallets: render the pairing URI in-modal.
      connectOptions.onDisplayUri = uri => { void handleDisplayUri(uri, attempt); };
    }

    const session = await connect(connectOptions);

    if (attempt !== attemptRef.current) return;

    cleanupConnectResources();

    if (session) {
      finishConnected(session, attempt, wallet);
    }
    // A null session means the hook's error state routes to the right view
    // (see the effect above).
  }, [connect, finishConnected, startQrObserver, cleanupConnectResources, handleDisplayUri, invalidateAttempt]);

  const handleRetry = useCallback(() => {
    if (selectedWallet) {
      resetConnect();
      handleWalletClick(selectedWallet);
    }
  }, [selectedWallet, handleWalletClick, resetConnect]);

  const handleSwitchToMobile = useCallback(() => {
    if (!selectedWallet) return;
    // Cancel the current connect and restart on the QR flow.
    invalidateAttempt();
    const attempt = attemptRef.current;
    mobileAttemptRef.current = true;
    resetConnect();
    setView('connecting');
    setConnectPhase('qr');
    setConnectError(null);
    setLinkCopy('idle');

    startQrObserver();

    (async () => {
      const session = await connect({
        walletId: selectedWallet.walletId,
        preferInstalled: false,
        onDisplayUri: uri => { void handleDisplayUri(uri, attempt); },
      });

      if (attempt !== attemptRef.current) return;

      cleanupConnectResources();

      if (session) finishConnected(session, attempt, selectedWallet);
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

  const handleCopyLink = useCallback(async () => {
    const link = deepLinkUrl;
    if (!copyableDeepLink(link)) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(link);
      ok = true;
    } catch {
      /* Clipboard denied or unavailable (insecure context, iframe policy). */
    }
    setLinkCopy(ok ? 'copied' : 'failed');
    say(t(ok ? 'linkCopied' : 'copyFailed'));
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setLinkCopy('idle'), COPY_FEEDBACK_MS);
  }, [deepLinkUrl, say, t]);

  const vars = useMemo(() => ({
    ...themeVars(theme),
    // The connecting halo's peak opacity: softer on dark backgrounds.
    '--pl-glow-peak': theme.mode === 'dark' ? '0.12' : '0.20',
  }) as React.CSSProperties, [theme]);

  listErrorRef.current = wallets.length === 0 && !!listError;
  if (!isOpen && !closing) return null;

  // Split into sections, then order within each section; the last-used wallet
  // (when still listed on this network) is lifted out and shown first.
  const query = walletQuery.trim().toLowerCase();
  const lastUsed = remember && !query ? pickLastWallet(wallets, lastWallet, network) : null;
  const nativeWallets = orderSection(wallets.filter(isNativeWallet), walletOrder);
  const registryWallets = orderSection(wallets.filter((w) => !isNativeWallet(w)), walletOrder);
  const showSearch = wallets.length > 6;
  const matchesQuery = (w: WalletInfo) => w !== lastUsed && (!query || fuzzyMatch(query, w.name) || fuzzyMatch(query, String(w.walletId)));
  // Exactly one wallet found in this browser: it gets the primary emphasis.
  const detectedCount = wallets.filter((w) => w.metadata?.announced === 'true').length;
  const nativeShown = nativeWallets.filter(matchesQuery);
  const registryShown = registryWallets.filter(matchesQuery);
  const noMatches = query.length > 0 && nativeShown.length === 0 && registryShown.length === 0;
  const connectingNow = view === 'connecting';

  // One polite region for everything that is not focused: loading, search
  // results, copy feedback, the stall hint. Errors use role="alert" in their view.
  const liveText = displayedView === 'list' && isLoading ? t('loadingWallets')
    : displayedView === 'list' && noMatches ? t('noMatches', { query: walletQuery.trim() })
    : announce;

  const iconFor = (wallet: WalletInfo) => resolveWalletIcon(wallet.walletId, walletIcons, wallet.icons?.sm);

  // ─── Shared chrome ────────────────────────────────────────────────

  const closeButton = (
    <button type="button" className="pl-icon-btn pl-close" onClick={handleClose} aria-label={t('close')}>
      <Icon name="close" />
    </button>
  );

  const subHeader = (back: (() => void) | null) => (
    <div className="pl-hdr">
      {back ? (
        <button type="button" className="pl-icon-btn pl-back" onClick={back} aria-label={t('back')}>
          <span className="pl-flip"><Icon name="chevL" /></span>
        </button>
      ) : <span />}
      {closeButton}
    </div>
  );

  // The list's title labels the dialog; every view's heading takes focus when
  // the view appears, so its title is announced.
  const heading = (text: string, className = 'pl-status', focusTarget = true) => (
    <h2 id={displayedView === 'list' && className === 'pl-title' ? titleId : undefined} className={className} tabIndex={-1}
      data-pl-heading={focusTarget ? '' : undefined}>
      <bdi dir="auto">{text}</bdi>
    </h2>
  );

  /**
   * The stage of every wallet state: the wallet's logo, an optional progress ring
   * and halo, an optional corner mark. In the compact and wide layouts the ring is
   * an orbit (a ring and a travelling dot, PartyLayer's mark) that spins while
   * waiting and takes the outcome's tone otherwise.
   */
  type Tone = 'active' | 'success' | 'error' | 'warning' | 'neutral';
  const spot = (wallet: WalletInfo, options: { ring?: boolean; dim?: boolean; shake?: boolean; mark?: React.ReactNode; tone?: Tone } = {}) => styled ? (
    <div className="pl-stage" data-tone={options.ring ? 'active' : options.tone ?? 'neutral'}>
      {/* A ring that follows the logo's rounded square; while waiting, a light
          sweeps around it (a rotating conic gradient under a ring mask). */}
      <span className="pl-trace" aria-hidden="true"><i /></span>
      <span className={`pl-stage-icon${options.dim ? ' pl-dim' : ''}${options.shake ? ' pl-shake' : ''}`}>
        <WalletGlyph wallet={wallet} size={80} iconUrl={iconFor(wallet)} />
      </span>
      {options.mark}
    </div>
  ) : (
    <div className="pl-spot">
      {options.ring && <div className="pl-halo" aria-hidden="true" />}
      <span className={`${options.dim ? 'pl-dim' : ''}${options.shake ? ' pl-shake' : ''}`} style={{ display: 'inline-flex' }}>
        <WalletGlyph wallet={wallet} size={72} iconUrl={iconFor(wallet)} />
      </span>
      {options.ring && (
        <svg className="pl-ring" viewBox="0 0 88 88" aria-hidden="true">
          <rect className="pl-ring-track" x="2" y="2" width="84" height="84" rx="18" />
          <rect className="pl-ring-arc" x="2" y="2" width="84" height="84" rx="18" />
        </svg>
      )}
      {options.mark}
    </div>
  );

  const explainers = (wallet: WalletInfo) => (
    <>
      {isNativeWallet(wallet) && (
        <p className="pl-explain">
          <span className="pl-badge pl-badge-native">CIP-0103</span>
          <bdi dir="auto">{t('cip0103Explainer')}</bdi>
        </p>
      )}
      {wallet.metadata?.beta === 'true' && (
        <p className="pl-explain">
          <span className="pl-badge pl-badge-beta"><bdi dir="auto">{t('beta')}</bdi></span>
          <bdi dir="auto">{t('betaExplainer')}</bdi>
        </p>
      )}
    </>
  );

  // ─── List ──────────────────────────────────────────────────────────

  const renderRow = (wallet: WalletInfo, index: number, isLast = false) => {
    const native = isNativeWallet(wallet);
    const detected = wallet.metadata?.announced === 'true';
    // In the wide layout the wallet shown in the side pane stays marked in the list.
    const current = wide && view !== 'list' && selectedWallet?.walletId === wallet.walletId;
    return (
      <button
        type="button"
        key={String(wallet.walletId)}
        className="pl-row"
        data-native={native ? '' : undefined}
        data-current={current ? '' : undefined}
        data-emphasis={styled && detected && detectedCount === 1 ? '' : undefined}
        aria-current={current || undefined}
        onClick={() => handleWalletClick(wallet)}
        disabled={connectingNow}
        style={{ ['--pl-stagger' as string]: `${Math.min(index, 8) * 40}ms` }}
      >
        <span className="pl-row-icon" aria-hidden="true">
          <WalletGlyph wallet={wallet} size={styled ? (wide ? 36 : 44) : 40} iconUrl={iconFor(wallet)} />
        </span>
        <span className="pl-row-main">
          <span className="pl-row-name">
            <span>{wallet.name}</span>
            {native && (
              <span className="pl-badge pl-badge-native"
                title={wallet.cip0103?.evidence ? t('cip0103Evidence', { evidence: wallet.cip0103.evidence }) : t('cip0103Native')}>
                CIP-0103
              </span>
            )}
            {wallet.metadata?.beta === 'true' && <span className="pl-badge pl-badge-beta" title={t('betaExplainer')}><bdi dir="auto">{t('beta')}</bdi></span>}
            {!styled && detected && <span className="pl-badge pl-badge-detected"><bdi dir="auto">{t('detected')}</bdi></span>}
            {!styled && isLast && <span className="pl-badge pl-badge-last"><bdi dir="auto">{t('lastUsed')}</bdi></span>}
          </span>
          <span className="pl-row-sub" style={{ display: 'block' }}><bdi dir="auto">{getWalletTransportLabel(wallet, t)}</bdi></span>
        </span>
        {/* The wide layout names the last-used wallet in its section header. */}
        {styled && ((isLast && !wide) || detected) && (
          <span className="pl-row-chips" data-detected-only={detected && !(isLast && !wide) ? '' : undefined}>
            {isLast && !wide && <span className="pl-status-chip pl-badge-last" data-kind="last"><bdi dir="auto">{t('lastUsed')}</bdi></span>}
            {detected && <span className="pl-status-chip" data-kind="detected" title={t('detectedExplainer')}><bdi dir="auto">{t('detected')}</bdi></span>}
          </span>
        )}
        <span className="pl-row-arrow" aria-hidden="true"><Icon name="chevR" /></span>
      </button>
    );
  };

  const sectionHeader = (title: string, count: number) => (
    <div className="pl-sec">
      <span><bdi dir="auto">{title}</bdi></span>
      <span>{count}</span>
    </div>
  );

  // The app's own logo, when it provides one. Without it the header shows the
  // app name alone rather than a stock glyph.
  const brandIcon = (size: number) => appIcon ? (
    <span className="pl-brand-icon" aria-hidden="true" style={{ width: size, height: size }}>
      <img src={appIcon} alt="" width={size} height={size} />
    </span>
  ) : null;

  /** Development builds only: WalletConnect is off because its project id or its package is missing. */
  const renderSetupRow = () => walletConnectSetup && !query && (
    <div className="pl-setup">
      <a className="pl-row pl-row-setup" href={walletConnectSetup.setupUrl} target="_blank" rel="noopener noreferrer"
        title={walletConnectSetup.message} aria-label={walletConnectSetup.issue === 'not-installed' ? undefined : t('wcSetupAria')}>
        <span className="pl-row-icon pl-setup-icon" aria-hidden="true"><Icon name="qr" size={20} /></span>
        <span className="pl-row-main">
          <span className="pl-row-name">
            <span>WalletConnect</span>
            <span className="pl-badge pl-badge-setup"><bdi dir="auto">{t('wcSetupBadge')}</bdi></span>
          </span>
          <span className="pl-row-sub" style={{ display: 'block' }}>
            <bdi dir="auto">{t(walletConnectSetup.issue === 'empty-project-id' ? 'wcSetupEmpty'
              : walletConnectSetup.issue === 'placeholder-project-id' ? 'wcSetupPlaceholder'
              : walletConnectSetup.issue === 'not-installed' ? 'wcSetupNotInstalled' : 'wcSetupNotConfigured')}</bdi>
          </span>
        </span>
        <span className="pl-dev-tag"><bdi dir="auto">{t('wcSetupDevOnly')}</bdi></span>
      </a>
      <a className="pl-link pl-setup-howto" href={WALLETCONNECT_SETUP_DOCS_URL} target="_blank" rel="noopener noreferrer">
        <bdi dir="auto">{t('wcSetupHowTo')}</bdi><Icon name="external" size={10} />
      </a>
    </div>
  );

  // Arrow keys move between wallets (Enter connects, as on any button).
  const onListKey = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = Array.from(modalRef.current?.querySelectorAll<HTMLElement>('.pl-row:not(:disabled)') ?? []);
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (index === -1) return;
    event.preventDefault();
    rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
  };

  const renderListView = () => {
    let index = 0;
    const nativeRows = nativeShown;
    const registryRows = registryShown;
    return (
      <>
        {styled && !wide ? (
          <>
            <div className="pl-hdr pl-hdr-end">{closeButton}</div>
            <div className="pl-brand">
              {brandIcon(52)}
              {appName && <span className="pl-brand-app"><bdi dir="auto">{appName}</bdi></span>}
              {heading(t('connectAWallet'), 'pl-title')}
            </div>
          </>
        ) : (
          <div className="pl-hdr">
            {wide ? (
              <div className="pl-brand-row">
                {brandIcon(28)}
                {heading(t('connectAWallet'), 'pl-title', displayedView === 'list')}
              </div>
            ) : heading(t('connectWallet'), 'pl-title')}
            {closeButton}
          </div>
        )}

        {showSearch && !isLoading && (
          <div className="pl-search">
            <Icon name="search" />
            <input
              type="text"
              value={walletQuery}
              onChange={(e) => setWalletQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowDown') return;
                e.preventDefault();
                modalRef.current?.querySelector<HTMLElement>('.pl-row:not(:disabled)')?.focus();
              }}
              placeholder={t('searchWallets')}
              aria-label={t('searchWallets')}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        )}

        <div className="pl-body" aria-busy={isLoading || undefined} onKeyDown={onListKey}>
          {isLoading ? (
            <div className="pl-list" aria-hidden="true">
              {[0, 1, 2].map((i) => <div key={i} className="pl-skel"><i /><b /></div>)}
            </div>
          ) : wallets.length === 0 && listError ? (
            <div role="alert" className="pl-empty">
              <h3><bdi dir="auto">{t('walletListFailed')}</bdi></h3>
              <p className="pl-text"><bdi dir="auto">{offline ? t('offline') : errorCode(listError).startsWith('REGISTRY_') ? t('errRegistry') : t('walletListFailedBody')}</bdi></p>
              <div className="pl-actions">
                <button type="button" className="pl-btn pl-btn-ghost" onClick={() => { void refetchWallets?.(); }}>
                  <Icon name="refresh" size={14} /><bdi dir="auto">{t('tryAgain')}</bdi>
                </button>
              </div>
            </div>
          ) : wallets.length === 0 ? (
            <>
              <div className="pl-empty">
                <div className="pl-empty-icon"><Icon name="shield" size={24} /></div>
                <h3><bdi dir="auto">{t('noWallets')}</bdi></h3>
                <p className="pl-text"><bdi dir="auto">{t('installCompatible')}</bdi></p>
              </div>
              {renderSetupRow()}
            </>
          ) : noMatches ? (
            <div className="pl-empty">
              {/* Shown through CSS from data-text: the live region already
                  carries this sentence, so it is in the DOM once. */}
              <p className="pl-text pl-nomatch" aria-hidden="true" data-text={t('noMatches', { query: walletQuery.trim() })} />
              <div className="pl-actions">
                <button type="button" className="pl-link" onClick={() => {
                  setWalletQuery('');
                  modalRef.current?.querySelector<HTMLElement>('.pl-search input')?.focus();
                }}>
                  <bdi dir="auto">{t('showAllWallets')}</bdi>
                </button>
              </div>
            </div>
          ) : (
            <div className="pl-list">
              {lastUsed && wide && sectionHeader(t('lastUsed'), 1)}
              {lastUsed && renderRow(lastUsed, index++, true)}
              {nativeRows.length > 0 && (
                <>
                  {sectionHeader(t('native'), nativeRows.length)}
                  {nativeRows.map((w) => renderRow(w, index++))}
                </>
              )}
              {registryRows.length > 0 && (
                <>
                  {sectionHeader(nativeRows.length > 0 ? t('available') : t('wallets'), registryRows.length)}
                  {registryRows.map((w) => renderRow(w, index++))}
                </>
              )}
              {renderSetupRow()}
              {showWalletGuide && !query && (
                <button type="button" className="pl-guide" onClick={() => setView('wallet-guide')}>
                  <Icon name="help" size={15} />
                  <bdi dir="auto">{t('guideTitle')}</bdi>
                  {styled && <span className="pl-flip pl-guide-arrow"><Icon name="chevR" size={12} /></span>}
                </button>
              )}
            </div>
          )}
        </div>

        {(disclaimer || showAttribution) && (
          <div className="pl-foot">
            {disclaimer && <div className="pl-disclaimer">{disclaimer}</div>}
            {showAttribution && (
              <a className="pl-attr" href="https://partylayer.xyz" target="_blank" rel="noopener noreferrer">
                <PartyLayerMark size={16} />
                <span><bdi dir="auto">{t('poweredBy')}</bdi> <b>PartyLayer</b></span>
              </a>
            )}
          </div>
        )}
      </>
    );
  };

  // ─── Wallet guide ──────────────────────────────────────────────────

  /**
   * What a Canton wallet is: three headed points, then "Get a Wallet" and
   * "Learn More". The wide layout shows it beside the list; compact opens it
   * from "Don't have a wallet?".
   */
  const points = [
    ['party', 'eduPartyTitle', 'eduPartyBody'],
    ['approve', 'eduApproveTitle', 'eduApproveBody'],
    ['privacy', 'eduPrivacyTitle', 'eduPrivacyBody'],
  ] as const;
  const renderLearn = (pane: boolean) => (
    <>
      {pane ? <div className="pl-hdr pl-hdr-end">{closeButton}</div> : subHeader(handleBackToList)}
      <div className="pl-center pl-learn">
        {pane ? <h2 className="pl-title"><bdi dir="auto">{t('whatIsWallet')}</bdi></h2> : heading(t('whatIsWallet'), 'pl-title')}
        <ul className="pl-points">
          {points.map(([icon, title, body]) => (
            <li key={icon}>
              <span className="pl-point-icon"><EduIcon name={icon} /></span>
              <span className="pl-point-text"><b><bdi dir="auto">{t(title)}</bdi></b><bdi dir="auto">{t(body)}</bdi></span>
            </li>
          ))}
        </ul>
        <div className="pl-learn-actions">
          <button type="button" className="pl-btn pl-btn-primary pl-btn-wide" onClick={() => setView('get-wallet')}>
            <bdi dir="auto">{t('getWallet')}</bdi>
          </button>
          <a className="pl-link pl-learn-more" href={LEARN_MORE_URL} target="_blank" rel="noopener noreferrer">
            <bdi dir="auto">{t('learnMore')}</bdi>
            {/* Names the link's purpose for screen readers and crawlers
                (WCAG 2.4.4) without changing what is shown. */}
            <span className="pl-sr">, <bdi dir="auto">{t('whatIsWallet')}</bdi></span>
          </a>
        </div>
      </div>
    </>
  );
  const renderHero = () => renderLearn(true);

  /** Where to get each listed wallet: its install page or website (https only). */
  const renderGetWalletView = () => {
    const sources = wallets
      .map((w) => [w, getWalletInstallUrl(w)] as const)
      .filter((entry): entry is readonly [WalletInfo, string] => typeof entry[1] === 'string' && /^https:\/\//i.test(entry[1]));
    // What this device can use first: mobile wallets on a phone, extensions on a
    // desktop (whose install link is the Chrome Web Store page when the registry
    // lists an extension id). Registry data only; no link is made up.
    const coarse = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const fits = (w: WalletInfo) => {
      const transport = w.metadata?.transport ?? '';
      return coarse
        ? w.capabilities.includes('deeplink') || w.capabilities.includes('remoteSigner') || transport === 'mobile' || transport === 'extensionMobile'
        : w.capabilities.includes('injected') || transport.startsWith('extension');
    };
    sources.sort((a, b) => Number(fits(b[0])) - Number(fits(a[0])));
    return (
      <>
        {subHeader(() => setView(wide ? 'list' : 'wallet-guide'))}
        <div className="pl-center pl-get">
          {heading(t('getWallet'), 'pl-title')}
          {sources.length ? (
            <ul className="pl-get-list">
              {sources.map(([w, url]) => (
                <li key={String(w.walletId)} className="pl-get-row">
                  <WalletGlyph wallet={w} size={40} iconUrl={iconFor(w)} />
                  <span className="pl-row-main">
                    <span className="pl-get-name"><bdi dir="auto">{w.name}</bdi></span>
                    <span className="pl-row-sub"><bdi dir="auto">{getWalletTransportLabel(w, t)}</bdi></span>
                  </span>
                  <a className="pl-get-btn" href={url} target="_blank" rel="noopener noreferrer"
                    aria-label={`${t('getWalletAction')}: ${w.name}`}>
                    <bdi dir="auto">{t('getWalletAction')}</bdi>
                  </a>
                </li>
              ))}
            </ul>
          ) : <p className="pl-text"><bdi dir="auto">{t('installCompatible')}</bdi></p>}
        </div>
      </>
    );
  };

  const renderWalletGuideView = () => styled ? renderLearn(false) : (
    <>
      {subHeader(handleBackToList)}
      <div className="pl-center">
        <div className="pl-glyph" aria-hidden="true"><Icon name="help" size={26} /></div>
        {heading(t('guideTitle'), 'pl-title')}
        <p className="pl-text" style={{ marginTop: 8, fontSize: 14, lineHeight: '20px', maxWidth: 340 }}><bdi dir="auto">{t('guideText')}</bdi></p>
        <ul className="pl-legend">
          <li><span className="pl-badge pl-badge-native">CIP-0103</span><bdi dir="auto">{t('cip0103Explainer')}</bdi></li>
          <li><span className="pl-badge pl-badge-beta"><bdi dir="auto">{t('beta')}</bdi></span><bdi dir="auto">{t('betaExplainer')}</bdi></li>
          <li><span className="pl-badge pl-badge-detected"><bdi dir="auto">{t('detected')}</bdi></span><bdi dir="auto">{t('detectedExplainer')}</bdi></li>
        </ul>
        <div className="pl-actions">
          <button type="button" className="pl-btn pl-btn-ghost" onClick={handleBackToList}>
            <bdi dir="auto">{t('browseWallets')}</bdi>
          </button>
        </div>
      </div>
    </>
  );

  // ─── Connecting ────────────────────────────────────────────────────

  const renderWaiting = (wallet: WalletInfo, extension: boolean) => {
    const popup = wallet.metadata?.transport === 'popup';
    return (
      <>
        {subHeader(handleBackToList)}
        <div className="pl-center">
          {spot(wallet, { ring: true })}
          {heading(t('openingWallet', { wallet: wallet.name }))}
          <p className="pl-text">
            <bdi dir="auto">{extension ? t('confirmExtension') : popup ? t('approveInWindow', { wallet: wallet.name }) : t('confirmWallet')}</bdi>
          </p>
          {explainers(wallet)}
          {stalled && (
            <p className="pl-hint" aria-hidden="true">
              <bdi dir="auto">{popup ? t('stillWaitingPopup', { wallet: wallet.name }) : t('stillWaitingDesktop')}</bdi>
            </p>
          )}
          <div className="pl-actions">
            <button type="button" className="pl-btn pl-btn-ghost" onClick={handleBackToList}>
              <bdi dir="auto">{t('cancel')}</bdi>
            </button>
          </div>
          {extension && (
            <div style={{ marginTop: 16 }}>
              <button type="button" className="pl-link" onClick={handleSwitchToMobile}>
                <Icon name="phone" size={12} />
                <bdi dir="auto">{t('tryMobile')}</bdi>
                <span className="pl-flip"><Icon name="chevR" size={10} /></span>
              </button>
            </div>
          )}
        </div>
      </>
    );
  };

  const renderTimeoutPhase = (wallet: WalletInfo) => (
    <>
      {subHeader(handleBackToList)}
      <div className="pl-center">
        {spot(wallet, { dim: true, tone: 'warning', mark: <Mark icon="clock" color="var(--pl-warning)" /> })}
        {heading(t('timedOut'))}
        <p className="pl-text"><bdi dir="auto">{t('extensionNoResponse')}</bdi></p>
        <div className="pl-actions">
          <button type="button" className="pl-btn pl-btn-primary" onClick={handleRetry}>
            <Icon name="refresh" size={14} /><bdi dir="auto">{t('tryAgain')}</bdi>
          </button>
          <button type="button" className="pl-btn pl-btn-ghost" onClick={handleSwitchToMobile}>
            <Icon name="qr" size={14} /><bdi dir="auto">{t('connectMobile')}</bdi>
          </button>
        </div>
      </div>
    </>
  );

  /**
   * QR view: the pairing QR (from the adapter's URI or Console's SDK), a Copy
   * link button for an allowlisted link, "Open in {wallet}" on touch devices
   * and narrow screens, and the install link.
   */
  const renderQrPhase = (wallet: WalletInfo) => {
    const installUrl = getWalletUrl(wallet);
    // Generic (WalletConnect / QR-only) entries are wallet-agnostic: the same
    // QR works with any Canton WC wallet, so don't name a specific wallet.
    const isGenericRemote = isPureRemoteWallet(wallet);
    const scanCopy = isGenericRemote ? t('scanWallet') : t('scanNamedWallet', { wallet: wallet.name });
    const openCopy = isGenericRemote ? t('openWallet') : t('openNamedWallet', { wallet: wallet.name });
    const canCopy = copyableDeepLink(deepLinkUrl);
    return (
      <>
        {subHeader(handleBackToList)}
        <div className="pl-center">
          <h2 className="pl-status pl-qr-name" tabIndex={-1} data-pl-heading="">
            <WalletGlyph wallet={wallet} size={28} iconUrl={iconFor(wallet)} />
            <span>{wallet.name}</span>
          </h2>
          <div className="pl-qr" data-ready={qrSvgHtml ? '' : undefined}>
            {qrSvgHtml ? (
              <>
                <img
                  data-testid="partylayer-qr-image"
                  alt={scanCopy}
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgHtml)}`}
                />
                {/* Our own dotted QR keeps its centre clear for the wallet's logo. */}
                {qrSvgHtml.includes('data-pl-qr') && (
                  <span className="pl-qr-logo" aria-hidden="true"><WalletGlyph wallet={wallet} size={44} iconUrl={iconFor(wallet)} /></span>
                )}
              </>
            ) : (
              <div className="pl-qr-wait">
                <span className="pl-spin" aria-hidden="true" />
                <div><bdi dir="auto">{t('generatingQr')}</bdi></div>
              </div>
            )}
          </div>
          <p className="pl-text"><bdi dir="auto">{scanCopy}</bdi></p>
          {(canCopy || deepLinkUrl) && (
            <div className="pl-actions" style={{ marginTop: 16 }}>
              {canCopy && (
                <button type="button" className="pl-btn pl-btn-ghost" onClick={() => { void handleCopyLink(); }} data-state={linkCopy}>
                  <span key={linkCopy} className="pl-swap">
                    <Icon name={linkCopy === 'copied' ? 'check' : 'copy'} size={14} />
                    <bdi dir="auto">{linkCopy === 'copied' ? t('linkCopied') : linkCopy === 'failed' ? t('copyFailed') : t('copyLink')}</bdi>
                  </span>
                </button>
              )}
              {deepLinkUrl && (
                <a
                  className="pl-btn pl-btn-primary pl-mobile-only"
                  href={deepLinkUrl}
                  target={deepLinkTarget(deepLinkUrl)}
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    // A custom scheme opens in this tab: a new tab would stay empty on iOS.
                    if (deepLinkTarget(deepLinkUrl) === '_self') {
                      event.preventDefault();
                      openSameTab(deepLinkUrl);
                    }
                  }}
                >
                  <Icon name="phone" size={14} />
                  <bdi dir="auto">{openCopy}</bdi>
                </a>
              )}
            </div>
          )}
          {installUrl && (
            <div style={{ marginTop: 12 }}>
              <a className="pl-link" href={installUrl} target="_blank" rel="noopener noreferrer">
                <Icon name="download" size={11} />
                <bdi dir="auto">{t('installExtension')}</bdi>
                <Icon name="external" size={10} />
              </a>
            </div>
          )}
        </div>
      </>
    );
  };

  const renderConnectingView = () => {
    if (!selectedWallet) return null;
    if (connectPhase === 'extension-timeout') return renderTimeoutPhase(selectedWallet);
    if (connectPhase === 'qr') return renderQrPhase(selectedWallet);
    return renderWaiting(selectedWallet, connectPhase === 'extension');
  };

  // ─── Success ───────────────────────────────────────────────────────

  const renderSuccessView = () => {
    if (!selectedWallet) return null;
    return (
      <>
        {subHeader(null)}
        <div className="pl-center">
          {spot(selectedWallet, { tone: 'success', mark: <Mark icon="check" color="var(--pl-success)" big /> })}
          {heading(t('connected'))}
          <p className="pl-text" style={{ color: 'var(--pl-success)' }}>
            <bdi dir="auto">{t('readyWallet', { wallet: selectedWallet.name })}</bdi>
          </p>
        </div>
      </>
    );
  };

  // ─── Error ─────────────────────────────────────────────────────────

  const renderErrorView = () => {
    if (!selectedWallet) return null;
    const surfacedError = connectError || error;
    const isAuthTimeout = isSendAuthTimeoutError(surfacedError);
    // A blocked approval window is not a cancellation: nothing reached the
    // wallet. Offer a button that opens it again inside a fresh click.
    const isPopupBlocked = errorCode(surfacedError) === 'POPUP_BLOCKED';
    // A cancellation is the user's decision, not a failure: neutral title and badge.
    const isCancelled = errorCode(surfacedError) === 'USER_REJECTED';
    const walletName = selectedWallet.name;
    const friendly = surfacedError && !isPopupBlocked && !isAuthTimeout
      ? (offline && !isCancelled ? t('offline') : getErrorMessage(surfacedError, t)) : null;
    const rawDetail = surfacedError?.message && surfacedError.message !== friendly ? surfacedError.message : null;
    const helpUrl = (() => {
      if (!isAuthTimeout || !surfacedError) return 'https://cantonwallet.com';
      const details = (surfacedError as unknown as { details?: { helpUrl?: unknown } }).details;
      if (details && typeof details === 'object' && typeof details.helpUrl === 'string') {
        return details.helpUrl;
      }
      return 'https://cantonwallet.com';
    })();
    // Amber for an external hiccup (auth timeout, blocked window), neutral for a
    // cancellation, red for a failure.
    const badgeColor = isAuthTimeout || isPopupBlocked ? 'var(--pl-warning)'
      : isCancelled ? 'var(--pl-text-secondary)' : 'var(--pl-error)';

    return (
      <>
        {subHeader(handleBackToList)}
        <div className="pl-center">
          {spot(selectedWallet, { dim: true, shake: !isCancelled && !styled, tone: isAuthTimeout || isPopupBlocked ? 'warning' : isCancelled ? 'neutral' : 'error', mark: <Mark icon={isPopupBlocked || isAuthTimeout ? 'warning' : 'close'} color={badgeColor} /> })}
          <div role="alert">
            {heading(isPopupBlocked ? t('popupBlocked', { wallet: walletName })
              : isAuthTimeout ? t('authTimedOut') : isCancelled ? t('requestCancelled') : t('connectionFailed'))}
            {surfacedError && (
              <p className="pl-text">
                <bdi dir="auto">{isPopupBlocked
                  ? t('popupBlockedHint', { wallet: walletName })
                  : isAuthTimeout
                  ? t('sendAuthExplanation')
                  : friendly}</bdi>
              </p>
            )}
          </div>

          {friendly && rawDetail && !isCancelled && (
            <details className="pl-details">
              <summary><bdi dir="auto">{t('errorDetails')}</bdi></summary>
              <div dir="auto">{rawDetail}</div>
            </details>
          )}

          {isAuthTimeout && (
            <div className="pl-note">
              <bdi dir="auto">{t('sendAuthNotice', { host: 'auth.cantonwallet.com', retry: t('tryAgain') })}</bdi>
            </div>
          )}

          <div className="pl-actions">
            <button type="button" className="pl-btn pl-btn-primary" onClick={handleRetry}>
              {!isPopupBlocked && <Icon name="refresh" size={14} />}
              <bdi dir="auto">{isPopupBlocked ? t('openWalletWindow', { wallet: walletName }) : t('tryAgain')}</bdi>
            </button>
            {isAuthTimeout && (
              <a className="pl-btn pl-btn-ghost" href={helpUrl} target="_blank" rel="noopener noreferrer">
                <bdi dir="auto">{t('visitSendStatus')}</bdi>
              </a>
            )}
            <button type="button" className="pl-btn pl-btn-ghost" onClick={handleBackToList}>
              <bdi dir="auto">{t('allWallets')}</bdi>
            </button>
          </div>
        </div>
      </>
    );
  };

  // ─── Network mismatch ──────────────────────────────────────────────

  const chip = (value: string) => {
    const id = value.replace(/^canton:(?:da-)?/, '').toLowerCase();
    return <span className="pl-chip" data-net={id}><bdi dir="auto">{networkName(value, t)}</bdi></span>;
  };

  const renderNetworkMismatchView = () => (
    <>
      {subHeader(handleBackToList)}
      <div className="pl-center">
        {selectedWallet && spot(selectedWallet, { dim: true, tone: 'error', mark: <Mark icon="warning" color="var(--pl-error)" /> })}
        {mismatchInfo && (
          <div className="pl-netrow" aria-hidden="true">
            {chip(mismatchInfo.actual)}
            <span className="pl-flip"><Icon name="arrowR" size={14} /></span>
            {chip(mismatchInfo.expected)}
          </div>
        )}
        <div role="alert">
          {heading(t('wrongNetwork'))}
          <p className="pl-text">
            <bdi dir="auto">{mismatchInfo
              ? t('networkMismatch', { actual: networkName(mismatchInfo.actual, t), expected: networkName(mismatchInfo.expected, t) })
              : t('networkDifferent')}</bdi>
          </p>
        </div>
        <div className="pl-actions">
          <button type="button" className="pl-btn pl-btn-primary" onClick={handleRetry}>
            <bdi dir="auto">{t('reconnect')}</bdi>
          </button>
          <button type="button" className="pl-btn pl-btn-ghost" onClick={handleBackToList}>
            <bdi dir="auto">{t('allWallets')}</bdi>
          </button>
        </div>
      </div>
    </>
  );

  // ─── Unavailable (never an extension) ──────────────────────────────

  /**
   * Shape-aware view for a wallet that is NOT a browser extension and is absent.
   * It never offers an install-extension link: a mobile deep link, a remote pairing
   * surface, or a message that the absence is an app configuration matter.
   */
  const renderUnavailableView = () => {
    if (!selectedWallet) return null;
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
        {subHeader(handleBackToList)}
        <div className="pl-center">
          {spot(selectedWallet, { dim: true, mark: <Mark icon={action === 'deeplink' ? 'phone' : action === 'pairing' ? 'qr' : 'shield'} color="var(--pl-text-secondary)" /> })}
          <div role="alert">
            {heading(title)}
            <p className="pl-text"><bdi dir="auto">{body}</bdi></p>
          </div>
          <div className="pl-stack">
            {site && (
              <a className="pl-btn pl-btn-ghost" href={site} target="_blank" rel="noopener noreferrer">
                <bdi dir="auto">{t('aboutWallet', { wallet: name })}</bdi>
                <Icon name="external" size={11} />
              </a>
            )}
            <button type="button" className="pl-link" onClick={handleBackToList}>
              <bdi dir="auto">{t('chooseWallet')}</bdi>
            </button>
          </div>
        </div>
      </>
    );
  };

  // ─── Not installed (a real extension) ──────────────────────────────

  const renderNotInstalledView = () => {
    if (!selectedWallet) return null;
    const installUrl = getWalletInstallUrl(selectedWallet);
    return (
      <>
        {subHeader(handleBackToList)}
        <div className="pl-center">
          {spot(selectedWallet, { dim: true, tone: 'warning', mark: <Mark icon="download" color="var(--pl-warning)" /> })}
          <div role="alert">
            {heading(t('walletNotFound', { wallet: selectedWallet.name }))}
            <p className="pl-text"><bdi dir="auto">{t('extensionMissing', { wallet: selectedWallet.name })}</bdi></p>
          </div>
          {installReturn && <p className="pl-hint"><bdi dir="auto">{t('installedRetryHint')}</bdi></p>}
          <div className="pl-stack">
            {installUrl && (
              <a className="pl-btn pl-btn-primary" href={installUrl} target="_blank" rel="noopener noreferrer">
                <Icon name="download" size={15} />
                <bdi dir="auto">{t('installWallet', { wallet: selectedWallet.name })}</bdi>
                <Icon name="external" size={11} />
              </a>
            )}
            <div className="pl-actions" style={{ marginTop: 0 }}>
              <button type="button" className="pl-btn pl-btn-ghost" onClick={handleRetry}>
                <bdi dir="auto">{t('tryAgain')}</bdi>
              </button>
              <button type="button" className="pl-btn pl-btn-ghost" onClick={handleBackToList}>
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
      className={rootClass(theme, `pl-overlay ${layoutClass(layout)}${closing ? ' pl-closing' : ''}`)}
      style={vars}
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      // The name stays "Connect Wallet" in every view (stable for assistive
      // technology and for apps' automation); on the list it is the visible title.
      aria-label={t('connectWallet')}
      aria-labelledby={displayedView === 'list' && !styled ? titleId : undefined}
    >
      <div ref={modalRef} tabIndex={-1} className="pl-panel" data-view={displayedView} onClick={(e) => e.stopPropagation()}>
        <div className="pl-handle" aria-hidden="true" />
        <div className="pl-sr" role="status" aria-live="polite" aria-atomic="true">{liveText}</div>
        {wide && <div className="pl-pane-l">{renderListView()}</div>}
        <div ref={morphRef} className={wide ? 'pl-morph pl-pane-r' : 'pl-morph'}>
          {/* Keyed by `displayedView` so a swap remounts this container and plays
              the entrance; while a change is pending, the outgoing view wears
              `pl-view-exit`. The connect flow lives at component level, so this
              is visual-only. In the wide layout the list stays in its own pane
              and this pane shows the explainer in its place. */}
          <div key={displayedView} className={viewExiting ? 'pl-view pl-view-exit' : 'pl-view'}>
            {displayedView === 'list' && (wide ? renderHero() : renderListView())}
            {displayedView === 'wallet-guide' && renderWalletGuideView()}
            {displayedView === 'get-wallet' && renderGetWalletView()}
            {displayedView === 'connecting' && renderConnectingView()}
            {displayedView === 'success' && renderSuccessView()}
            {displayedView === 'error' && renderErrorView()}
            {displayedView === 'network-mismatch' && renderNetworkMismatchView()}
            {displayedView === 'not-installed' && renderNotInstalledView()}
            {displayedView === 'unavailable' && renderUnavailableView()}
          </div>
        </div>
      </div>
    </div>
  );
}
