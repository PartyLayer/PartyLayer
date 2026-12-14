'use client';

import { useConnectLayoutParam } from '../lib/connect-layout-param';
import { useState, useRef, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
// Note: useClientSession = the legacy SDK-layer getter (partyId/walletId here);
// useAccount = the new reactive session-store hook (the live session indicator).
import { PartyLayerKit, WalletModal, useClientSession, ConnectButton, truncatePartyId, useAccount, usePartyLayer, PartyAvatar, formatPartyId } from '@partylayer/react';
import { flushSync } from 'react-dom';
import styles from './landing.module.css';
import { DEFAULT_RETRY_POLICY, type SessionStoreOptions } from '@partylayer/session';
import { buildDemoAdapters } from '../lib/canton-demo-adapter';
import { WC_METADATA, wcProjectId } from '../lib/walletconnect-demo';

import { CANONICAL_WALLET_ORDER } from '../lib/wallet-order';
import { DEMO_WALLET_ICONS, DEMO_REGISTRY_WALLETS } from '../lib/demo-registry';
import { registryIconUrl } from '../lib/registry-icon';
import { useBreakpoint, responsive } from './hooks/useBreakpoint';
import { DemoNetworkSelector, useDemoNetwork, type DemoNetworkControl } from './components/DemoNetworkSelector';
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };


/*
 * PROVENANCE. Sections below are marked "ported from the former marketing app".
 * That app (apps/marketing) was removed when partylayer.xyz became this one, so
 * the paths its dividers used to cite no longer resolve. The attributions are
 * kept in past tense because they explain where this markup came from; the
 * paths are gone because a citation that cannot be followed reads as verified
 * when it is not.
 */

/* ─── Design Tokens (ported from the former marketing app) ────────────────── */

// Values are CSS custom properties defined in landing.module.css (.root), so
// every inline style below follows the light and dark schemes without JS.
const t = {
  bg: 'var(--lp-surface)',
  fg: 'var(--lp-fg)',
  muted: 'var(--lp-muted)',
  muted2: 'var(--lp-muted-2)',
  border: 'var(--lp-line)',
  brand50: 'var(--lp-brand-50)',
  brand100: 'var(--lp-brand-100)',
  brand500: 'var(--lp-brand)',
  brand600: 'var(--lp-brand-600)',
  slate300: 'var(--lp-slate-300)',
  slate400: 'var(--lp-slate-400)',
  slate500: 'var(--lp-slate-500)',
  slate600: 'var(--lp-slate-600)',
  slate700: 'var(--lp-slate-700)',
  slate900: 'var(--lp-slate-900)',
  font: 'var(--lp-font)',
  mono: 'var(--lp-mono)',
  radius: { sm: 10, md: 14, lg: 18, xl: 24 },
  shadow: {
    card: 'var(--lp-shadow-card)',
    cardHover: 'var(--lp-shadow-card-hover)',
    button: 'var(--lp-shadow-btn)',
    buttonHover: 'var(--lp-shadow-card)',
    modal: 'var(--lp-shadow-modal)',
  },
  ease: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
};

const GITHUB_URL = 'https://github.com/PartyLayer/PartyLayer';
const NPM_URL = 'https://www.npmjs.com/package/@partylayer/react';

/* ─── Dynamic supported-wallets source ─────────────────────────────────────
 * The "supported wallets" cards + the architecture strip derive from the
 * canonical registry, so every new registry wallet appears automatically.
 * (The hero's registry band reads the same manifest bundled at build time.)
 * We use the UNFILTERED registryClient.getRegistry(), not useWallets(), which
 * filters the picker by network and the app’s configuration. The
 * call is SWR-cached in the client, so the cards + strip share one fetch and
 * stay in sync. */
type RegWallet = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  beta?: boolean;
  supportedNetworks?: string[];
  adapter?: { transport?: string };
  installation?: { windowProperty?: string; deeplink?: string; oauth?: boolean; scriptTag?: string };
};

function useRegistryWallets(): RegWallet[] {
  const client = usePartyLayer();
  const [list, setList] = useState<RegWallet[]>([]);
  useEffect(() => {
    let alive = true;
    client.registryClient
      .getRegistry()
      .then((r) => { if (alive) setList([...((r.wallets ?? []) as RegWallet[])]); })
      .catch(() => { /* offline → empty; the section just renders nothing */ });
    return () => { alive = false; };
  }, [client]);
  return list;
}

/** Friendly transport label, derived from the registry entry (adapter.transport
 *  when set, only walley today, else the installation hints). Dynamic: no
 *  hardcoded per-wallet copy. */
function transportLabel(w: RegWallet): string {
  switch (w.adapter?.transport) {
    case 'discovery-adapter': return 'Popup / remote';
    case 'remote': return 'Remote / relay';
    case 'announce': return 'Announce';
    case 'injected': return 'Injected';
  }
  const i = w.installation ?? {};
  if (i.windowProperty) return 'Injected';
  if (i.deeplink) return 'Deep link';
  if (i.oauth) return 'OAuth';
  if (i.scriptTag) return 'Script';
  return 'Browser';
}

/** Trim the legacy Mainnet-only suffix from cached catalog descriptions. */
function cardDescription(w: RegWallet): string {
  return (w.description ?? '').replace(/\s*Mainnet only\.?\s*$/i, '').trim();
}

// Compact wallet strip for the Architecture showcase. Its own component so the
// useRegistryWallets() hook is in scope (archNodes is a module-level array and
// cannot call hooks). Registry-derived → stays in sync with the cards below.
function SupportedWalletsStrip() {
  const registryWallets = useRegistryWallets();
  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      {registryWallets.map(w => (
        <div key={w.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <img src={registryIconUrl(w.icon ?? '')} alt={w.name} width={24} height={24} style={{ borderRadius: 6 }} />
          <span style={{ fontSize: 13, fontWeight: 500, color: t.fg }}>{w.name}</span>
        </div>
      ))}
    </div>
  );
}

/* ─── Global Styles (keyframes for pulse animation) ───────────────────── */

function GlobalStyles() {
  return (
    <style>{`
      @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
      @keyframes slideUp {
        from { opacity: 0; transform: translateY(8px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes plPanelEnter {
        from { opacity: 0; transform: scale(0.95) translateY(8px); }
        to { opacity: 1; transform: scale(1) translateY(0); }
      }
      @keyframes plSpin {
        to { transform: rotate(360deg); }
      }
      @keyframes plSuccessPop {
        0% { transform: scale(0.9); opacity: 0; }
        50% { transform: scale(1.02); }
        100% { transform: scale(1); opacity: 1; }
      }
      .landing-pulse { animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
      .landing-slide-up { animation: slideUp 220ms ${t.ease}; }
      .pl-panel-enter { animation: plPanelEnter 250ms ${t.ease}; }
      .pl-spin { animation: plSpin 0.8s linear infinite; }
      .pl-success-pop { animation: plSuccessPop 300ms ${t.ease}; }
      @keyframes plDropdown {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      html { scroll-behavior: smooth; color-scheme: light; background: #fafaf9; }
      html[data-lp-theme="dark"] { color-scheme: dark; background: #0b0c0e; }
      /* overflow-x: hidden (globals.css) turns body into a scroll container, which
         silently disables position: sticky on the nav; clip keeps the guard without that. */
      html, body { overflow-x: clip; }
      @media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }

      /* Architecture Showcase animations */
      @keyframes flowDash {
        to { stroke-dashoffset: -24; }
      }
      @keyframes nodeGlow {
        0%, 100% { box-shadow: 0 0 20px rgba(255,204,0,0.15), 0 0 60px rgba(255,204,0,0.05); }
        50% { box-shadow: 0 0 30px rgba(255,204,0,0.25), 0 0 80px rgba(255,204,0,0.10); }
      }
      @keyframes dotTravel {
        0% { offset-distance: 0%; opacity: 0; }
        10% { opacity: 1; }
        90% { opacity: 1; }
        100% { offset-distance: 100%; opacity: 0; }
      }
      @keyframes archFadeIn {
        from { opacity: 0; transform: translateY(24px) scale(0.95); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes archPathDraw {
        from { stroke-dashoffset: 200; }
        to { stroke-dashoffset: 0; }
      }
      @keyframes archDetailSlide {
        from { opacity: 0; transform: translateY(-8px); max-height: 0; }
        to { opacity: 1; transform: translateY(0); max-height: 400px; }
      }
      .arch-glow { animation: nodeGlow 3s ease-in-out infinite; }
    `}</style>
  );
}

/* ─── Theme (light by default; dark is opt-in) ──────────────────────────────
 * The choice lives in localStorage and on <html data-lp-theme>. THEME_SCRIPT
 * runs inline, before the page body is parsed, so a saved dark theme paints
 * dark from the first frame. The OS preference is deliberately ignored. */

