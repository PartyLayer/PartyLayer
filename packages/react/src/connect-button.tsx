'use client';

/**
 * ConnectButton: the wallet connection button for Canton dApps.
 *
 * Disconnected: an accent button that opens the wallet picker (loaded on
 * demand, prefetched on hover, focus and idle). Restoring: a disabled
 * "Connecting...". Connected: an optional network chip and an account pill
 * that opens the account menu (a popover, or a bottom sheet on narrow screens).
 *
 * Every state is 40px tall with a 148px minimum width, so switching between
 * them does not shift the layout. Hover, press and keyboard focus come from one
 * shared stylesheet that reads the theme's scoped `--pl-*` variables.
 */

import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo, useId } from 'react';
import { formatPartyId, toCAIP2Network, type FormattedPartyId } from '@partylayer/core';
import { useClientSession, useDisconnect, useWallets } from './hooks';
import { usePartyLayerContext } from './context';
import { useTheme } from './theme';
import { useLocale } from './localization';
import type { WalletModal as WalletModalComponent } from './modal';
import { useWalletIcons, resolveWalletIcon } from './kit';
import { useOptionalAuthentication } from './authentication';
import { RecentTransactions, useRecentTransactions } from './transaction-history';
import { TokenBalances, type AccountHoldings } from './token-balances';
import { Icon } from './icons';
import { BASE_CSS, BASE_STYLE_ID, injectStyles, rootClass, shortNetwork, themeVars, useStyles } from './ui-styles';
import { useAttribution } from './kit';
import { DEFAULT_CONNECT_LAYOUT, layoutClass, type ConnectLayout } from './connect-layout';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ConnectButtonProps {
  /** Button label when disconnected (default: "Connect Wallet") */
  label?: string;
  /** What to show when connected: the party id (default), the wallet's name, or `formatAddress(partyId)`. */
  connectedLabel?: 'address' | 'wallet' | 'custom';
  /**
   * What the connected button shows: 'full' = avatar + id (default),
   * 'avatar' = just the avatar (compact), 'address' = just the id (no avatar).
   * The menu always shows the avatar for identity.
   */
  accountStatus?: 'avatar' | 'address' | 'full';
  /** Custom formatter for connected display (requires connectedLabel='custom') */
  formatAddress?: (partyId: string) => string;
  /** Additional CSS class name */
  className?: string;
  /** Additional inline styles */
  style?: React.CSSProperties;
  /** Show the account dropdown and disconnect action (default: true); false is a compact display without a menu. */
  showDisconnect?: boolean;
  /** Authorized holdings from your app/ledger read, bound to the exact party and CAIP-2 network. */
  holdings?: AccountHoldings;
  /**
   * The network chip beside the account. 'auto' (default) shows Devnet and
   * Testnet, so a test network is visible at a glance, and hides Mainnet;
   * 'always' shows Mainnet too; 'never' hides the chip. The menu always names
   * the network.
   */
  showNetwork?: 'auto' | 'always' | 'never';
  /**
   * Layout of the connect modal and the account panel: `'compact'` (default, or
   * PartyLayerKit's `layout`) or `'wide'`. See `WalletModalProps.layout`.
   */
  layout?: ConnectLayout;
  /**
   * A link to the party on a block explorer, shown in the account panel as
   * "View on explorer". Return `undefined` to hide it (for example on Devnet).
   */
  explorerUrl?: (partyId: string, network: string) => string | undefined;
  /**
   * Optional balance shown in the connected button after the party id (for
   * example a formatted Canton Coin amount from your own ledger read).
   */
  balance?: React.ReactNode;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Truncate a partyId for display: "party-abc123def456" → "party-abc...456".
 *
 * @deprecated Use `formatPartyId` (from `@partylayer/react` or `@partylayer/core`):
 * it keeps the hint and the fingerprint apart, skips the shared `1220` prefix
 * and never shows a hint without fingerprint characters. This function is kept
 * unchanged for compatibility.
 */
export function truncatePartyId(id: string, chars = 6): string {
  if (id.length <= chars * 2 + 3) return id;
  return `${id.slice(0, chars)}...${id.slice(-chars)}`;
}

/** How long a restore runs before the button says "Connecting...". */
const RESTORE_LABEL_DELAY_MS = 300;
/** A click on Connect waits this long for the picker's code before showing a spinner. */
const MODAL_SPINNER_DELAY_MS = 150;
const COPY_FEEDBACK_MS = 1_500;
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Normalize a wallet id for matching against the registry (same rule as the modal). */
function normalizeWalletId(id: string): string {
  return id.replace(/^cip0103:/, '').toLowerCase();
}

/** A clean display name from a wallet id when the registry has no entry for it. */
function prettifyWalletId(id: string): string {
  return id
    .replace(/^cip0103:/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// ─── The picker, loaded on demand ─────────────────────────────────────────────

type ModalComponent = typeof WalletModalComponent;
let loadedModal: ModalComponent | null = null;
let modalPromise: Promise<ModalComponent> | null = null;

/**
 * Load the wallet picker's code (its own chunk). Safe to call often: one
 * request, cached. Resolves immediately once loaded.
 */
export function preloadWalletModal(): Promise<ModalComponent> {
  if (loadedModal) return Promise.resolve(loadedModal);
  modalPromise ??= import('./modal').then(
    (module) => (loadedModal = module.WalletModal),
    (failure: unknown) => { modalPromise = null; throw failure; },
  );
  return modalPromise;
}

/** Load the account panel's stylesheet (its own small chunk), once. */
let accountStylesPromise: Promise<void> | null = null;
function preloadAccountStyles(): void {
  accountStylesPromise ??= import('./account-styles').then(
    (module) => { injectStyles(module.ACCOUNT_STYLE_ID, module.ACCOUNT_CSS); },
    () => { accountStylesPromise = null; },
  );
}

/** `client.prewarm()` when the SDK has it; best effort, never throws. */
function warmClient(client: unknown): void {
  const target = client as { prewarm?: () => unknown } | null;
  try {
    const result = typeof target?.prewarm === 'function' ? target.prewarm() : undefined;
    if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<unknown>).then(undefined, () => {});
  } catch { /* warming is best effort */ }
}

// ─── Deterministic avatar ──────────────────────────────────────────────────────

/** FNV-1a hash of a string; stable across runs (deterministic avatar seed). */
function hashPartyId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * A deterministic two-color gradient derived purely from the party id. The same
 * id always yields the same gradient. Mid lightness so it reads on light and
 * dark. Identity-only: it does NOT tint with the theme accent.
 */
function partyGradient(id: string): string {
  const h = hashPartyId(id);
  const hue1 = h % 360;
  const hue2 = (hue1 + 70 + (h % 130)) % 360;
  const angle = (h >>> 3) % 360;
  return `linear-gradient(${angle}deg, hsl(${hue1} 70% 57%), hsl(${hue2} 68% 47%))`;
}

/** The two colours of a party's identicon: also the account panel's banner. */
export function identiconColors(id: string): { a: string; b: string } {
  const h = hashPartyId(id);
  const hue = h % 360;
  const spread = 40 + ((h >>> 9) % 80);
  return { a: `hsl(${hue} 78% 62%)`, b: `hsl(${(hue + spread) % 360} 72% 44%)` };
}

/**
 * The party's identicon: a gradient disc with an orbit (a ring and a dot, the
 * PartyLayer motif) whose size, tilt and position come from the party id. The
 * same id always draws the same mark.
 */
function PartyIdenticon({ id, size }: { id: string; size: number }) {
  const uid = `pl-idn-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const { a, b } = identiconColors(id);
  const h = hashPartyId(`${id}#orbit`);
  const ring = 7 + (h % 5); // 7..11 of 32
  const angle = ((h >>> 5) % 360) * (Math.PI / 180);
  const cx = 16 + ((h >>> 13) % 7) - 3;
  const cy = 16 + ((h >>> 17) % 7) - 3;
  const dot = { x: cx + Math.cos(angle) * ring, y: cy + Math.sin(angle) * ring };
  const tilt = (h >>> 21) % 180;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ display: 'block', flexShrink: 0, borderRadius: '50%' }}>
      <defs>
        <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1" gradientTransform={`rotate(${tilt} .5 .5)`}>
          <stop stopColor={a} /><stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="16" fill={`url(#${uid})`} />
      <circle cx={cx} cy={cy} r={ring + 6} fill="#fff" fillOpacity=".10" />
      <circle cx={cx} cy={cy} r={ring} fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.8" />
      <circle cx={dot.x} cy={dot.y} r="2.6" fill="#fff" />
      <circle cx={cx} cy={cy} r="2" fill="#fff" fillOpacity=".85" />
    </svg>
  );
}