type LandingTheme = 'light' | 'dark';
const THEME_KEY = 'partylayer:landing-theme';
const THEME_EVENT = 'partylayer:landing-theme';
const THEME_SCRIPT = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.setAttribute('data-lp-theme','dark')}catch(e){}`;

function readTheme(): LandingTheme {
  return document.documentElement.getAttribute('data-lp-theme') === 'dark' ? 'dark' : 'light';
}

function subscribeTheme(onChange: () => void): () => void {
  window.addEventListener(THEME_EVENT, onChange);
  return () => window.removeEventListener(THEME_EVENT, onChange);
}

function setLandingTheme(theme: LandingTheme): void {
  if (theme === 'dark') document.documentElement.setAttribute('data-lp-theme', 'dark');
  else document.documentElement.removeAttribute('data-lp-theme');
  try { window.localStorage.setItem(THEME_KEY, theme); } catch { /* private mode: the choice lasts this visit */ }
  window.dispatchEvent(new Event(THEME_EVENT));
}

function useLandingTheme(): LandingTheme {
  return useSyncExternalStore(subscribeTheme, readTheme, () => 'light');
}

/** Re-applies the saved theme after a client-side return to the page, and
 *  clears the attribute when leaving it, so other routes stay untouched. */
function useThemeAttribute(): void {
  useEffect(() => {
    try {
      if (window.localStorage.getItem(THEME_KEY) === 'dark' && readTheme() !== 'dark') setLandingTheme('dark');
    } catch { /* ignore */ }
    return () => document.documentElement.removeAttribute('data-lp-theme');
  }, []);
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 14.5A8.5 8.5 0 019.5 3.5a8.5 8.5 0 1011 11z" />
    </svg>
  );
}

/** Compact nav control: one icon that switches to the other theme. */
function ThemeIconButton() {
  const theme = useLandingTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className={`${styles.iconLink} ${styles.themeIcon}`} onClick={() => setLandingTheme(next)}
      aria-label={next === 'dark' ? 'Switch to dark theme' : 'Switch to light theme'}>
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}

/** Footer control: an explicit Light / Dark pair. */
function ThemeSegmented() {
  const theme = useLandingTheme();
  return (
    <div className={styles.segmented} role="group" aria-label="Theme">
      <button type="button" className={styles.segment} aria-pressed={theme === 'light'} onClick={() => setLandingTheme('light')}>
        <SunIcon /> Light
      </button>
      <button type="button" className={styles.segment} aria-pressed={theme === 'dark'} onClick={() => setLandingTheme('dark')}>
        <MoonIcon /> Dark
      </button>
    </div>
  );
}

/* ─── Background ───────────────────────────────────────────────────────── */

function Background({ children }: { children: ReactNode }) {
  return (
    <div className={styles.root}>
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.content}>{children}</div>
    </div>
  );
}

/* ─── Logo ─────────────────────────────────────────────────────────────── */

// The brand mark and wordmark, cropped to their bounds (no negative margins).
// The light wordmark for the dark theme is swapped by CSS from the html
// attribute, so it is right on first paint.
function Logo() {
  return (
    <a href="/" className={styles.logo}>
      <img className={styles.logoLight} src="/partylayer-wordmark.svg" alt="PartyLayer" width={144} height={30} draggable={false} />
      <img className={styles.logoDark} src="/partylayer-wordmark-dark.svg" alt="" width={144} height={30} draggable={false} />
    </a>
  );
}

/* ─── SVG Icons ────────────────────────────────────────────────────────── */

function GitHubIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} fill="currentColor" viewBox="0 0 24 24">
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

function NpmIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M0 7.334v8h6.666v1.332H12v-1.332h12v-8H0zm6.666 6.664H5.334v-4H3.999v4H1.335V8.667h5.331v5.331zm4 0v1.336H8.001V8.667h5.334v5.332h-2.669v-.001zm12.001 0h-1.33v-4h-1.336v4h-1.335v-4h-1.33v4h-2.671V8.667h8.002v5.331z" />
    </svg>
  );
}

function XIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} fill="currentColor" viewBox="0 0 24 24">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function BookIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z" />
      <path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z" />
    </svg>
  );
}

const INSTALL_CMD = 'npm install @partylayer/react @tanstack/react-query';

const LANDING_INTEGRATION_EXAMPLE = `import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export default function App() {
  return (
    <PartyLayerKit network="devnet" appName="My dApp">
      <ConnectButton />
    </PartyLayerKit>
  );
}`;

function CopyInstallButton() {
  const [copied, setCopied] = useState(false);
  const handleCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(INSTALL_CMD);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = INSTALL_CMD;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button type="button" onClick={handleCopy} className={styles.install} title="Copy the install command">
      <span className={styles.prompt} aria-hidden="true">$</span>
      <span className={styles.cmd}>{INSTALL_CMD}</span>
      <span className={styles.copy} data-copied={copied ? 'true' : 'false'} aria-hidden="true">
        {copied ? (
          <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        ) : (
          <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
          </svg>
        )}
      </span>
      <span className={styles.srOnly} role="status">{copied ? 'Copied' : ''}</span>
    </button>
  );
}

function ExternalIcon() {
  return (
    <svg width={12} height={12} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} style={{ opacity: 0.5 }}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width={16} height={16} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

/* ─── Syntax Highlighting (ported from the former marketing app) ──────────── */

interface Token { value: string; color?: string }

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let remaining = line;
  const patterns: [RegExp, string | undefined][] = [
    [/^(\/\/.*)/, '#64748B'],            // comments → slate-500
    [/^("[^"]*"|'[^']*'|`[^`]*`)/, '#4ADE80'],  // strings → green-400
    [/^(import|from|export|const|let|var|function|return|if|else|for|while|class|extends|new|async|await|try|catch|throw)\b/, '#C084FC'], // keywords → purple-400
    [/^(React|useState|useEffect|useCallback|useMemo|useRef|FC|ReactNode)\b/, '#60A5FA'], // types → blue-400
    [/^(\d+\.?\d*)/, '#FBBF24'],         // numbers → amber-400
    [/^(=>|===|!==|==|!=|<=|>=|&&|\|\||[+\-*/%=<>!&|^~?:])/, '#22D3EE'], // operators → cyan-400
    [/^(<\/?[A-Z][a-zA-Z0-9]*|<\/?[a-z][a-zA-Z0-9]*)/, '#F87171'], // JSX tags → red-400
    [/^([a-zA-Z_]\w*)\s*=/, '#FDBA74'],  // attributes → orange-300
    [/^(\S+|\s+)/, undefined],
  ];
  while (remaining.length > 0) {
    let matched = false;
    for (const [pattern, color] of patterns) {
      const match = remaining.match(pattern);
      if (match) {
        tokens.push({ value: match[1], color });
        remaining = remaining.slice(match[1].length);
        matched = true;
        break;
      }
    }
    if (!matched) {
      tokens.push({ value: remaining[0] });
      remaining = remaining.slice(1);
    }
  }
  return tokens;
}

function HighlightedCode({ code, showLineNumbers }: { code: string; showLineNumbers?: boolean }) {
  const lines = code.split('\n');
  return (
    <pre style={{
      margin: 0, padding: 16, overflowX: 'auto', fontFamily: t.mono,
      msOverflowStyle: 'none', scrollbarWidth: 'none',
    }}>
      <code style={{ fontSize: 14, lineHeight: 1.6, color: '#CBD5E1', display: 'table', width: '100%' }}>
        {lines.map((line, i) => (
          <div key={i} style={{ display: 'table-row' }}>
            {showLineNumbers && (
              <span style={{ display: 'table-cell', paddingRight: 16, textAlign: 'right', color: '#475569', userSelect: 'none' }}>
                {i + 1}
              </span>
            )}
            <span style={{ display: 'table-cell' }}>
              {tokenize(line).map((tok, j) => (
                <span key={j} style={tok.color ? { color: tok.color } : undefined}>{tok.value}</span>
              ))}
              {'\n'}
            </span>
          </div>
        ))}
      </code>
    </pre>
  );
}

/* ─── Reusable Styled Helpers ──────────────────────────────────────────── */

function CardHover({
  children, style, ...rest
}: { children: ReactNode; style?: React.CSSProperties; onClick?: () => void }) {
  return (
    <div
      style={{
        background: t.bg, borderRadius: t.radius.lg, border: `1px solid ${t.border}`,
        boxShadow: t.shadow.card, transition: `all 150ms ${t.ease}`,
        ...style,
      }}
      onMouseOver={e => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = t.shadow.cardHover; }}
      onMouseOut={e => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = t.shadow.card; }}
      {...rest}
    >
      {children}
    </div>
  );
}

const badge = {
  base: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', fontSize: 12, fontWeight: 500, borderRadius: 9999 } as React.CSSProperties,
  verified: { background: t.brand100, color: t.slate900 } as React.CSSProperties,
  installed: { background: '#DCFCE7', color: '#166534' } as React.CSSProperties,
  notInstalled: { background: '#F1F5F9', color: t.slate600 } as React.CSSProperties,
};

/* ─── Wallet icons ─────────────────────────────────────────────────────────
 * There is intentionally NO hand-maintained logo map here. Every wallet icon
 * comes from the registry entry (`w.icon`), which the demo serves from its own
 * static assets at `/registry/wallets/<file>` (copied from the branch's
 * `registry/` by scripts/copy-registry.mjs at predev/prebuild). The registry is
 * the single source of truth for marks; the real SDK modal falls back to that
 * same registry icon when no `walletIcons` prop is given. */

/* ─── Nav ──────────────────────────────────────────────────────────────── */

const navLinks: { label: string; href: string; badge?: string; external?: boolean }[] = [
  { label: 'Docs', href: '/docs' },
  { label: 'Demo', href: '/kit-demo' },
  { label: 'Features', href: '#features' },
  { label: 'Wallets', href: '#wallets' },
  { label: 'Quickstart', href: '#quickstart' },
  { label: 'FAQ', href: '#faq' },
  { label: 'Studio', href: 'https://studio.partylayer.xyz', badge: 'new', external: true },
];

/**
 * Live session indicator, small + unobtrusive. Reads the NEW reactive
 * session-store hook (`useAccount`) so every Vercel preview is a live integration
 * test of the session layer (status + primary party + networkId chip). Hidden
 * when fully disconnected.
 */
function SessionIndicator() {
  const { status, party, networkId, isConnected } = useAccount();
  if (status === 'disconnected') return null; // unobtrusive when there's no live session
  const color = isConnected ? '#10B981' : '#F59E0B'; // connecting/reconnecting → amber
  return (
    <div
      title={`session: ${status}`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8,
        padding: '4px 10px', borderRadius: 999,
        border: '1px solid rgba(148,163,184,0.3)', fontSize: 12,
        fontFamily: 'ui-sans-serif, system-ui, sans-serif',
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: color }} />
      <span style={{ textTransform: 'capitalize' }}>{status}</span>
      {party && (
        <span style={{ fontFamily: 'ui-monospace, monospace', opacity: 0.8 }}>{truncatePartyId(party, 6)}</span>
      )}
      {networkId && (
        <span style={{ padding: '1px 6px', borderRadius: 6, background: 'rgba(148,163,184,0.15)' }}>{networkId}</span>
      )}
    </div>
  );
}

function WalletIcon() {
  return (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
    </svg>
  );
}

function ArrowRight() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

function Nav({ onConnect }: { onConnect: () => void }) {
  const bp = useBreakpoint();
  const session = useClientSession();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const isConnected = !!session;

  // Transparent over the hero, a blurred surface with a hairline once the page moves.
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 4);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  return (
    <header className={styles.header} data-scrolled={scrolled ? 'true' : 'false'} data-menu={mobileMenuOpen ? 'open' : 'closed'}>
      <div className={styles.container}>
        <nav className={styles.nav} aria-label="Main">
          <Logo />

          <div className={styles.links}>
            {navLinks.map(link => (
              <a key={link.href} href={link.href} className={styles.link}
                {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {link.label}
                {link.badge && <span className={styles.newTag}>{link.badge}</span>}
              </a>
            ))}
          </div>

          <div className={styles.navEnd}>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="PartyLayer on GitHub" className={`${styles.iconLink} ${styles.github}`}>
              <GitHubIcon size={18} />
            </a>
            <ThemeIconButton />
            {isConnected ? (
              /* Connected: the shipped ConnectButton (identicon with the wallet
                 badge, Copy address, Disconnect). It manages its own menu. */
              <ConnectButton accountStatus={bp === 'mobile' ? 'avatar' : 'full'} />
            ) : (
              <button type="button" onClick={onConnect} className={styles.navCta}>
                <WalletIcon />
                <span className={styles.ctaLong}>Connect Wallet</span>
                <span className={styles.ctaShort}>Connect</span>
              </button>
            )}
            <button type="button" className={styles.menuButton} aria-label="Toggle navigation" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(o => !o)}>
              <svg width={20} height={20} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
                {mobileMenuOpen
                  ? <><path d="M6 6l12 12" /><path d="M6 18L18 6" /></>
                  : <><path d="M4 8h16" /><path d="M4 16h16" /></>
                }
              </svg>
            </button>
          </div>
        </nav>

        {mobileMenuOpen && (
          <div className={styles.mobileMenu}>
            {navLinks.map(link => (
              <a key={link.href} href={link.href} onClick={() => setMobileMenuOpen(false)} className={styles.mobileLink}
                {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {link.label}
                {link.badge && <span className={styles.newTag}>{link.badge}</span>}
              </a>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

/* ─── Hero ─────────────────────────────────────────────────────────────── */

function Hero({ stageSuppressed, network, networkLabel }: { stageSuppressed: boolean; network: string; networkLabel: string }) {
  return (
    <section className={styles.hero}>
      <div className={styles.container}>
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={styles.announce}>
          <GitHubIcon size={15} />
          <span>Now Open Source</span>
          <span className={styles.announceSep} aria-hidden="true" />
          <span className={styles.announceMore}>View on GitHub <ArrowRight /></span>
        </a>

        <h1 className={styles.h1}>
          One SDK for every supported{' '}
          <span className={styles.mark}>Canton wallet</span>.
        </h1>

        <p className={styles.lede}>
          CIP-0103 compliant wallet integration for Canton. One installation includes supported
          wallet runtimes and a branded Connect Wallet experience.
        </p>

        <div className={styles.actions}>
          <Link href="/docs" className={styles.primary}>
            <BookIcon size={18} /> View Documentation
          </Link>
          <CopyInstallButton />
        </div>

        <HeroStage suppressed={stageSuppressed} network={network} networkLabel={networkLabel} />
      </div>

      <RegistryBand />
    </section>
  );
}

/* ─── Product stage ────────────────────────────────────────────────────────
 * The hero's picture is the shipped product, running: a dApp window with the
 * live ConnectButton in its app bar and the real WalletModal opening inside
 * it. The window's viewport uses CSS containment, which makes it the
 * containing block of the modal's fixed overlay, so the picker opens within
 * the frame and connects for real.
 *
 * The picker opens by itself once the window is on screen and the main thread
 * is idle. Until the visitor reaches for it (pointer over the window, a tap,
 * or the keyboard button), the picker is inert: it takes no focus on page
 * load and is not announced as an open dialog. */

function HeroStage({ suppressed, network, networkLabel }: { suppressed: boolean; network: string; networkLabel: string }) {
  const { status, isConnected, party, networkId } = useAccount();
  const session = useClientSession();
  const [phase, setPhase] = useState<'idle' | 'open' | 'closed'>('idle');
  const [live, setLive] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const tapRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (phase !== 'idle') return;
    const el = wrapRef.current;
    if (!el) return;
    let timer = 0;
    let idle = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const open = () => setPhase(p => (p === 'idle' ? 'open' : p));
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(open, { timeout: 1200 });
      else timer = window.setTimeout(open, 300);
    }, { threshold: 0.2 });
    io.observe(el);
    return () => {
      io.disconnect();
      if (idle && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
      if (timer) window.clearTimeout(timer);
    };
  }, [phase]);

  // A restored session, or the nav's own picker, retires the scene's picker.
  useEffect(() => {
    if (phase === 'open' && !live && status !== 'disconnected') setPhase('closed');
  }, [phase, live, status]);
  useEffect(() => {
    if (suppressed) setPhase(p => (p === 'open' ? 'closed' : p));
  }, [suppressed]);

  const modalShown = phase === 'open' && !suppressed;

  const goLive = () => {
    if (!live) flushSync(() => setLive(true));
  };

  // A tap on the still-inert picker lands on the viewport: wake the picker,
  // then hand the click to the control under the finger.
  const onViewportClick = (e: React.MouseEvent) => {
    const tap = tapRef.current;
    tapRef.current = null;
    if (!tap || e.target !== e.currentTarget) return;
    const hit = document.elementFromPoint(tap.x, tap.y);
    const control = hit?.closest<HTMLElement>('.pl-panel button, .pl-panel a, .pl-panel input');
    if (control && viewportRef.current?.contains(control)) {
      if (control.tagName === 'INPUT') control.focus();
      else control.click();
    }
  };

  const enterWithKeyboard = () => {
    goLive();
    requestAnimationFrame(() => {
      const panel = viewportRef.current?.querySelector<HTMLElement>('.pl-panel');
      (panel?.querySelector<HTMLElement>('.pl-search input') ?? panel?.querySelector<HTMLElement>('.pl-row') ?? panel)?.focus();
    });
  };

  const reopen = () => {
    setLive(true);
    setPhase('open');
  };

  const formatted = party ? formatPartyId(party) : null;

  return (
    <div ref={wrapRef} className={styles.stageWrap}
      onPointerEnter={(e) => { if (modalShown && e.pointerType === 'mouse') goLive(); }}
    >
      {modalShown && !live && (
        <button type="button" className={styles.activate} onClick={enterWithKeyboard}>
          Try the live wallet picker
        </button>
      )}
      <div className={styles.tray}>
        <div className={styles.window}>
          <div className={styles.chrome} aria-hidden="true">
            <span className={styles.url}>
              <svg viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 5V3.75a2.5 2.5 0 015 0V5h.25c.69 0 1.25.56 1.25 1.25v3.5c0 .69-.56 1.25-1.25 1.25h-5.5C2.56 11 2 10.44 2 9.75v-3.5C2 5.56 2.56 5 3.25 5h.25zm1.25 0h2.5V3.75a1.25 1.25 0 00-2.5 0V5z" /></svg>
              yourapp.canton
            </span>
            <span className={styles.liveDot}>Live · {networkLabel}</span>
          </div>

          <div ref={viewportRef} className={styles.viewport}
            onPointerDown={(e) => { if (modalShown && !live) { tapRef.current = { x: e.clientX, y: e.clientY }; goLive(); } }}
            onClick={onViewportClick}
          >
            <div className={styles.app} inert={modalShown}>
              <div className={styles.appBar}>
                <span className={styles.appBrand}><span className={styles.appGlyph} aria-hidden="true" />Your dApp</span>
                <span className={styles.appNav} aria-hidden="true"><span /><span /><span /></span>
                <span className={styles.appEnd}>
                  <ConnectButton showNetwork="always" accountStatus="full" />
                </span>
              </div>

              <div className={styles.appBody}>
                <div className={styles.panel}>
                  {isConnected && formatted ? (
                    <>
                      <div className={styles.account}>
                        <PartyAvatar id={party!} size={44} />
                        <div style={{ minWidth: 0 }}>
                          <div className={styles.accountLabel}>Connected party</div>
                          <div className={styles.accountParty} title={formatted.full}>{formatted.short}</div>
                        </div>
                      </div>
                      <dl className={styles.facts}>
                        <dt>Wallet</dt><dd>{session?.walletId ?? '–'}</dd>
                        <dt>Network</dt><dd>{networkId ?? networkLabel}</dd>
                        <dt>Status</dt><dd style={{ textTransform: 'capitalize' }}>{status}</dd>
                      </dl>
                      <StageChart />
                    </>
                  ) : (
                    <div aria-hidden="true">
                      <span className={`${styles.skel} ${styles.skelTitle}`} />
                      <span className={`${styles.skel} ${styles.skelBig}`} />
                      <StageChart />
                    </div>
                  )}
                </div>
                <div className={styles.panel} aria-hidden="true">
                  <span className={`${styles.skel} ${styles.skelTitle}`} />
                  <div className={styles.rows}>
                    {[64, 48, 72, 56, 40].map((w, i) => (
                      <div key={i} className={styles.row}>
                        <i />
                        <span className={styles.skel} style={{ width: `${w}%` }} />
                        <span className={styles.skel} style={{ background: 'var(--lp-skel-2)' }} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {phase === 'closed' && !isConnected && status === 'disconnected' && (
                <div className={styles.empty}>
                  <p className={styles.emptyText}>Connect a wallet to continue.</p>
                  <button type="button" className={styles.ghost} onClick={reopen}>Open the wallet picker</button>
                </div>
              )}
            </div>

            {modalShown && (
              <div inert={!live}>
                <WalletModal
                  key={network}
                  isOpen
                  layout="wide"
                  onClose={() => setPhase('closed')}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function StageChart() {
  return (
    <svg className={styles.chart} viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 96 C40 90 60 70 100 74 S160 98 200 70 S270 30 310 44 S370 20 400 12 L400 120 L0 120Z" fill="currentColor" />
    </svg>
  );
}

/* ─── Registry band ────────────────────────────────────────────────────────
 * The proof for a wallet kit is the wallet list. Every mark comes from the
 * registry manifest bundled at build time, so the band paints on the server
 * with its final size: no fetch, no layout shift. */

function RegistryBand() {
  return (
    <div className={styles.band}>
      <div className={styles.container}>
        <div className={styles.bandHead}>
          <p className={styles.bandTitle}>
            <strong>{DEMO_REGISTRY_WALLETS.length}</strong> Canton wallets in the PartyLayer registry
          </p>
          <a href="#wallets" className={styles.bandLink}>All wallets <ArrowRight /></a>
        </div>
        <div className={styles.gridFrame}>
          <ul className={styles.grid}>
            {DEMO_REGISTRY_WALLETS.map(w => (
              <li key={w.id}>
                <Link href={`/wallets/${w.id}`} className={styles.cell}>
                  <img src={w.icon} alt="" width={24} height={24} loading="lazy" decoding="async" />
                  <span className={styles.cellName}>{w.name}</span>
                  {w.beta && <span className={styles.beta}>Beta</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/* ─── Architecture Showcase ────────────────────────────────────────────── */

type ArchNodeId = 'dapp' | 'hooks' | 'sdk' | 'adapters' | 'wallets';

const archNodes: { id: ArchNodeId; label: string; sub: string; icon: ReactNode; detail: ReactNode }[] = [
  {
    id: 'dapp', label: 'Your dApp', sub: 'Kit + ConnectButton',
    icon: (
      <svg width={28} height={28} fill="none" viewBox="0 0 24 24" stroke="#818CF8" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" />
      </svg>
    ),
    detail: (
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: t.fg, marginBottom: 8 }}>Quick Integration</div>
        <pre style={{
          margin: 0, padding: 12, borderRadius: 8, background: '#0F172A', fontSize: 12,
          fontFamily: t.mono, lineHeight: 1.6, overflowX: 'auto', color: '#CBD5E1',
        }}>
          <code>{LANDING_INTEGRATION_EXAMPLE}</code>
        </pre>
      </div>
    ),
  },
  {
    id: 'hooks', label: 'React Hooks', sub: 'useConnect, useSession',
    icon: (
      <svg width={28} height={28} viewBox="0 0 24 24" fill="#60A5FA">
        <path d="M12 13.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z" />
        <path d="M12 6c3.17 0 6.07.72 8.18 2.04.37.23.7.48 1 .76C22.3 9.86 23 11 23 12s-.7 2.14-1.82 3.2c-.3.28-.63.53-1 .76C18.07 17.28 15.17 18 12 18s-6.07-.72-8.18-2.04c-.37-.23-.7-.48-1-.76C1.7 14.14 1 13 1 12s.7-2.14 1.82-3.2c.3-.28.63-.53 1-.76C5.93 6.72 8.83 6 12 6zm0 1.5c-2.89 0-5.5.62-7.32 1.76-.26.16-.5.34-.72.52C3.04 10.6 2.5 11.33 2.5 12s.54 1.4 1.46 2.22c.22.18.46.36.72.52C6.5 15.88 9.11 16.5 12 16.5s5.5-.62 7.32-1.76c.26-.16.5-.34.72-.52.92-.82 1.46-1.55 1.46-2.22s-.54-1.4-1.46-2.22a7.3 7.3 0 00-.72-.52C17.5 8.12 14.89 7.5 12 7.5z" />
        <path d="M8.03 17.7c1.59 2.74 3.54 4.3 5.47 4.3.97 0 1.89-.4 2.7-1.12.54-.48 1.03-1.1 1.48-1.84.79-1.32 1.38-2.96 1.72-4.78.12-.65.2-1.32.25-2.01.07-.96.05-1.93-.06-2.87-.08-.72-.2-1.41-.37-2.06a12.3 12.3 0 00-.73-2.06c-.36-.78-.79-1.46-1.28-2.01-.74-.83-1.59-1.37-2.53-1.5-.12-.02-.24-.02-.36-.02-1.93 0-3.88 1.56-5.47 4.3-.92 1.58-1.65 3.47-2.08 5.5-.43 2.03-.53 3.97-.33 5.67.07.58.18 1.13.32 1.64.17.6.4 1.15.68 1.63.17.3.37.58.58.84zm1.3-.75c-.16-.23-.3-.48-.42-.75-.23-.52-.4-1.1-.51-1.73-.18-1.48-.1-3.23.27-5.03.39-1.84 1.06-3.57 1.89-5C12.04 1.94 13.6.5 14.5.5l.2.01c.55.08 1.07.37 1.54.85.39.44.73.98 1.03 1.63.24.51.45 1.07.62 1.68.14.52.25 1.08.32 1.67.1.81.12 1.66.06 2.51-.04.59-.12 1.19-.22 1.77-.31 1.63-.84 3.12-1.52 4.27-.37.62-.77 1.14-1.2 1.53-.6.53-1.24.78-1.83.78-1.3 0-2.86-1.44-4.36-4.51l-.32-.71z" />
        <path d="M15.97 17.7c-1.59 2.74-3.54 4.3-5.47 4.3-.97 0-1.89-.4-2.7-1.12-.54-.48-1.03-1.1-1.48-1.84-.79-1.32-1.38-2.96-1.72-4.78a20.1 20.1 0 01-.25-2.01c-.07-.96-.05-1.93.06-2.87.08-.72.2-1.41.37-2.06.24-.82.57-1.52.73-2.06.36-.78.79-1.46 1.28-2.01.74-.83 1.59-1.37 2.53-1.5.12-.02.24-.02.36-.02 1.93 0 3.88 1.56 5.47 4.3.92 1.58 1.65 3.47 2.08 5.5.43 2.03.53 3.97.33 5.67-.07.58-.18 1.13-.32 1.64-.17.6-.4 1.15-.68 1.63-.17.3-.37.58-.58.84zm-1.3-.75c.16-.23.3-.48.42-.75.23-.52.4-1.1.51-1.73.18-1.48.1-3.23-.27-5.03-.39-1.84-1.06-3.57-1.89-5C11.96 1.94 10.4.5 9.5.5l-.2.01c-.55.08-1.07.37-1.54.85-.39.44-.73.98-1.03 1.63-.24.51-.45 1.07-.62 1.68-.14.52-.25 1.08-.32 1.67-.1.81-.12 1.66-.06 2.51.04.59.12 1.19.22 1.77.31 1.63.84 3.12 1.52 4.27.37.62.77 1.14 1.2 1.53.6.53 1.24.78 1.83.78 1.3 0 2.86-1.44 4.36-4.51l.32-.71z" />
      </svg>
    ),
    detail: (
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: t.fg, marginBottom: 8 }}>Available Hooks</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {['useConnect', 'useSession', 'useDisconnect', 'useWallets', 'useSignMessage', 'usePartyLayer'].map(h => (
            <div key={h} style={{
              padding: '6px 10px', borderRadius: 6, background: '#EEF2FF',
              fontFamily: t.mono, fontSize: 12, color: '#4338CA', fontWeight: 500,
            }}>{h}()</div>
          ))}
        </div>
      </div>
    ),
  },
  {
    id: 'sdk', label: 'PartyLayer SDK', sub: 'CIP-0103 Compliant',
    icon: <img src="/favicon-new.svg" alt="PartyLayer" width={28} height={28} />,
    detail: (
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: t.fg, marginBottom: 8 }}>Core Capabilities</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {[
            { m: 'connect / disconnect', d: 'Session lifecycle management' },
            { m: 'signMessage', d: 'Arbitrary message signing' },
            { m: 'prepareExecute', d: 'Transaction preparation & execution' },
            { m: 'CIP-0103 Bridge', d: 'Native provider passthrough' },
          ].map(({ m, d }) => (
            <div key={m}>
              <code style={{ fontFamily: t.mono, fontSize: 12, color: t.brand600, fontWeight: 600 }}>{m}</code>
              <div style={{ fontSize: 11, color: t.slate500, marginTop: 1 }}>{d}</div>
            </div>
          ))}
        </div>
      </div>
    ),
  },
  {
    id: 'adapters', label: 'Adapter Layer', sub: 'Auto-detected',
    icon: (
      <svg width={28} height={28} fill="none" viewBox="0 0 24 24" stroke="#10B981" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M10.343 3.94c.09-.542.56-.94 1.11-.94h1.093c.55 0 1.02.398 1.11.94l.149.894c.07.424.384.764.78.93s.844.126 1.2-.143l.72-.533a1.125 1.125 0 011.37.104l.774.773c.394.394.48.972.104 1.37l-.533.72c-.27.356-.32.804-.143 1.2.177.396.506.71.93.78l.894.149c.542.09.94.56.94 1.11v1.093c0 .55-.398 1.02-.94 1.11l-.894.149c-.424.07-.764.384-.93.78s-.126.844.143 1.2l.533.72a1.125 1.125 0 01-.104 1.37l-.774.773c-.394.394-.972.48-1.37.104l-.72-.533c-.356-.27-.804-.32-1.2-.143-.396.177-.71.506-.78.93l-.149.894c-.09.542-.56.94-1.11.94h-1.093c-.55 0-1.02-.398-1.11-.94l-.149-.894a1.13 1.13 0 00-.78-.93c-.396-.177-.844-.126-1.2.143l-.72.533a1.125 1.125 0 01-1.37-.104l-.774-.773a1.125 1.125 0 01-.104-1.37l.533-.72c.27-.356.32-.804.143-1.2a1.13 1.13 0 00-.93-.78l-.894-.149c-.542-.09-.94-.56-.94-1.11v-1.093c0-.55.398-1.02.94-1.11l.894-.149a1.13 1.13 0 00.93-.78c.177-.396.126-.844-.143-1.2l-.533-.72a1.125 1.125 0 01.104-1.37l.774-.773a1.125 1.125 0 011.37-.104l.72.533c.356.27.804.32 1.2.143.396-.177.71-.506.78-.93l.149-.894z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    detail: (
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: t.fg, marginBottom: 8 }}>Transport Types</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {[
            { label: 'Injected', color: '#818CF8' },
            { label: 'QR Code', color: '#F472B6' },
            { label: 'Deep Link', color: '#34D399' },
            { label: 'OAuth2', color: '#FB923C' },
            { label: 'CIP-0103 Native', color: t.brand600 },
          ].map(({ label, color }) => (
            <span key={label} style={{
              padding: '4px 10px', borderRadius: 6, fontSize: 12, fontWeight: 500,
              background: `${color}14`, color, border: `1px solid ${color}30`,
            }}>{label}</span>
          ))}
        </div>
      </div>
    ),
  },
  {
    id: 'wallets', label: 'Wallets', sub: '1 integration',
    icon: (
      <svg width={28} height={28} fill="none" viewBox="0 0 24 24" stroke="#F59E0B" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
      </svg>
    ),
    detail: (
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: t.fg, marginBottom: 8 }}>Supported Wallets</div>
        <SupportedWalletsStrip />
      </div>
    ),
  },
];

function ArchitectureShowcase() {
  const bp = useBreakpoint();
  const [activeNode, setActiveNode] = useState<ArchNodeId | null>(null);
  const [hoveredNode, setHoveredNode] = useState<ArchNodeId | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const sectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setIsVisible(true); observer.disconnect(); } },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const toggleNode = (id: ArchNodeId) => setActiveNode(prev => prev === id ? null : id);
  const highlighted = hoveredNode || activeNode;

  return (
    <section ref={sectionRef} style={{ padding: responsive(bp, '56px 0 48px', '64px 0 56px', '80px 0 64px'), fontFamily: t.font }}>
      <div style={{ maxWidth: 1152, margin: '0 auto', padding: '0 24px' }}>
        {/* Header */}
        <div style={{
          textAlign: 'center', marginBottom: responsive(bp, 32, 40, 56),
          opacity: isVisible ? 1 : 0, transform: isVisible ? 'none' : 'translateY(24px)',
          transition: `all 800ms ${t.ease}`,
        }}>
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '4px 14px', borderRadius: 9999, marginBottom: 16,
            background: t.brand50, border: `1px solid ${t.brand100}`,
            fontSize: 13, fontWeight: 600, color: t.brand600, letterSpacing: '0.02em',
          }}>
            Architecture
          </div>
          <h2 style={{
            fontSize: responsive(bp, '1.75rem', '2rem', '2.5rem'), fontWeight: 700, color: t.fg,
            lineHeight: 1.15, letterSpacing: '-0.02em', marginBottom: 12,
          }}>
            How PartyLayer Works
          </h2>
          <p style={{ fontSize: bp === 'mobile' ? 15 : 17, color: t.slate500, maxWidth: 560, margin: '0 auto', lineHeight: 1.6 }}>
            From your first line of code to a connected wallet: the entire flow, abstracted.
          </p>
        </div>

        {/* Flow Diagram */}
        <div style={{ position: 'relative' }}>
          {/* Horizontal connector line (desktop only) */}
          {bp === 'desktop' && (
            <div style={{
              position: 'absolute', top: 52, left: '10%', right: '10%',
              height: 1, background: t.slate300,
              opacity: isVisible ? 1 : 0,
              transition: `opacity 800ms ${t.ease} 300ms`,
              zIndex: 0, overflow: 'hidden',
            }}>
              {isVisible && [0, 1, 2, 3].map(j => (
                <div key={j} style={{
                  position: 'absolute', top: -3, width: 7, height: 7,
                  borderRadius: '50%', background: t.brand500,
                  boxShadow: `0 0 8px ${t.brand500}`,
                  animation: `dotFlow 3.5s ${j * 0.8}s ease-in-out infinite`,
                }} />
              ))}
            </div>
          )}

          {/* Node Grid / Flex */}
          <div style={{
            display: bp === 'mobile' ? 'flex' : 'grid',
            flexDirection: bp === 'mobile' ? 'column' : undefined,
            alignItems: bp === 'mobile' ? 'center' : 'start',
            gridTemplateColumns: bp === 'desktop' ? 'repeat(5, 1fr)' : bp === 'tablet' ? 'repeat(3, 1fr)' : undefined,
            justifyItems: 'center',
            gap: bp === 'tablet' ? 16 : 0,
            position: 'relative', zIndex: 1,
          }}>
            {archNodes.map((node, i) => {
              const isActive = activeNode === node.id;
              const isHovered = hoveredNode === node.id;
              const isHighlighted = highlighted === node.id || !highlighted;
              const isSdk = node.id === 'sdk';
              const delay = i * 120;

              return (
                <div key={node.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', zIndex: isActive ? 10 : 1, minWidth: 0 }}>
                  {/* Vertical connector (mobile only) */}
                  {i > 0 && bp === 'mobile' && isVisible && (
                    <div style={{
                      width: 1, height: 28, background: t.slate300, margin: '0 auto 0',
                      opacity: isVisible ? 1 : 0,
                    }} />
                  )}

                  {/* Node Card */}
                  <button
                    onClick={() => toggleNode(node.id)}
                    onMouseEnter={() => setHoveredNode(node.id)}
                    onMouseLeave={() => setHoveredNode(null)}
                    style={{
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
                      marginTop: bp === 'desktop' ? (isSdk ? 0 : 8) : 0,
                      padding: isSdk ? '24px 20px' : '20px 16px',
                      borderRadius: isSdk ? t.radius.xl : t.radius.lg,
                      border: `1px solid ${isActive || isHovered ? (isSdk ? t.brand500 : t.slate300) : t.border}`,
                      background: isActive ? (isSdk ? t.brand50 : t.muted) : t.bg,
                      cursor: 'pointer', fontFamily: t.font, width: '100%',
                      maxWidth: bp === 'mobile' ? 280 : (isSdk ? 200 : 170),
                      boxShadow: isActive || isHovered
                        ? (isSdk ? `0 0 24px rgba(255,204,0,0.15), ${t.shadow.cardHover}` : t.shadow.cardHover)
                        : t.shadow.card,
                      transform: isVisible
                        ? (isHovered ? 'translateY(-4px)' : 'none')
                        : 'translateY(24px) scale(0.95)',
                      opacity: isVisible ? (isHighlighted ? 1 : 0.5) : 0,
                      transition: `all 500ms ${t.ease} ${delay}ms`,
                      position: 'relative', overflow: 'visible',
                    }}
                  >
                    {/* CIP badge for SDK */}
                    {isSdk && (
                      <div style={{
                        position: 'absolute', top: -10, left: '50%', transform: 'translateX(-50%)',
                        padding: '2px 10px', borderRadius: 9999,
                        background: t.brand500, fontSize: 10, fontWeight: 700,
                        color: '#0B0F1A', letterSpacing: '0.05em', whiteSpace: 'nowrap',
                      }}>
                        CIP-0103
                      </div>
                    )}

                    {/* Icon */}
                    <div style={{
                      width: isSdk ? 56 : 48, height: isSdk ? 56 : 48,
                      borderRadius: isSdk ? 16 : 12,
                      background: isSdk ? t.brand50 : t.muted,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: `1px solid ${isSdk ? t.brand100 : t.border}`,
                    }}>
                      {node.icon}
                    </div>

                    {/* Label */}
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: isSdk ? 16 : 14, fontWeight: 600, color: t.fg, lineHeight: 1.3 }}>
                        {node.label}
                      </div>
                      <div style={{ fontSize: 12, color: t.slate500, marginTop: 2 }}>
                        {node.sub}
                      </div>
                    </div>

                    {/* Expand indicator */}
                    <div style={{
                      width: 20, height: 20, borderRadius: '50%',
                      background: isActive ? t.brand500 : t.muted,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      transition: `all 200ms ${t.ease}`,
                      transform: isActive ? 'rotate(180deg)' : 'none',
                    }}>
                      <svg width={10} height={10} fill="none" viewBox="0 0 24 24"
                        style={{ stroke: isActive ? t.fg : t.slate400 }} strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </button>

                  {/* Detail Panel, smooth expand/collapse */}
                  <div style={{
                    overflow: 'hidden',
                    maxHeight: isActive ? 400 : 0,
                    opacity: isActive ? 1 : 0,
                    marginTop: isActive ? 12 : 0,
                    transition: `max-height 350ms ${t.ease}, opacity 250ms ${t.ease}, margin-top 350ms ${t.ease}`,
                    width: '100%',
                    maxWidth: bp === 'mobile' ? 320 : undefined,
                  }}>
                    <div style={{
                      padding: 16, borderRadius: t.radius.md,
                      background: 'rgba(255,255,255,0.95)',
                      backdropFilter: 'blur(12px)',
                      border: `1px solid ${t.border}`,
                      boxShadow: t.shadow.modal,
                    }}>
                      {node.detail}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom flow label */}
          <div style={{
            display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8,
            marginTop: bp === 'mobile' ? 24 : 40, opacity: isVisible ? 1 : 0,
            transition: `opacity 800ms ${t.ease} 800ms`,
          }}>
            <div style={{ width: 40, height: 1, background: t.slate300 }} />
            <span style={{ fontSize: 13, color: t.slate400, fontWeight: 500 }}>
              Click any node to explore
            </span>
            <div style={{ width: 40, height: 1, background: t.slate300 }} />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── ProofBar (ported from the former marketing app) ─────────────────────── */

const proofItems = [
  {
    icon: (
      <svg width={24} height={24} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" />
      </svg>
    ),
    title: 'Open Source',
    description: 'MIT licensed. View, fork, and contribute on GitHub.',
  },
  {
    icon: (
      <svg width={24} height={24} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
      </svg>
    ),
    title: 'Registry-Backed',
    description: 'Schema-validated wallet registry, published in public and served from one origin.',
  },
  {
    icon: (
      <svg width={24} height={24} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
      </svg>
    ),
    title: 'Multi-Wallet',
    description: 'Supported wallet runtimes included. Availability follows your network, channel and application configuration.',
  },
  {
    icon: (
      <svg width={24} height={24} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
      </svg>
    ),
    title: 'CIP-0103 Standard',
    description: 'Full CIP-0103 compliance with a typed provider interface, native requests and events. Available operations follow the connected wallet’s capabilities.',
  },
  {
    icon: (
      <svg width={24} height={24} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 7.5l3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0021 18V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v12a2.25 2.25 0 002.25 2.25z" />
      </svg>
    ),
    title: 'TypeScript-First',
    description: 'Branded types, strict mode, and full IntelliSense for every API surface.',
  },
  {
    icon: (
      <svg width={24} height={24} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.098 19.902a3.75 3.75 0 005.304 0l6.401-6.402M6.75 21A3.75 3.75 0 013 17.25V4.125C3 3.504 3.504 3 4.125 3h5.25c.621 0 1.125.504 1.125 1.125V18a3.75 3.75 0 01-3.75 3.75zM19.5 7.125v5.25c0 .621-.504 1.125-1.125 1.125h-5.25a1.125 1.125 0 01-1.125-1.125v-5.25c0-.621.504-1.125 1.125-1.125h5.25c.621 0 1.125.504 1.125 1.125z" />
      </svg>
    ),
    title: 'Theme System',
    description: 'Light, dark, and auto themes with fully customizable design tokens.',
  },
];

function ProofBar() {
  const bp = useBreakpoint();
  return (
    <section id="features" style={{ padding: responsive(bp, '48px 0', '56px 0', '64px 0'), borderTop: `1px solid ${t.border}`, fontFamily: t.font }}>
      <div style={{ maxWidth: 1152, margin: '0 auto', padding: '0 24px' }}>
        {/* Feature Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: responsive(bp, '1fr', 'repeat(2, 1fr)', 'repeat(3, 1fr)'), gap: bp === 'mobile' ? 16 : 24 }}>
          {proofItems.map((item, i) => (
            <CardHover key={i} style={{ padding: 20 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
                <div style={{
                  flexShrink: 0, width: 48, height: 48, borderRadius: t.radius.md,
                  background: t.brand50, color: t.brand600,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  {item.icon}
                </div>
                <div>
                  <h3 style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.4, color: t.fg, margin: '0 0 4px' }}>{item.title}</h3>
                  <p style={{ fontSize: 14, lineHeight: 1.5, color: t.slate500, margin: 0 }}>{item.description}</p>
                </div>
              </div>
            </CardHover>
          ))}
        </div>

        {/* Badges */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 16, marginTop: 40 }}>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '8px 16px', borderRadius: t.radius.md,
              background: t.muted, color: t.fg, textDecoration: 'none', fontSize: 14, fontWeight: 500,
              transition: `background 150ms ${t.ease}`,
            }}
            onMouseOver={e => { e.currentTarget.style.background = t.muted2; }}
            onMouseOut={e => { e.currentTarget.style.background = t.muted; }}
          >
            <GitHubIcon size={20} />
            <span>Star on GitHub</span>
          </a>
          <a href={NPM_URL} target="_blank" rel="noopener noreferrer"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '8px 16px', borderRadius: t.radius.md,
              background: t.muted, color: t.fg, textDecoration: 'none', fontSize: 14, fontWeight: 500,
              transition: `background 150ms ${t.ease}`,
            }}
            onMouseOver={e => { e.currentTarget.style.background = t.muted2; }}
            onMouseOut={e => { e.currentTarget.style.background = t.muted; }}
          >
            <NpmIcon size={20} />
            <span>@partylayer/sdk</span>
          </a>
        </div>
      </div>
    </section>
  );
}


/* ─── How It Works (ported from the former marketing app) ─────────────────── */


/* ─── Wallet Grid (ported from the former marketing app) ──────────────────── */

function WalletGrid() {
  const bp = useBreakpoint();
  const registryWallets = useRegistryWallets(); // dynamic: every registry wallet appears
  return (
    <section id="wallets" style={{ padding: responsive(bp, '56px 0', '64px 0', '80px 0'), borderTop: `1px solid ${t.border}`, fontFamily: t.font }}>
      <div style={{ maxWidth: 1152, margin: '0 auto', padding: '0 24px' }}>
        {/* Section Header */}
        <div style={{ textAlign: 'center', marginBottom: responsive(bp, 32, 40, 56) }}>
          <h2 style={{ fontSize: responsive(bp, '1.5rem', '1.75rem', '2rem'), lineHeight: 1.2, letterSpacing: '-0.015em', fontWeight: 700, color: t.fg, marginBottom: 12 }}>
            Supported wallets
          </h2>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: t.slate500, maxWidth: 520, margin: '0 auto' }}>
            Canton wallets in the PartyLayer registry, with beta integrations marked below.
          </p>
        </div>

        {/* Wallet Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: responsive(bp, '1fr', 'repeat(2, minmax(0, 1fr))', 'repeat(5, minmax(0, 1fr))'), gridAutoRows: '1fr', gap: bp === 'mobile' ? 16 : 24 }}>
          {registryWallets.map(wallet => (
            <CardHover key={wallet.id} style={{ padding: 20, cursor: 'pointer', height: '100%', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              {/* Logo */}
              <div style={{ width: 56, height: 56, borderRadius: t.radius.lg, marginBottom: 16, overflow: 'hidden' }}>
                <img src={registryIconUrl(wallet.icon ?? '')} alt={`${wallet.name} logo`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>

              {/* Name & Badge: flexWrap so a long single-word name (e.g.
                  "WalletConnect") drops the badge to the next line instead of
                  overflowing the card; badge never shrinks. Robust for any
                  registry name length. */}
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                <h3 style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.4, color: t.fg, margin: 0, minWidth: 0 }}>{wallet.name}</h3>
                {wallet.beta && (
                  <span style={{ ...badge.base, ...badge.verified, flexShrink: 0 }}>Beta</span>
                )}
              </div>

              {/* Description: flex:1 so the transport row pins to the bottom and
                  all cards equalize height regardless of description length. */}
              <p style={{ fontSize: 14, lineHeight: 1.5, color: t.slate500, marginBottom: 12, marginTop: 0, flex: 1 }}>
                {cardDescription(wallet)}
              </p>

              {/* Transport */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, color: t.slate400 }}>{transportLabel(wallet)}</span>
              </div>
              <div style={{ fontSize: 12, color: t.slate500, marginTop: 8 }}>
                {wallet.supportedNetworks?.join(', ')}
              </div>
              <Link href={`/wallets/${wallet.id}`} style={{ color: t.fg, fontSize: 13, marginTop: 12 }}>Integration details →</Link>
            </CardHover>
          ))}
        </div>

        {/* Registry Note */}
        <div style={{ marginTop: 40, textAlign: 'center' }}>
          <p style={{ fontSize: 14, lineHeight: 1.5, color: t.slate500 }}>
            Wallet providers can apply for registry inclusion.{' '}
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer"
              style={{ color: t.brand600, textDecoration: 'underline', textUnderlineOffset: 2 }}
              onMouseOver={e => { (e.target as HTMLElement).style.color = t.brand500; }}
              onMouseOut={e => { (e.target as HTMLElement).style.color = t.brand600; }}
            >
              Learn more →
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}