export interface PartyAvatarProps {
  /** The party id the avatar is generated from. */
  id: string;
  /** Diameter in px (default 20). */
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * A small deterministic identity avatar for a Canton party: a clean gradient
 * derived from the party id. Purely presentational.
 */
export function PartyAvatar({ id, size = 20, className, style }: PartyAvatarProps) {
  const background = useMemo(() => partyGradient(id), [id]);
  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background,
        display: 'inline-block',
        flexShrink: 0,
        ...style,
      }}
    />
  );
}

/**
 * A party id in its short form: the hint in the UI font, the fingerprint in
 * mono, isolated left-to-right so an RTL page never reorders it. The hint is
 * never shown without fingerprint characters.
 */
function PartyIdText({ f }: { f: FormattedPartyId }) {
  return (
    <bdi dir="ltr" style={{ whiteSpace: 'nowrap' }}>
      {f.hint && <span>{f.hintShort}</span>}
      <span className="pl-mono" style={{ fontSize: '0.93em' }}>{f.hint ? `::${f.fingerprintShort}` : f.short}</span>
    </bdi>
  );
}

/**
 * The connected wallet's logo with a letter fallback when no icon resolves.
 * Used as a small badge on the identity avatar.
 */
function ConnectedWalletIcon({ name, iconUrl, size }: { name: string; iconUrl: string | null; size: number }) {
  const [imgError, setImgError] = useState(false);
  const frame: React.CSSProperties = {
    width: size,
    height: size,
    borderRadius: Math.max(4, Math.round(size * 0.3)),
    flexShrink: 0,
    boxShadow: '0 0 0 2px var(--pl-bg)',
  };
  if (iconUrl && !imgError) {
    return <img src={iconUrl} alt={name} onError={() => setImgError(true)} style={{ ...frame, objectFit: 'cover', display: 'block' }} />;
  }
  return (
    // The letter is drawn by CSS, not a text node: shown text must be part of
    // the account button's accessible name (WCAG 2.5.3), and it is decorative.
    <span aria-hidden="true" className="pl-wl" data-l={name.charAt(0).toUpperCase()} style={{ ...frame, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--pl-surface)', color: 'var(--pl-text-secondary)', fontSize: Math.round(size * 0.5), fontWeight: 700 }} />
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export function ConnectButton({
  label,
  connectedLabel = 'address',
  accountStatus = 'full',
  formatAddress,
  className,
  style,
  showDisconnect = true,
  holdings,
  showNetwork = 'auto',
  layout: propLayout,
  explorerUrl,
  balance,
}: ConnectButtonProps) {
  useStyles(BASE_STYLE_ID, BASE_CSS);
  const attribution = useAttribution();
  const layout = propLayout ?? attribution?.layout ?? DEFAULT_CONNECT_LAYOUT;
  const styled = layout === 'wide' || layout === 'compact';
  const session = useClientSession();
  // While the saved session is being restored the button is neither
  // "Connect Wallet" (a click would open a picker the restore then closes) nor
  // the account: it shows a disabled "Connecting...".
  let isRestoring = false;
  try { isRestoring = usePartyLayerContext().isRestoring === true; } catch { /* no provider */ }
  // Most restores answer at once, so the server render and first paint show
  // the plain "Connect Wallet", inert until the restore answers; "Connecting..."
  // appears only for a restore that is really waiting on a wallet.
  const [restoreShown, setRestoreShown] = useState(false);
  useEffect(() => {
    if (!isRestoring) { setRestoreShown(false); return; }
    const timer = setTimeout(() => setRestoreShown(true), RESTORE_LABEL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isRestoring]);
  const isConnecting = isRestoring && restoreShown;
  const restorePending = isRestoring && !restoreShown;
  const { disconnect } = useDisconnect();
  const { wallets } = useWallets();
  const walletIcons = useWalletIcons();
  const theme = useTheme();
  const { t, locale, direction } = useLocale();
  const authentication = useOptionalAuthentication();
  const recentTransactions = useRecentTransactions();
  const vars = useMemo(() => themeVars(theme) as React.CSSProperties, [theme]);

  // Match the connected session's wallet to its registry entry (name + icon).
  const walletIdStr = session ? String(session.walletId) : '';
  const connectedWallet = useMemo(() => {
    if (!walletIdStr || !wallets) return undefined;
    const target = normalizeWalletId(walletIdStr);
    return wallets.find((w) => normalizeWalletId(String(w.walletId)) === target);
  }, [wallets, walletIdStr]);

  const [modalOpen, setModalOpen] = useState(false);
  // The account panel's styles: fetched when idle after connecting, on hover
  // or focus of the account button, and at the latest when the panel opens.
  const hasSession = !!session;
  useEffect(() => {
    if (!styled || !hasSession || typeof window === 'undefined') return;
    const timer = setTimeout(preloadAccountStyles, 1500);
    return () => clearTimeout(timer);
  }, [styled, hasSession]);
  const [Modal, setModal] = useState<ModalComponent | null>(() => loadedModal);
  const [modalPending, setModalPending] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [liveText, setLiveText] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const activityId = `${menuId}-activity`;
  const openAtEndRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // The panel opens toward the inline end of the button; when that would cross
  // the viewport's edge (a button near the start of a narrow header, or RTL),
  // it opens toward the other side instead.
  const [flip, setFlip] = useState(false);
  const disconnectFocusRef = useRef(false);

  // Load the picker when asked to open it; show the spinner only if the code
  // takes noticeably long to arrive.
  useEffect(() => {
    if (!modalOpen || Modal) return;
    let live = true;
    const timer = setTimeout(() => { if (live) setModalPending(true); }, MODAL_SPINNER_DELAY_MS);
    preloadWalletModal().then(
      (component) => { if (live) { setModal(() => component); setModalPending(false); } },
      () => { if (live) { setModalPending(false); setModalOpen(false); } },
    );
    return () => { live = false; clearTimeout(timer); };
  }, [modalOpen, Modal]);
  // Prefetch when idle after mount, so the first click is usually instant.
  useEffect(() => {
    if (Modal || session || typeof window === 'undefined') return;
    const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const prefetch = () => { void preloadWalletModal().catch(() => {}); };
    if (idle) {
      const handle = idle(prefetch, { timeout: 2000 });
      return () => (window as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback?.(handle);
    }
    const timer = setTimeout(prefetch, 2000);
    return () => clearTimeout(timer);
  }, [Modal, session]);
  // Warm up on intent (hover or focus): the picker's code, the wallets' icons
  // and the client's connect plans, so the picker opens at once and a popup
  // wallet opens inside the click.
  let client: unknown = null;
  try { client = usePartyLayerContext().client; } catch { /* no provider */ }
  const warmedRef = useRef(false);
  const prefetch = () => {
    if (!Modal) void preloadWalletModal().catch(() => {});
    if (warmedRef.current) return;
    warmedRef.current = true;
    warmClient(client);
    if (typeof Image !== 'undefined') {
      for (const w of wallets ?? []) {
        const url = resolveWalletIcon(w.walletId, walletIcons, w.icons?.sm);
        if (url) new Image().src = url;
      }
    }
  };

  // A connection can replace another connection without passing through null.
  // Close transient picker/account UI for every new session, including one
  // established externally. A session on the wrong network keeps the picker
  // open so its network-mismatch view can tell the user what to switch.
  const modalOpenRef = useRef(modalOpen);
  modalOpenRef.current = modalOpen;
  const focusAccountRef = useRef(false);
  useEffect(() => {
    if (session) {
      if (!session.networkMismatch) {
        // The picker's trigger unmounts with the disconnected branch, so the
        // dialog cannot return focus to it: move focus to the account button.
        if (modalOpenRef.current) focusAccountRef.current = true;
        setModalOpen(false);
      }
      setDropdownOpen(false);
      setCopied(false);
    }
  }, [session]);
  useEffect(() => {
    if (focusAccountRef.current && session && !modalOpen) {
      focusAccountRef.current = false;
      triggerRef.current?.focus();
    }
  });

  useIsoLayoutEffect(() => {
    if (!dropdownOpen) { setFlip(false); return; }
    if (styled) preloadAccountStyles();
    const panel = panelRef.current;
    if (!panel || typeof window === 'undefined' || getComputedStyle(panel).position === 'fixed') return;
    const rect = panel.getBoundingClientRect();
    const margin = 8;
    if (rect.left < margin || rect.right > window.innerWidth - margin) setFlip((current) => !current);
  }, [dropdownOpen, styled]);

  useEffect(() => {
    if (!dropdownOpen) setConfirming(false);
    if (dropdownOpen && showDisconnect) {
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
      const index = openAtEndRef.current && items ? items.length - 1 : 0;
      items?.[index]?.focus();
      openAtEndRef.current = false;
    }
  }, [dropdownOpen, showDisconnect]);

  // The guarded disconnect: "Stay connected" takes focus, so Enter is the safe choice.
  useEffect(() => {
    if (confirming) confirmRef.current?.querySelector<HTMLButtonElement>('[data-default]')?.focus();
  }, [confirming]);

  useEffect(() => {
    if (disconnectFocusRef.current && !session && !isConnecting) {
      disconnectFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [session, isConnecting]);

  const closeMenu = () => {
    setDropdownOpen(false);
    triggerRef.current?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      closeMenu();
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[target]?.focus();
    }
  };
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [dropdownOpen]);

  const handleDisconnect = useCallback(async () => {
    setDropdownOpen(false);
    triggerRef.current?.focus();
    disconnectFocusRef.current = true;
    try {
      await disconnect();
    } catch {
      // useDisconnect stores error state internally
    }
  }, [disconnect]);

  // Copy the FULL party id (never the short form) with brief feedback.
  const handleCopy = useCallback(async (partyId: string) => {
    try {
      await navigator.clipboard.writeText(partyId);
      setCopied(true);
      // A short tap on phones that support it.
      if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(10);
      setLiveText((previous) => { const text = t('partyIdCopied'); return previous === text ? `${text}\u00A0` : text; });
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    } catch {
      setLiveText(t('copyFailed'));
    }
  }, [t]);

  const networkLabel = (network: string) => {
    const id = shortNetwork(network);
    return id === 'devnet' ? t('networkDevnet') : id === 'testnet' ? t('networkTestnet') : id === 'mainnet' ? t('networkMainnet') : network;
  };
  const authenticationError = authentication?.error && <span role="alert" style={{ display: 'block', maxWidth: '320px',
    color: theme.colors.error, fontFamily: theme.fontFamily, fontSize: '12px', overflowWrap: 'anywhere' }}>
    <bdi dir="auto">{t('authenticationFailed', { reason: authentication.error.message })}</bdi>
  </span>;

  // The picker keeps the same tree position in every state, so a session that
  // lands while it is open (for example on the wrong network) does not unmount
  // it and drop its current view. Once connected it is mounted only while open.
  const walletModal = Modal ? (
    <Modal
      layout={layout}
      isOpen={modalOpen}
      onClose={() => setModalOpen(false)}
      onConnect={() => { focusAccountRef.current = true; setModalOpen(false); }}
    />
  ) : null;

  // The inline base look (40px, accent, radius) renders on the server too; the
  // stylesheet adds hover, press and focus by setting --pl-cb-* on the element.
  const primaryStyle: React.CSSProperties = {
    ...vars,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    height: '40px',
    minWidth: '148px',
    padding: '0 16px',
    border: '1px solid transparent',
    borderRadius: 'var(--pl-radius-md)',
    fontSize: '14px',
    lineHeight: '20px',
    fontWeight: 600,
    fontFamily: 'var(--pl-font)',
    background: 'var(--pl-cb-bg, var(--pl-primary))',
    color: 'var(--pl-primary-fg)',
    boxShadow: 'var(--pl-cb-shadow, var(--pl-shadow-button))',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  };

  // ─── Disconnected / restoring ─────────────────────────────────────

  if (!session) {
    const busy = isConnecting || modalPending;
    // Two children, like the connected branch, so the picker keeps its tree
    // position (and its current view) when a session lands while it is open.
    return (
      <>
        <>
        <button
          type="button"
          lang={locale}
          dir={direction}
          ref={triggerRef}
          aria-haspopup="dialog"
          aria-expanded={isConnecting ? undefined : modalOpen}
          disabled={restorePending || isConnecting}
          aria-busy={busy || restorePending || undefined}
          onClick={() => setModalOpen(true)}
          onPointerEnter={prefetch}
          onFocus={prefetch}
          className={rootClass(theme, `pl-cb${styled ? ' pl-cb-new' : ''}${isConnecting ? ' pl-cb-restoring' : ''}${className ? ` ${className}` : ''}`)}
          style={{
            ...primaryStyle,
            cursor: isConnecting ? 'wait' : restorePending ? 'default' : 'pointer',
            opacity: isConnecting ? 0.85 : undefined,
            ...style,
          }}
        >
          {styled && isConnecting ? <span className="pl-skel-av" aria-hidden="true" />
            : busy ? <span className="pl-spin" aria-hidden="true" /> : <Icon name="wallet" />}
          <bdi dir="auto">{isConnecting ? t('connecting') : label ?? t('connectWallet')}</bdi>
        </button>
        {authenticationError}
        </>
        {walletModal}
      </>
    );
  }

  // ─── Connected ────────────────────────────────────────────────────

  const connectedPartyId = String(session.partyId);
  const connectedWalletId = String(session.walletId);
  const walletName = connectedWallet?.name ?? prettifyWalletId(connectedWalletId);
  const walletIconUrl = resolveWalletIcon(connectedWallet?.walletId ?? connectedWalletId, walletIcons, connectedWallet?.icons?.sm);
  const party = formatPartyId(connectedPartyId);
  const mismatch = session.networkMismatch ?? null;
  const net = shortNetwork(session.network ? String(session.network) : '');
  const netName = session.network ? networkLabel(String(session.network)) : '';
  const chipShown = !mismatch && !!net && showNetwork !== 'never' &&
    (showNetwork === 'always' || net === 'devnet' || net === 'testnet');
  // Activity that needs the user: an outcome that is unknown (it may have
  // committed; never resubmit blindly) outranks one awaiting approval.
  const unknownCount = recentTransactions.filter((r) => r.status === 'unknown').length;
  const pendingCount = recentTransactions.filter((r) => r.status === 'awaitingApproval' || r.status === 'submitted').length;
  const activity = unknownCount ? 'unknown' : pendingCount ? 'pending' : undefined;

  const accountLabel = t(chipShown ? 'accountA11yNetwork' : 'accountA11y', {
    hint: party.hint || party.short,
    tail: party.tailSpoken,
    network: netName,
  });
  // The name also carries the text the button shows (WCAG 2.5.3, label in
  // name), so a voice-control user can say what they see.
  const visibleText = mismatch || accountStatus === 'avatar' ? ''
    : connectedLabel === 'wallet' ? walletName
    : connectedLabel === 'custom' && formatAddress ? formatAddress(connectedPartyId)
    : party.hint ? `${party.hintShort}::${party.fingerprintShort}` : party.short;
  const balanceText = accountStatus === 'full' && (typeof balance === 'string' || typeof balance === 'number')
    ? ` ${balance}` : '';
  const triggerLabel = `${mismatch ? `${t('wrongNetwork')}: ` : ''}${accountLabel}${visibleText ? `, ${visibleText}${balanceText}` : ''}${activity ? `, ${t('activityNeedsAttention')}` : ''}`;

  const avatar = (size: number) => (
    <span className="pl-av" data-activity={activity}>
      {styled ? <PartyIdenticon id={connectedPartyId} size={size} /> : <PartyAvatar id={connectedPartyId} size={size} />}
      <span className="pl-av-badge" data-wrong={mismatch ? 'true' : undefined}>
        <ConnectedWalletIcon name={walletName} iconUrl={walletIconUrl} size={size >= 28 ? 14 : 12} />
      </span>
    </span>
  );

  let pillContent: React.ReactNode;
  if (mismatch) {
    pillContent = (
      <>
        <Icon name="warning" size={14} />
        <bdi dir="auto">{t('wrongNetwork')}</bdi>
      </>
    );
  } else {
    const text = connectedLabel === 'wallet' ? <bdi dir="auto">{walletName}</bdi>
      : connectedLabel === 'custom' && formatAddress ? <bdi dir="auto" className="pl-mono">{formatAddress(connectedPartyId)}</bdi>
      : <PartyIdText f={party} />;
    pillContent = (
      <>
        {accountStatus === 'address'
          ? <ConnectedWalletIcon name={walletName} iconUrl={walletIconUrl} size={16} />
          : avatar(styled ? 28 : 24)}
        {/* Spaces keep the shown words apart in the accessible text; a flex row does not render them. */}
        {accountStatus !== 'avatar' && <>{' '}<span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</span></>}
        {accountStatus === 'full' && balance != null && <>{' '}<span className="pl-cb-balance">{balance}</span></>}
      </>
    );
  }

  const avatarOnly = accountStatus === 'avatar' && !mismatch;
  const pillStyle: React.CSSProperties = {
    ...primaryStyle,
    ...(avatarOnly ? { minWidth: '40px', width: showDisconnect ? undefined : '40px', padding: showDisconnect ? '0 10px 0 8px' : 0 }
      : { padding: styled ? '0 12px 0 6px' : '0 12px 0 8px' }),
    gap: avatarOnly ? '6px' : '8px',
    fontWeight: 500,
    background: mismatch ? 'var(--pl-cb-bg, var(--pl-error-bg))' : 'var(--pl-cb-bg, var(--pl-surface))',
    color: mismatch ? 'var(--pl-error)' : 'var(--pl-text)',
    borderColor: mismatch ? 'var(--pl-cb-border, color-mix(in srgb, var(--pl-error) 40%, transparent))' : 'var(--pl-cb-border, var(--pl-border))',
    maxWidth: '100%',
    ...style,
  };
  if (mismatch) pillStyle.paddingInlineStart = '12px';

  // Menu pieces
  const idColors = identiconColors(connectedPartyId);
  let explorerLink: string | undefined;
  try { explorerLink = explorerUrl?.(connectedPartyId, String(session.network ?? '')); } catch { explorerLink = undefined; }
  if (explorerLink && !/^https:\/\//i.test(explorerLink)) explorerLink = undefined;
  const copyLabel = copied ? t('copied') : t('copyPartyId');
  const showConfirm = confirming && (unknownCount > 0 || pendingCount > 0);

  return (
    <>
      <div
        lang={locale}
        dir={direction}
        ref={dropdownRef}
        className={rootClass(theme, `pl-menu-wrap ${layoutClass(layout)}`)}
        style={vars}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropdownOpen(false);
        }}
      >
        {chipShown && (
          <span className="pl-chip pl-chip-lg" data-net={net} aria-hidden="true"><bdi dir="auto">{netName}</bdi></span>
        )}
        <button
          type="button"
          ref={triggerRef}
          aria-label={triggerLabel}
          aria-haspopup={showDisconnect ? 'menu' : undefined}
          aria-expanded={showDisconnect ? dropdownOpen : undefined}
          aria-controls={dropdownOpen && showDisconnect ? menuId : undefined}
          onKeyDown={(event) => {
            if (showDisconnect && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              openAtEndRef.current = event.key === 'ArrowUp';
              setDropdownOpen(true);
            }
          }}
          onClick={() => { if (showDisconnect) setDropdownOpen(!dropdownOpen); }}
          onPointerEnter={styled ? preloadAccountStyles : undefined}
          onFocus={styled ? preloadAccountStyles : undefined}
          className={`pl-cb pl-cb-account${styled ? ' pl-cb-new' : ''}${mismatch ? ' pl-cb-wrong' : ''}${className ? ` ${className}` : ''}`}
          style={pillStyle}
        >
          {pillContent}
          {showDisconnect && !avatarOnly && <span className="pl-chev" aria-hidden="true"><Icon name="chevD" size={12} width={2.5} /></span>}
        </button>

        {authentication && authentication.status !== 'authenticated' && (
          <button type="button"
            className="pl-cb"
            disabled={authentication.status === 'loading' || authentication.isPending || !!mismatch ||
              (!authentication.canSignIn && !authentication.error)}
            aria-busy={authentication.isPending}
            onClick={() => { void (authentication.error && !authentication.canSignIn
              ? authentication.refresh() : authentication.signIn()).catch(() => {}); }}
            style={{ ...primaryStyle, minWidth: 0, cursor: authentication.isPending ? 'wait' : 'pointer', opacity:
              authentication.status === 'loading' || authentication.isPending ? 0.85 : undefined }}>
            {(authentication.status === 'loading' || authentication.isPending) && <span className="pl-spin" aria-hidden="true" />}
            <bdi dir="auto">{t(authentication.status === 'loading' ? 'checkingSession' : authentication.isPending ? 'signingIn'
              : authentication.error && !authentication.canSignIn ? 'tryAgain' : 'signIn')}</bdi>
          </button>
        )}
        {authenticationError && <div style={{ flexBasis: '100%' }}>{authenticationError}</div>}
        <span className="pl-sr" role="status" aria-live="polite">{liveText}</span>

        {dropdownOpen && showDisconnect && (
          <>
            <div className="pl-menu-scrim" aria-hidden="true" onClick={closeMenu} />
            <div ref={panelRef} className={styled ? 'pl-menu pl-acct' : 'pl-menu'} data-flip={flip ? '' : undefined}
              style={styled ? { ['--pl-id-a' as string]: idColors.a, ['--pl-id-b' as string]: idColors.b } : undefined}>
              <div className="pl-handle" aria-hidden="true" />
              {/* Identity: avatar with the wallet's logo, the hint, the
                  fingerprint (copy by mouse here; keyboard copy is the menu
                  item below, so there is one copy path per input), then the
                  wallet and the network. */}
              {styled ? (
                <div className="pl-acct-hero">
                  <span className="pl-acct-av">
                    <PartyIdenticon id={connectedPartyId} size={64} />
                    <span className="pl-acct-badge"><ConnectedWalletIcon name={walletName} iconUrl={walletIconUrl} size={22} /></span>
                  </span>
                  <span className="pl-sr">{t(mismatch ? 'wrongNetwork' : 'connected')}</span>
                  <div className="pl-acct-id" title={connectedPartyId}>
                    <div className="pl-acct-hint"><bdi dir="ltr">{party.hint ? party.hintShort : party.short}</bdi></div>
                    <div className="pl-acct-fp">
                      {party.hint && <bdi dir="ltr" className="pl-mono">::{party.fingerprintShort}</bdi>}
                      <button type="button" className="pl-mcopy" tabIndex={-1} aria-hidden="true"
                        onClick={() => { void handleCopy(connectedPartyId); }}>
                        <Icon name={copied ? 'check' : 'copy'} size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="pl-acct-meta">
                    <span className="pl-acct-wallet">
                      <ConnectedWalletIcon name={walletName} iconUrl={walletIconUrl} size={16} />
                      <bdi dir="auto">{walletName}</bdi>
                    </span>
                    {net && (
                      <span className="pl-chip" data-net={net}>
                        <span className="pl-sr">{t('accountNetwork', { network: netName })}</span>
                        <bdi dir="auto" aria-hidden="true">{netName}</bdi>
                      </span>
                    )}
                  </div>
                </div>
              ) : (
              <div className="pl-mhead">
                <span className="pl-av" style={{ position: 'relative' }}>
                  <PartyAvatar id={connectedPartyId} size={40} />
                  <span style={{ position: 'absolute', insetInlineEnd: -3, bottom: -3, display: 'inline-flex' }}>
                    <ConnectedWalletIcon name={walletName} iconUrl={walletIconUrl} size={18} />
                  </span>
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <span className="pl-sr">{t(mismatch ? 'wrongNetwork' : 'connected')}</span>
                  <div title={connectedPartyId}>
                    <div className="pl-mhint"><bdi dir="ltr">{party.hint ? party.hintShort : party.short}</bdi></div>
                    <div className="pl-mfp">
                      {party.hint && <bdi dir="ltr" className="pl-mono">::{party.fingerprintShort}</bdi>}
                      <button type="button" className="pl-mcopy" tabIndex={-1} aria-hidden="true"
                        onClick={() => { void handleCopy(connectedPartyId); }}>
                        <Icon name={copied ? 'check' : 'copy'} size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="pl-mmeta">
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{walletName}</span>
                    {net && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="pl-chip" data-net={net}>
                          <span className="pl-sr">{t('accountNetwork', { network: netName })}</span>
                          <bdi dir="auto" aria-hidden="true">{netName}</bdi>
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              )}

              {mismatch ? (
                <div className="pl-callout pl-callout-error"><bdi dir="auto">{t('switchNetworkInWallet', { network: networkLabel(mismatch.expected) })}</bdi></div>
              ) : unknownCount ? (
                <div className="pl-callout pl-callout-warning">
                  <b><bdi dir="auto">{t('unknownOutcomeTitle')}</bdi></b>
                  <bdi dir="auto">{t('unknownOutcomeBody')}</bdi>{' '}
                  <button type="button" className="pl-linkbtn" tabIndex={-1}
                    onClick={() => document.getElementById(activityId)?.scrollIntoView({ block: 'nearest' })}>
                    <bdi dir="auto">{t('showActivity')}</bdi>
                  </button>
                </div>
              ) : pendingCount ? (
                <div className="pl-callout pl-callout-neutral"><bdi dir="auto">{t('awaitingApproval')}</bdi></div>
              ) : (
                <div className="pl-callout pl-callout-muted"><bdi dir="auto">{t('switchAccountInWallet')}</bdi></div>
              )}

              <div id={activityId}><RecentTransactions transactions={recentTransactions} /></div>
              {holdings && holdings.partyId === connectedPartyId &&
                holdings.networkId === toCAIP2Network(session.network).networkId && (
                  <TokenBalances owner={holdings.partyId} holdings={holdings.holdings} loading={holdings.loading} error={holdings.error} />
                )}

              {showConfirm ? (
                <div ref={confirmRef} className="pl-confirm pl-mlist" role="alertdialog" aria-labelledby={`${menuId}-ct`}
                  aria-describedby={`${menuId}-cb`}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setConfirming(false); }
                  }}>
                  <strong id={`${menuId}-ct`} style={{ fontSize: 14 }}><bdi dir="auto">{t('disconnectPendingTitle')}</bdi></strong>
                  <p id={`${menuId}-cb`}><bdi dir="auto">{t('disconnectPendingBody')}</bdi></p>
                  <button type="button" className="pl-btn pl-btn-ghost" data-default="" onClick={() => setConfirming(false)}>
                    <bdi dir="auto">{t('stayConnected')}</bdi>
                  </button>
                  <button type="button" className="pl-btn pl-btn-danger" onClick={() => { void handleDisconnect(); }}>
                    <bdi dir="auto">{t('disconnectAnyway')}</bdi>
                  </button>
                </div>
              ) : (
                <div ref={menuRef} id={menuId} role="menu" aria-label={t('walletAccount')}
                  onKeyDown={handleMenuKeyDown} className="pl-mlist">
                  <button type="button" role="menuitem" tabIndex={-1} className="pl-mi" data-tone={copied ? 'success' : undefined}
                    onClick={() => { void handleCopy(connectedPartyId); }}>
                    <Icon key={copied ? 'done' : 'copy'} name={copied ? 'check' : 'copy'} size={15} />
                    <bdi key={copied ? 'done-label' : 'label'} dir="auto" className="pl-swap">{copyLabel}</bdi>
                  </button>
                  {explorerLink && (
                    <a role="menuitem" tabIndex={-1} className="pl-mi" href={explorerLink} target="_blank" rel="noopener noreferrer"
                      onClick={() => setDropdownOpen(false)}>
                      <Icon name="external" size={15} />
                      <bdi dir="auto">{t('viewOnExplorer')}</bdi>
                    </a>
                  )}
                  {styled && (
                    <button type="button" role="menuitem" tabIndex={-1} className="pl-mi"
                      onClick={() => { setDropdownOpen(false); setModalOpen(true); }}>
                      <Icon name="wallet" size={15} />
                      <bdi dir="auto">{t('switchWallet')}</bdi>
                    </button>
                  )}
                  {authentication?.status === 'authenticated' && (
                    <button type="button" role="menuitem" tabIndex={-1} className="pl-mi"
                      onClick={() => { closeMenu(); void authentication.signOut().catch(() => {}); }}>
                      <Icon name="logout" size={15} />
                      <bdi dir="auto">{t('signOut')}</bdi>
                    </button>
                  )}
                  <div className="pl-mdiv" role="separator" />
                  <button type="button" role="menuitem" tabIndex={-1} className="pl-mi" data-tone="danger"
                    onClick={() => {
                      // Disconnecting does not cancel an open transaction, and the
                      // app may never learn its outcome: ask first.
                      if (unknownCount > 0 || pendingCount > 0) setConfirming(true);
                      else void handleDisconnect();
                    }}>
                    <Icon name="power" size={15} />
                    <bdi dir="auto">{t('disconnect')}</bdi>
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {modalOpen && walletModal}
    </>
  );
}