/* ─── Developer Quickstart (ported from the former marketing app) ─────────── */

const codeTabs = [
  {
    id: 'install',
    label: 'Install',
    code: `npm install @partylayer/react @tanstack/react-query

# or with yarn
yarn add @partylayer/react @tanstack/react-query

# or with pnpm
pnpm add @partylayer/react @tanstack/react-query`,
  },
  {
    id: 'react',
    label: 'React Setup',
    code: `import { PartyLayerKit, ConnectButton } from '@partylayer/react';

function App() {
  return (
    <PartyLayerKit network="devnet" appName="My dApp" theme="auto">
      <ConnectButton />
      <main>My Canton dApp</main>
    </PartyLayerKit>
  );
}`,
  },
  {
    id: 'vanilla',
    label: 'Vanilla JS',
    code: `import { createPartyLayer } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My dApp' },
});

// Load available wallets before the user starts a popup connection.
const wallets = await client.listWallets();
for (const wallet of wallets) {
  const button = document.createElement('button');
  button.textContent = wallet.name;
  button.onclick = () => {
    void client.connect({ walletId: wallet.walletId })
      .then(session => console.log(session.partyId))
      .catch(console.error);
  };
  document.body.append(button);
}`,
  },
  {
    id: 'cip0103',
    label: 'CIP-0103',
    code: `import { usePartyLayer } from '@partylayer/react';

// Render inside PartyLayerKit after connecting a wallet.
function WalletAccounts() {
  const client = usePartyLayer();
  const readAccounts = async () => {
    const accounts = await client.asProvider().request({ method: 'listAccounts' });
    console.log(accounts);
  };
  return <button onClick={readAccounts}>Read connected accounts</button>;
}`,
  },
];

function DeveloperQuickstart() {
  const bp = useBreakpoint();
  const [activeTab, setActiveTab] = useState('install');
  const [copied, setCopied] = useState(false);
  const tab = codeTabs.find(c => c.id === activeTab)!;

  const handleCopy = () => {
    void navigator.clipboard.writeText(tab.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <section id="quickstart" style={{ padding: responsive(bp, '56px 0', '64px 0', '80px 0'), background: 'var(--lp-wash)', borderTop: `1px solid ${t.border}`, fontFamily: t.font }}>
      <div style={{ maxWidth: 768, margin: '0 auto', padding: '0 24px' }}>
        {/* Section Header */}
        <div style={{ textAlign: 'center', marginBottom: bp === 'mobile' ? 24 : 40 }}>
          <h2 style={{ fontSize: responsive(bp, '1.5rem', '1.75rem', '2rem'), lineHeight: 1.2, letterSpacing: '-0.015em', fontWeight: 700, color: t.fg, marginBottom: 12 }}>
            Developer quickstart
          </h2>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: t.slate500, maxWidth: 480, margin: '0 auto' }}>
            Add wallet connectivity to your Canton dapp in minutes.
          </p>
        </div>

        {/* Code Block */}
        <div style={{
          background: t.bg, borderRadius: t.radius.lg, border: `1px solid ${t.border}`,
          boxShadow: t.shadow.card, overflow: 'hidden',
        }}>
          {/* Tab Headers */}
          <div style={{ display: 'flex', borderBottom: `1px solid ${t.border}` }}>
            {codeTabs.map(ct => (
              <button key={ct.id} onClick={() => { setActiveTab(ct.id); setCopied(false); }}
                style={{
                  flex: 1, padding: responsive(bp, '10px 8px', '12px 14px', '12px 16px'), fontSize: responsive(bp, 12, 13, 14), fontWeight: 500,
                  background: activeTab === ct.id ? t.muted : 'transparent',
                  color: activeTab === ct.id ? t.fg : t.slate500,
                  borderBottom: activeTab === ct.id ? `2px solid ${t.brand500}` : '2px solid transparent',
                  border: 'none', borderTop: 'none', borderLeft: 'none', borderRight: 'none',
                  cursor: 'pointer', fontFamily: t.font,
                  transition: `color 150ms ${t.ease}`,
                  marginBottom: activeTab === ct.id ? -1 : 0,
                }}>
                {ct.label}
              </button>
            ))}
          </div>

          {/* Code Content */}
          <div style={{ position: 'relative' }}>
            {/* Copy Button */}
            <button
              onClick={handleCopy}
              style={{
                position: 'absolute', right: 8, top: 8, zIndex: 2,
                padding: 6, borderRadius: t.radius.sm, border: 'none', cursor: 'pointer',
                background: 'transparent', color: copied ? '#4ADE80' : t.slate400,
                transition: `all 150ms ${t.ease}`,
              }}
              onMouseOver={e => { if (!copied) { e.currentTarget.style.color = '#E2E8F0'; e.currentTarget.style.background = t.slate700; } }}
              onMouseOut={e => { if (!copied) { e.currentTarget.style.color = t.slate400; e.currentTarget.style.background = 'transparent'; } }}
              aria-label={copied ? 'Copied!' : 'Copy code'}
            >
              {copied ? (
                <svg width={16} height={16} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              ) : (
                <svg width={16} height={16} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
              )}
            </button>

            <div style={{ background: '#0F172A', borderRadius: 0, overflow: 'hidden', borderTop: `1px solid #1E293B` }}>
              <HighlightedCode code={tab.code} showLineNumbers />
            </div>
          </div>
        </div>

        {/* Quick Links */}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: bp === 'mobile' ? 12 : 16, marginTop: bp === 'mobile' ? 24 : 32, flexDirection: bp === 'mobile' ? 'column' : 'row' }}>
          <Link href="/docs"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: responsive(bp, '10px 16px', '10px 20px', '10px 20px'), borderRadius: t.radius.sm,
              background: t.brand500, color: '#0B0F1A', fontWeight: 600, fontSize: 14, textDecoration: 'none',
              transition: `background 150ms ${t.ease}`,
            }}
            onMouseOver={e => { e.currentTarget.style.background = t.brand600; }}
            onMouseOut={e => { e.currentTarget.style.background = t.brand500; }}
          >
            <svg width={16} height={16} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            </svg>
            Full Documentation
          </Link>
          <Link href="/kit-demo"
            style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: responsive(bp, '10px 16px', '10px 20px', '10px 20px'), borderRadius: t.radius.sm,
              border: `1px solid ${t.border}`, color: t.fg, fontWeight: 600, fontSize: 14, textDecoration: 'none',
              transition: `all 150ms ${t.ease}`,
            }}>
            <svg width={16} height={16} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
            </svg>
            Interactive Demo
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ─── Demo CTA (replaces interactive Demo, links to /kit-demo) ────────── */

function DemoCTA({ onConnect, networkControl }: {
  onConnect: () => void;
  networkControl: DemoNetworkControl;
}) {
  const bp = useBreakpoint();
  return (
    <section id="demo" style={{ padding: responsive(bp, '56px 0', '64px 0', '80px 0'), borderTop: `1px solid ${t.border}`, fontFamily: t.font }}>
      <div style={{ maxWidth: 768, margin: '0 auto', padding: '0 24px' }}>
        {/* Section Header */}
        <div style={{ textAlign: 'center', marginBottom: bp === 'mobile' ? 24 : 40 }}>
          <h2 style={{ fontSize: responsive(bp, '1.5rem', '1.75rem', '2rem'), lineHeight: 1.2, letterSpacing: '-0.015em', fontWeight: 700, color: t.fg, marginBottom: 12 }}>
            Interactive demo
          </h2>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: t.slate500, maxWidth: 480, margin: '0 auto' }}>
            Choose a Canton network and open the wallet picker.
          </p>
        </div>

        {/* Demo Card */}
        <div style={{
          background: t.bg, borderRadius: t.radius.lg, border: `1px solid ${t.border}`,
          boxShadow: t.shadow.card, overflow: 'hidden',
        }}>
          <div style={{ padding: responsive(bp, 16, 24, 32) }}>
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              padding: responsive(bp, 20, 28, 32), borderRadius: t.radius.lg, background: 'var(--lp-wash-2)', border: `1px solid ${t.border}`,
            }}>
              {/* Icon */}
              <div style={{
                width: 64, height: 64, margin: '0 auto 16px', borderRadius: t.radius.xl,
                background: t.brand100, display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width={32} height={32} fill="none" viewBox="0 0 24 24" style={{ stroke: t.brand600 }} strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
                </svg>
              </div>

              <h4 style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.4, color: t.fg, margin: '0 0 8px' }}>Your dApp</h4>
              <div style={{ margin: '4px 0 16px' }}>
                <DemoNetworkSelector {...networkControl} />
              </div>

              <button onClick={onConnect}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8,
                  padding: '14px 36px', borderRadius: t.radius.sm,
                  fontSize: 16, fontWeight: 600, color: '#0B0F1A', border: 'none', cursor: 'pointer',
                  background: t.brand500, boxShadow: t.shadow.button, fontFamily: t.font,
                  transition: `all 150ms ${t.ease}`,
                }}
                onMouseOver={e => { e.currentTarget.style.background = t.brand600; e.currentTarget.style.boxShadow = t.shadow.buttonHover; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                onMouseOut={e => { e.currentTarget.style.background = t.brand500; e.currentTarget.style.boxShadow = t.shadow.button; e.currentTarget.style.transform = 'none'; }}
              >
                <svg width={20} height={20} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
                </svg>
                Connect Wallet
              </button>

              {/* Live session indicator, shown here, in the interactive demo, only
                  while connected (where developers exercise the session features). */}
              <div style={{ marginTop: 16, display: 'flex', justifyContent: 'center' }}>
                <SessionIndicator />
              </div>

              <p style={{ marginTop: 16, fontSize: 12, color: t.slate400 }}>
                Select a wallet, see the connecting animation, and get a success confirmation
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── FAQ (ported from the former marketing app) ──────────────────────────── */

const faqItems = [
  {
    question: 'How do I add Canton wallets to my React app?',
    answer: 'Wrap your app with PartyLayerKit and render ConnectButton. Users get a wallet picker and account menu that you can theme to match your app. PartyLayer discovers CIP-0103 wallets and shows the options available on your chosen Canton network.',
    link: { href: '/docs/quick-start', label: 'Read the React quickstart' },
  },
  {
    question: 'Is PartyLayer open source?',
    answer: 'Yes! PartyLayer is fully open source under the MIT license. You can view the source code, submit issues, and contribute on GitHub. We believe in transparency and community-driven development.',
  },
  {
    question: 'How does registry verification work?',
    answer: 'The registry is a JSON manifest of wallet metadata, served from a single HTTPS origin and published from a public repository, so every change to it is visible in commit history. Each entry is validated against a JSON Schema on every build, and a gate blocks the removal of a wallet\'s CIP-0103 native flag, because losing that flag silently downgrades how the SDK detects it. The client also supports Ed25519 signature verification, but that path only runs when a consumer configures registryPublicKeys, and no signature is published today. Treat the registry as a version-controlled list served over TLS, not as a cryptographically attested one.',
  },
  {
    question: 'Which networks are supported?',
    answer: 'PartyLayer supports all Canton networks including mainnet, testnet, and devnet environments. Choose the target network explicitly. The catalog filters wallets by network support, while the account UI reports the wallet\'s actual network and guards incompatible operations.',
  },
  {
    question: 'What error codes should I handle?',
    answer: 'Common error codes include WALLET_NOT_INSTALLED (wallet app not detected), USER_REJECTED (user declined connection), SESSION_EXPIRED (session timed out), and TRANSPORT_ERROR (communication failure). All errors are typed and documented in the SDK.',
  },
  {
    question: 'How is security tested?',
    answer: 'The suite covers origin allowlisting and session binding, transport handling, and registry schema validation, and it runs on every build. Registry signature verification is implemented in the client but is not exercised in production, because no signature is published and nothing configures registryPublicKeys. See the security checklist in the docs for what is enforced today.',
  },
  {
    question: 'How do I add a new wallet to the registry?',
    answer: 'Wallet providers can apply for registry inclusion by submitting a pull request to the PartyLayer repository. Use the generic CIP-0103 announce or official provider-adapter path, provide registry metadata, and run conformance checks. No new PartyLayer-specific wallet package is required. See the generic provider guide in our docs.',
  },
];

function FAQ() {
  const bp = useBreakpoint();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" style={{ padding: responsive(bp, '56px 0', '64px 0', '80px 0'), borderTop: `1px solid ${t.border}`, fontFamily: t.font }}>
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '0 24px' }}>
        {/* Section Header */}
        <div style={{ textAlign: 'center', marginBottom: bp === 'mobile' ? 32 : 56 }}>
          <h2 style={{ fontSize: responsive(bp, '1.5rem', '1.75rem', '2rem'), lineHeight: 1.2, letterSpacing: '-0.015em', fontWeight: 700, color: t.fg, marginBottom: 12 }}>
            Frequently asked questions
          </h2>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: t.slate500 }}>
            Everything you need to know about PartyLayer.
          </p>
        </div>

        {/* FAQ Items */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {faqItems.map((item, i) => {
            const isOpen = openIndex === i;
            return (
              <div key={i} style={{
                borderRadius: t.radius.lg, border: `1px solid ${isOpen ? 'rgba(255,204,0,0.3)' : t.border}`,
                background: isOpen ? 'var(--lp-brand-50)' : t.bg, overflow: 'hidden',
                transition: `all 150ms ${t.ease}`,
              }}>
                <button
                  onClick={() => setOpenIndex(isOpen ? null : i)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: 20, textAlign: 'left', border: 'none', cursor: 'pointer',
                    background: 'transparent', fontFamily: t.font,
                  }}
                  aria-expanded={isOpen}
                >
                  <span style={{ fontSize: 16, fontWeight: 500, lineHeight: 1.6, color: t.fg, paddingRight: 16 }}>
                    {item.question}
                  </span>
                  <span style={{
                    flexShrink: 0, width: 24, height: 24, borderRadius: t.radius.sm,
                    background: t.muted, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    transform: isOpen ? 'rotate(180deg)' : 'none',
                    transition: `transform 150ms ${t.ease}`,
                    color: t.slate500,
                  }}>
                    <ChevronDown />
                  </span>
                </button>

                <div style={{
                  overflow: 'hidden',
                  maxHeight: isOpen ? 384 : 0,
                  transition: `all 220ms ${t.ease}`,
                }}>
                  <div style={{ padding: '0 20px 20px' }}>
                    <p style={{ fontSize: 16, lineHeight: 1.6, color: t.slate600, margin: 0 }}>
                      {item.answer}
                      {item.link && <> <a href={item.link.href} style={{ color: 'var(--lp-link)' }}>{item.link.label}</a>.</>}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* CTA */}
        <div style={{ marginTop: 40, textAlign: 'center' }}>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: t.slate500 }}>
            Still have questions?{' '}
            <a href={`${GITHUB_URL}/discussions`} target="_blank" rel="noopener noreferrer"
              style={{ color: t.brand600, textDecoration: 'underline', textUnderlineOffset: 2 }}
              onMouseOver={e => { (e.target as HTMLElement).style.color = t.brand500; }}
              onMouseOut={e => { (e.target as HTMLElement).style.color = t.brand600; }}
            >
              Start a discussion on GitHub
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}

/* ─── Footer (ported from the former marketing app) ───────────────────────── */

const footerLinks = [
  { label: 'Tokenization demo', href: 'https://tokenization.partylayer.xyz' },
  { label: 'DvP demo', href: 'https://dvp.partylayer.xyz' },
  { label: 'GitHub', href: GITHUB_URL },
  { label: 'npm', href: NPM_URL },
  { label: 'X', href: 'https://x.com/partylayerkit' },
  { label: 'Issues', href: `${GITHUB_URL}/issues` },
  { label: 'Discussions', href: `${GITHUB_URL}/discussions` },
  { label: 'License', href: `${GITHUB_URL}/blob/main/LICENSE` },
];

function Footer() {
  const bp = useBreakpoint();
  const year = new Date().getFullYear();

  return (
    <footer style={{ borderTop: `1px solid ${t.border}`, background: 'var(--lp-wash)', fontFamily: t.font }}>
      <div style={{ maxWidth: 1152, margin: '0 auto', padding: responsive(bp, '32px 24px', '40px 24px', '48px 24px') }}>
        <div style={{ display: 'grid', gridTemplateColumns: bp === 'mobile' ? '1fr' : '1fr 1fr', gap: bp === 'mobile' ? 24 : 32, alignItems: bp === 'mobile' ? 'flex-start' : 'center' }}>
          {/* Branding */}
          <div style={{ textAlign: bp === 'mobile' ? 'center' : 'left' }}>
            <Logo />
            <p style={{ marginTop: 16, fontSize: bp === 'mobile' ? 14 : 16, lineHeight: 1.6, color: t.slate500, maxWidth: 360, margin: bp === 'mobile' ? '16px auto 0' : undefined }}>
              One integration for supported Canton wallets. Open source, registry-backed, and built for developers.
            </p>
          </div>

          {/* Links */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 24px', justifyContent: bp === 'mobile' ? 'center' : 'flex-end' }}>
            {footerLinks.map(link => (
              <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  fontSize: 14, fontWeight: 500, color: t.slate500, textDecoration: 'none',
                  transition: `color 150ms ${t.ease}`,
                }}
                onMouseOver={e => { (e.currentTarget).style.color = t.fg; }}
                onMouseOut={e => { (e.currentTarget).style.color = t.slate500; }}
              >
                {link.label === 'X' ? <XIcon size={16} /> : link.label}
                {link.label !== 'X' && <ExternalIcon />}
              </a>
            ))}
          </div>
        </div>

        {/* Bottom Bar */}
        <div style={{ marginTop: bp === 'mobile' ? 24 : 40, paddingTop: bp === 'mobile' ? 20 : 24, borderTop: `1px solid ${t.border}` }}>
          <div style={{ display: 'flex', flexDirection: bp === 'mobile' ? 'column' : 'row', justifyContent: bp === 'mobile' ? 'center' : 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
            <p style={{ fontSize: 14, color: t.slate400, margin: 0 }}>
              &copy; {year} PartyLayer. MIT License.
            </p>

            <ThemeSegmented />

            {/* Built by Cayvox Labs */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 14, color: t.slate400 }}>
              <span>Built by</span>
              <a href="https://cayvox.com" target="_blank" rel="noopener noreferrer"
                style={{ display: 'inline-flex', alignItems: 'center', fontWeight: 500, textDecoration: 'none' }}
              >
                <img
                  src="/Cayvox Logo gradian.svg"
                  alt="Cayvox Labs"
                  draggable={false}
                  style={{ height: 90, marginTop: -30, marginBottom: -30, marginLeft: -10 }}
                />
              </a>
            </div>
          </div>

          {/* Contact */}
          <div style={{ marginTop: 16, textAlign: bp === 'mobile' ? 'center' : 'right' }}>
            <a href="mailto:info@cayvox.com"
              style={{ fontSize: 14, color: t.slate400, textDecoration: 'none', transition: `color 150ms ${t.ease}` }}
              onMouseOver={e => { (e.target as HTMLElement).style.color = t.brand600; }}
              onMouseOut={e => { (e.target as HTMLElement).style.color = t.slate400; }}
            >
              info@cayvox.com
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}

/* ─── Page ─────────────────────────────────────────────────────────────── */

const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqItems.map(item => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.link ? `${item.answer} ${item.link.label}.` : item.answer,
    },
  })),
};

function LandingContent({ networkControl }: { networkControl: DemoNetworkControl }) {
  const [modalOpen, setModalOpen] = useState(false);
  // Once the nav's picker has opened, the hero scene's own picker steps aside,
  // so the page never holds two open connect dialogs.
  const [navPickerUsed, setNavPickerUsed] = useState(false);

  const openModal = () => { setNavPickerUsed(true); setModalOpen(true); };

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <GlobalStyles />
      <Background>
        <Nav onConnect={openModal} />
        <main>
          <Hero stageSuppressed={navPickerUsed} network={networkControl.network} networkLabel={networkControl.networkLabel} />
          <ArchitectureShowcase />
          <ProofBar />
          <WalletGrid />
          <DeveloperQuickstart />
          <div style={{ maxWidth: 1100, margin: '0 auto', padding: '0 24px 32px', display: 'flex', flexWrap: 'wrap', gap: 20 }}>
            <a href="/docs/quick-start" style={{ color: 'var(--lp-link)' }}>React and Next.js quickstart →</a>
            <a href="/docs/integration-support" style={{ color: 'var(--lp-link)' }}>Get integration help →</a>
          </div>
          <DemoCTA onConnect={openModal} networkControl={networkControl} />
          <FAQ />
        </main>
        <Footer />
      </Background>
      <WalletModal
        key={networkControl.network}
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onConnect={() => setModalOpen(false)}
      />
    </>
  );
}

// Apex session config. Only NON-DEFAULT options are set:
//   • reconnect: exponential-backoff reconnect on transient drops (the store
//     default is DISABLED).
//   • broadcast: multi-tab session sync (the store default is OFF).
// storage + persistSnapshot are intentionally OMITTED: the kit maintains an
// in-memory live projection of the SDK provider. Native restoration validates the
// wallet-owned identity; a UI cache never authorizes a connection. Module-level constant → referentially stable (the Kit rebuilds the store
// when sessionOptions changes identity), so no useMemo needed.
const APEX_SESSION_OPTIONS: Partial<SessionStoreOptions> = {
  reconnect: DEFAULT_RETRY_POLICY,
  broadcast: true,
};

export default function Home() {
  const networkControl = useDemoNetwork();
  // The kit follows the page's chosen theme, never the OS.
  const theme = useLandingTheme();
  useThemeAttribute();
  // `?layout=wide` shows the two-pane picker; compact is the default.
  const [layout] = useConnectLayoutParam();
  const { network } = networkControl;
  // No mount gate: PartyLayerKit renders server-side in its disconnected state
  // (session restore runs in a mount effect, not during render, so the first
  // client render matches the server's disconnected paint, no hydration mismatch).
  // This lets the apex (H1, hero, all static copy) paint from the server for SEO,
  // and removes the prior loading-skeleton flash.
  return (
    <PartyLayerKit
      network={network}
      channel="beta"
      walletIcons={DEMO_WALLET_ICONS}
      appName="PartyLayer"
      appIcon="/favicon-new.svg"
      walletOrder={CANONICAL_WALLET_ORDER}
      theme={theme}
      additionalAdapters={DEMO_ADDITIONAL_ADAPTERS} walletConnect={DEMO_WALLET_CONNECT}
      registryUrl="/registry"
      sessionOptions={APEX_SESSION_OPTIONS}
      layout={layout}
    >
      <LandingContent networkControl={networkControl} />
    </PartyLayerKit>
  );
}
