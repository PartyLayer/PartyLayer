'use client';

import { useConnectLayoutParam } from '../lib/connect-layout-param';
import { useState, useRef, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
// Note: useClientSession = the legacy SDK-layer getter (partyId/walletId here);
// useAccount = the new reactive session-store hook (the live session indicator).
import { PartyLayerKit, WalletModal, useClientSession, ConnectButton, truncatePartyId, useAccount, PartyAvatar, formatPartyId } from '@partylayer/react';
import { flushSync } from 'react-dom';
import styles from './landing.module.css';
import sx from './sections.module.css';
import { DEFAULT_RETRY_POLICY, type SessionStoreOptions } from '@partylayer/session';
import { buildDemoAdapters } from '../lib/canton-demo-adapter';
import { WC_METADATA, wcProjectId } from '../lib/walletconnect-demo';

import { CANONICAL_WALLET_ORDER } from '../lib/wallet-order';
import { DEMO_WALLET_ICONS, DEMO_REGISTRY_WALLETS } from '../lib/demo-registry';
import { useBreakpoint } from './hooks/useBreakpoint';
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

/* ─── Wallet labels ────────────────────────────────────────────────────── */

type RegWallet = {
  id: string;
  name: string;
  description?: string;
  adapter?: { transport?: string };
  installation?: { windowProperty?: string; deeplink?: string; oauth?: boolean; scriptTag?: string };
};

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
      <img className={styles.logoDark} src="/partylayer-wordmark-dark.svg" alt="PartyLayer" width={144} height={30} draggable={false} />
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

/* ─── Syntax highlighting ──────────────────────────────────────────────────
 * A small tokenizer for the landing's own snippets, rendered as a table so
 * line numbers stay aligned and copy-paste skips them. Code surfaces are ink
 * in both themes. */

interface Token { value: string; color?: string }

const SYNTAX = {
  comment: '#8b949e',
  string: '#a5d6ff',
  keyword: '#ff7b72',
  type: '#d2a8ff',
  number: '#79c0ff',
  operator: '#c9d1d9',
  tag: '#7ee787',
  attr: '#79c0ff',
};

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let remaining = line;
  const patterns: [RegExp, string | undefined][] = [
    [/^(\/\/.*|#\s.*)/, SYNTAX.comment],
    [/^("[^"]*"|'[^']*'|`[^`]*`)/, SYNTAX.string],
    [/^(import|from|export|default|const|let|var|function|return|if|else|for|of|while|class|extends|new|async|await|try|catch|throw|void|type)\b/, SYNTAX.keyword],
    [/^(React|useState|useEffect|useCallback|useMemo|useRef|FC|ReactNode|PartyLayerKit|ConnectButton|usePartyLayer|createPartyLayer|console)\b/, SYNTAX.type],
    [/^(\d+\.?\d*)/, SYNTAX.number],
    [/^(=>|===|!==|==|!=|<=|>=|&&|\|\||[+\-*/%=!&|^~?:])/, SYNTAX.operator],
    [/^(<\/?[A-Za-z][a-zA-Z0-9]*|\/?>)/, SYNTAX.tag],
    [/^([a-zA-Z_]\w*)(?==)/, SYNTAX.attr],
    [/^(\S+?(?=[\s(){}[\],.;<>='"`]|$)|[(){}[\],.;]|\s+)/, undefined],
  ];
  while (remaining.length > 0) {
    let matched = false;
    for (const [pattern, color] of patterns) {
      const match = remaining.match(pattern);
      if (match && match[1]) {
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
    <pre className={sx.code}>
      <code>
        <table>
          <tbody>
            {lines.map((line, i) => (
              <tr key={i}>
                {showLineNumbers && <td className={sx.ln} aria-hidden="true" />}
                <td>
                  {tokenize(line).map((tok, j) => (
                    <span key={j} style={tok.color ? { color: tok.color } : undefined}>{tok.value}</span>
                  ))}
                  {'\n'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </code>
    </pre>
  );
}

function CopyGlyph({ done }: { done: boolean }) {
  return done ? (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>
  );
}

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

/* ─── How it works: the layer stack and its inspector ──────────────────────
 * One request travels down five layers. The left pane is the stack, drawn as
 * a rail with a node per layer (the SDK's node in brand yellow); the right
 * pane inspects the selected layer. Every layer's detail is in the server
 * HTML; only the selected one is shown. Arrow keys move along the stack. */

type ArchNodeId = 'dapp' | 'hooks' | 'sdk' | 'adapters' | 'wallets';

const ARCH_HOOKS = ['useConnect', 'useSession', 'useDisconnect', 'useWallets', 'useSignMessage', 'usePartyLayer'];
const ARCH_CAPABILITIES = [
  { m: 'connect / disconnect', d: 'Session lifecycle management' },
  { m: 'signMessage', d: 'Arbitrary message signing' },
  { m: 'prepareExecute', d: 'Transaction preparation & execution' },
  { m: 'CIP-0103 Bridge', d: 'Native provider passthrough' },
];
const ARCH_TRANSPORTS = ['Injected', 'QR Code', 'Deep Link', 'OAuth2', 'CIP-0103 Native'];

const archNodes: { id: ArchNodeId; label: string; sub: string; title: string }[] = [
  { id: 'dapp', label: 'Your dApp', sub: 'Kit + ConnectButton', title: 'Quick Integration' },
  { id: 'hooks', label: 'React Hooks', sub: 'useConnect, useSession', title: 'Available Hooks' },
  { id: 'sdk', label: 'PartyLayer SDK', sub: 'CIP-0103 Compliant', title: 'Core Capabilities' },
  { id: 'adapters', label: 'Adapter Layer', sub: 'Auto-detected', title: 'Transport Types' },
  { id: 'wallets', label: 'Wallets', sub: '1 integration', title: 'Supported Wallets' },
];

function ArchGlyph({ id }: { id: ArchNodeId }) {
  if (id === 'dapp') return <span className={sx.mono} style={{ fontSize: 12 }}>{'<ConnectButton />'}</span>;
  if (id === 'hooks') return <span className={sx.mono} style={{ fontSize: 12 }}>use*()</span>;
  if (id === 'adapters') return <span className={sx.mono} style={{ fontSize: 12 }}>5 transports</span>;
  if (id === 'wallets') {
    return (
      <span className={sx.marks}>
        {DEMO_REGISTRY_WALLETS.slice(0, 4).map(w => <img key={w.id} src={w.icon} alt="" width={20} height={20} loading="lazy" decoding="async" />)}
      </span>
    );
  }
  return null;
}

function ArchDetail({ id }: { id: ArchNodeId }) {
  switch (id) {
    case 'dapp':
      return (
        <>
          <div className={sx.codeCard}>
            <HighlightedCode code={LANDING_INTEGRATION_EXAMPLE} showLineNumbers />
          </div>
          {/* What those nine lines render: the shipped button, live. */}
          <div className={sx.result}>
            <span className={sx.resultLabel}>Renders</span>
            <ConnectButton />
          </div>
        </>
      );
    case 'hooks':
      return (
        <ul className={sx.hookGrid}>
          {ARCH_HOOKS.map(h => <li key={h}>{h}<span>()</span></li>)}
        </ul>
      );
    case 'sdk':
      return (
        <dl className={sx.capList}>
          {ARCH_CAPABILITIES.map(({ m, d }) => (
            <div key={m} className={sx.capRow}><dt>{m}</dt><dd>{d}</dd></div>
          ))}
        </dl>
      );
    case 'adapters':
      return (
        <div className={sx.chips}>
          {ARCH_TRANSPORTS.map(label => (
            <span key={label} className={sx.chip} data-accent={label === 'CIP-0103 Native' ? 'true' : undefined}><i aria-hidden="true" />{label}</span>
          ))}
        </div>
      );
    case 'wallets':
      return (
        <ul className={sx.walletMiniGrid}>
          {DEMO_REGISTRY_WALLETS.map(w => (
            <li key={w.id}><img src={w.icon} alt="" width={22} height={22} loading="lazy" decoding="async" /><span>{w.name}</span></li>
          ))}
        </ul>
      );
  }
}

function ArchitectureShowcase() {
  const [active, setActive] = useState<ArchNodeId>('dapp');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = archNodes.findIndex(n => n.id === active);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    const jump = e.key === 'Home' ? 0 : e.key === 'End' ? archNodes.length - 1 : null;
    if (!step && jump === null) return;
    e.preventDefault();
    const next = jump ?? (index + step + archNodes.length) % archNodes.length;
    setActive(archNodes[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section className={sx.section} style={{ paddingBottom: 48 }}>
      <div className={styles.container}>
        <div className={sx.splitHead}>
          <h2 className={sx.h2}>How PartyLayer Works</h2>
          <p className={sx.lede}>From your first line of code to a connected wallet: the entire flow, abstracted.</p>
        </div>

        <div className={sx.archPanel}>
          <div className={sx.stack}>
            <p className={sx.paneTitle}>Architecture</p>
            <span className={sx.rail} aria-hidden="true" />
            <div role="tablist" aria-orientation="vertical" aria-label="PartyLayer layers" onKeyDown={onKeyDown} style={{ display: 'contents' }}>
              {archNodes.map((node, i) => {
                const selected = node.id === active;
                return (
                  <button
                    key={node.id}
                    ref={el => { tabRefs.current[i] = el; }}
                    type="button"
                    role="tab"
                    id={`arch-tab-${node.id}`}
                    aria-selected={selected}
                    aria-controls={`arch-panel-${node.id}`}
                    tabIndex={selected ? 0 : -1}
                    className={sx.layer}
                    data-core={node.id === 'sdk' ? 'true' : undefined}
                    onClick={() => setActive(node.id)}
                  >
                    <span className={sx.node} aria-hidden="true" />
                    <span className={sx.layerIndex} aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                    <span className={sx.layerText}>
                      <span className={sx.layerLabel}>
                        {node.label}
                        {node.id === 'sdk' && <span className={sx.cipBadge}>CIP-0103</span>}
                      </span>
                      <span className={sx.layerSub} style={{ display: 'block' }}>{node.sub}</span>
                    </span>
                    <span className={sx.layerGlyph} aria-hidden="true"><ArchGlyph id={node.id} /></span>
                  </button>
                );
              })}
            </div>
            <p className={sx.stackHint}>Click any node to explore</p>
          </div>

          {archNodes.map((node, i) => (
            <div
              key={node.id}
              role="tabpanel"
              id={`arch-panel-${node.id}`}
              aria-labelledby={`arch-tab-${node.id}`}
              hidden={node.id !== active}
              className={sx.inspector}
            >
              <div className={sx.inspectorHead}>
                <span className={sx.inspectorTitle}>{node.title}</span>
                <span className={sx.inspectorMeta} aria-hidden="true">{String(i + 1).padStart(2, '0')} / 05</span>
              </div>
              <ArchDetail id={node.id} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ─── Features: a ruled bento, each claim shown with a real artifact ─────── */

const proofItems: { key: string; title: string; description: string }[] = [
  { key: 'oss', title: 'Open Source', description: 'MIT licensed. View, fork, and contribute on GitHub.' },
  { key: 'registry', title: 'Registry-Backed', description: 'Schema-validated wallet registry, published in public and served from one origin.' },
  { key: 'multi', title: 'Multi-Wallet', description: 'Supported wallet runtimes included. Availability follows your network, channel and application configuration.' },
  { key: 'cip', title: 'CIP-0103 Standard', description: 'Full CIP-0103 compliance with a typed provider interface, native requests and events. Available operations follow the connected wallet’s capabilities.' },
  { key: 'ts', title: 'TypeScript-First', description: 'Branded types, strict mode, and full IntelliSense for every API surface.' },
  { key: 'theme', title: 'Theme System', description: 'Light, dark, and auto themes with fully customizable design tokens.' },
];

// The registry entry shown in the Registry-Backed artifact: real fields of the
// first wallet in the bundled manifest.
const SAMPLE_ENTRY = DEMO_REGISTRY_WALLETS[0];

function FeatureArtifact({ k }: { k: string }) {
  switch (k) {
    case 'oss':
      return (
        <div className={sx.artTerm}>
          <div><span className={sx.dim}>$</span> <b>git clone</b> github.com/PartyLayer/PartyLayer</div>
          <div className={sx.tree}>
            <div><b>packages/</b><span className={sx.dim}>react · sdk · core · provider · session</span></div>
            <div><b>registry/</b><span className={sx.dim}>v1/stable · v1/beta</span></div>
            <div><b>apps/</b><span className={sx.dim}>demo · tokenization · dvp</span></div>
            <div><b>LICENSE</b><span className={sx.dim}>MIT</span></div>
          </div>
        </div>
      );
    case 'registry':
      return (
        <div className={sx.json}>
          {'{\n'}
          {'  '}<span className={sx.k}>&quot;id&quot;</span>: <span className={sx.s}>&quot;{SAMPLE_ENTRY.id}&quot;</span>,{'\n'}
          {'  '}<span className={sx.k}>&quot;name&quot;</span>: <span className={sx.s}>&quot;{SAMPLE_ENTRY.name}&quot;</span>,{'\n'}
          {'  '}<span className={sx.k}>&quot;supportedNetworks&quot;</span>: [{'\n    '}{SAMPLE_ENTRY.supportedNetworks.map((n, i) => <span key={n}>{i ? ', ' : ''}<span className={sx.s}>&quot;{n}&quot;</span></span>)}{'\n  '}],{'\n'}
          {'  '}<span className={sx.k}>&quot;cip0103&quot;</span>: {'{ '}<span className={sx.k}>&quot;native&quot;</span>: <span className={sx.b}>{String(SAMPLE_ENTRY.native)}</span>{' }\n'}
          {'}'}
        </div>
      );
    case 'multi':
      return (
        <div className={sx.stackMarks}>
          <div className={sx.stackRow}>{DEMO_REGISTRY_WALLETS.slice(0, 7).map(w => <img key={w.id} src={w.icon} alt="" width={40} height={40} loading="lazy" decoding="async" />)}</div>
          <div className={sx.stackRow}>{DEMO_REGISTRY_WALLETS.slice(7, 14).map(w => <img key={w.id} src={w.icon} alt="" width={40} height={40} loading="lazy" decoding="async" />)}</div>
        </div>
      );
    case 'cip':
      return (
        <ul className={sx.trace}>
          {[['connect', 'session'], ['status', 'state'], ['listAccounts', 'accounts'], ['signMessage', 'signature'], ['prepareExecute', 'transaction']].map(([m, r]) => (
            <li key={m}><i /><span><span className={sx.dimText}>request </span>{m}</span><span>{r}</span></li>
          ))}
        </ul>
      );
    case 'ts':
      return (
        <div className={sx.typeArt}>
          <div><span className={sx.kw}>const</span> party: <span className={sx.ty} style={{ textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>PartyId</span> = session.partyId;</div>
          <div className={sx.hover}><span className={sx.kw}>type</span> <span className={sx.ty}>PartyId</span> = string &amp; {'{\n  readonly __brand: '}&apos;PartyId&apos;{'\n}'}</div>
          <div className={sx.typeFoot}><span className={sx.kw}>import type</span> {'{ '}<span className={sx.ty}>PartyId</span>{' }'} <span className={sx.kw}>from</span> &apos;@partylayer/core&apos;</div>
        </div>
      );
    case 'theme':
      return (
        <div className={sx.themes}>
          {['light', 'dark'].map(mode => (
            <div key={mode} className={sx.themeTile}>
              <span className={sx.kitButton}><WalletIcon />Connect Wallet</span>
              <span>theme=&quot;{mode}&quot;</span>
            </div>
          ))}
        </div>
      );
  }
  return null;
}

function ProofBar() {
  return (
    <section id="features" className={sx.section} style={{ paddingTop: 0 }}>
      <div className={styles.container}>
        <div className={sx.bentoFrame}>
          <div className={sx.bento}>
            {proofItems.map(item => (
              <div key={item.key} className={sx.feature}>
                <div className={sx.artifact} aria-hidden="true"><FeatureArtifact k={item.key} /></div>
                <div className={sx.featureText}>
                  <h3 className={sx.featureTitle}>{item.title}</h3>
                  <p className={sx.featureBody}>{item.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className={sx.badges}>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={sx.pill}>
            <GitHubIcon size={17} />
            <span>Star on GitHub</span>
          </a>
          <a href={NPM_URL} target="_blank" rel="noopener noreferrer" className={sx.pill}>
            <NpmIcon size={17} />
            <span>@partylayer/sdk</span>
          </a>
        </div>
      </div>
    </section>
  );
}

/* ─── Developer quickstart data ───────────────────────────────────────────── */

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

/* ─── Supported wallets: a ruled table from the bundled registry ────────────
 * Rendered on the server from the same manifest the picker reads, so every
 * wallet is in the HTML with its final layout. Each row is a list item whose
 * name is a heading, so a reader can jump wallet to wallet. */

const NETWORK_ORDER = ['devnet', 'testnet', 'mainnet'] as const;

function WalletGrid() {
  return (
    <section id="wallets" className={`${sx.section} ${sx.ruled}`}>
      <div className={styles.container}>
        <div className={sx.splitHead}>
          <h2 className={sx.h2}>Supported wallets</h2>
          <p className={sx.lede}>Canton wallets in the PartyLayer registry, with beta integrations marked below.</p>
        </div>

        <div className={sx.table}>
          <div className={sx.tableHead} aria-hidden="true">
            <span>Wallet</span><span>Description</span><span>Transport</span><span>Networks</span><span />
          </div>
          <ul className={sx.walletList}>
            {DEMO_REGISTRY_WALLETS.map(wallet => (
              <li key={wallet.id} className={sx.walletRow}>
                <div className={sx.walletCell}>
                  <img src={wallet.icon} alt={`${wallet.name} logo`} width={36} height={36} loading="lazy" decoding="async" />
                  <h3 className={sx.walletName}>{wallet.name}</h3>
                  {wallet.beta && <span className={sx.betaTag}>Beta</span>}
                </div>
                <p className={sx.walletDesc}>{cardDescription(wallet)}</p>
                <span className={sx.transport}>{transportLabel(wallet)}</span>
                <span className={sx.nets}>
                  {NETWORK_ORDER.map(net => wallet.supportedNetworks.includes(net)
                    ? <span key={net} className={sx.net} data-net={net}>{net}</span>
                    : <span key={net} aria-hidden="true" />)}
                </span>
                <Link href={`/wallets/${wallet.id}`} className={sx.rowLink}>Integration details →</Link>
              </li>
            ))}
          </ul>
        </div>

        <div className={sx.tableFoot}>
          <p>
            Wallet providers can apply for registry inclusion.{' '}
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={sx.textLink}>Learn more →</a>
          </p>
        </div>
      </div>
    </section>
  );
}

/* ─── Developer quickstart: copy on the left, a code window on the right ── */

function DeveloperQuickstart() {
  const [activeTab, setActiveTab] = useState('install');
  const [copied, setCopied] = useState(false);
  const tab = codeTabs.find(c => c.id === activeTab)!;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleCopy = () => {
    void navigator.clipboard.writeText(tab.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const onTabKey = (e: React.KeyboardEvent) => {
    const i = codeTabs.findIndex(c => c.id === activeTab);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + codeTabs.length) % codeTabs.length;
    setActiveTab(codeTabs[next].id);
    tabRefs.current[next]?.focus();
  };

  const fileName = activeTab === 'install' ? 'terminal' : activeTab === 'vanilla' ? 'main.ts' : 'App.tsx';

  return (
    <section id="quickstart" className={`${sx.section} ${sx.ruled}`}>
      <div className={styles.container}>
        <div className={sx.quickGrid}>
          <div className={sx.quickCopy}>
            <h2 className={sx.h2}>Developer quickstart</h2>
            <p className={sx.lede}>Add wallet connectivity to your Canton dapp in minutes.</p>
            <div className={sx.quickActions}>
              <Link href="/docs" className={sx.inkButton}><BookIcon size={16} /> Full Documentation</Link>
              <Link href="/kit-demo" className={sx.ghostButton}>
                <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" /></svg>
                Interactive Demo
              </Link>
            </div>
            <nav className={sx.guideLinks} aria-label="Guides">
              <a href="/docs/quick-start">React and Next.js quickstart →</a>
              <a href="/docs/integration-support">Get integration help →</a>
            </nav>
          </div>

          <div className={sx.window}>
            <div className={sx.windowBar}>
              <div className={sx.tabs} role="tablist" aria-label="Quickstart examples" onKeyDown={onTabKey}>
                {codeTabs.map((ct, i) => (
                  <button
                    key={ct.id}
                    ref={el => { tabRefs.current[i] = el; }}
                    type="button"
                    role="tab"
                    id={`qs-tab-${ct.id}`}
                    aria-selected={activeTab === ct.id}
                    aria-controls="qs-panel"
                    tabIndex={activeTab === ct.id ? 0 : -1}
                    className={sx.tab}
                    onClick={() => setActiveTab(ct.id)}
                  >
                    {ct.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={handleCopy} className={sx.copyBtn} data-copied={copied ? 'true' : 'false'} aria-label={copied ? 'Copied' : 'Copy code'}>
                <CopyGlyph done={copied} /><span className={sx.copyLabel}>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className={sx.windowBody} role="tabpanel" id="qs-panel" aria-labelledby={`qs-tab-${activeTab}`} tabIndex={0}>
              <HighlightedCode code={tab.code} showLineNumbers />
            </div>
            <div className={sx.windowFoot} aria-hidden="true">
              <span>{fileName}</span>
              <span>{tab.code.split('\n').length} lines</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Interactive demo: an ink band holding the live controls ────────────── */

function DemoCTA({ onConnect, networkControl }: {
  onConnect: () => void;
  networkControl: DemoNetworkControl;
}) {
  return (
    <section id="demo" className={sx.band}>
      <div className={styles.container}>
        <div className={sx.bandGrid}>
          <div className={sx.stackHead} style={{ marginBottom: 0 }}>
            <h2 className={sx.h2}>Interactive demo</h2>
            <p className={sx.lede}>Choose a Canton network and open the wallet picker.</p>
          </div>

          <div className={sx.console}>
            <div className={sx.consoleBar}>
              <h4 className={sx.consoleTitle}><i aria-hidden="true" />Your dApp</h4>
              <DemoNetworkSelector {...networkControl} dark />
            </div>
            <div className={sx.consoleBody}>
              <button type="button" onClick={onConnect} className={sx.bigConnect}>
                <WalletIcon />
                Connect Wallet
              </button>
              {/* Live session indicator, shown while connected. */}
              <div className={sx.consoleSession}><SessionIndicator /></div>
              <p className={sx.consoleCaption}>
                Select a wallet, see the connecting animation, and get a success confirmation
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── FAQ: the question list beside a fixed heading ─────────────────────── */

function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className={sx.section}>
      <div className={styles.container}>
        <div className={sx.faqGrid}>
          <div className={sx.faqAside}>
            <h2 className={sx.h2}>Frequently asked questions</h2>
            <p className={sx.lede}>Everything you need to know about PartyLayer.</p>
            <p>
              Still have questions?{' '}
              <a href={`${GITHUB_URL}/discussions`} target="_blank" rel="noopener noreferrer" className={sx.textLink}>
                Start a discussion on GitHub
              </a>
            </p>
          </div>

          <div className={sx.faqList}>
            {faqItems.map((item, i) => {
              const isOpen = openIndex === i;
              return (
                <div key={i} className={sx.faqItem}>
                  <button
                    type="button"
                    id={`faq-q-${i}`}
                    className={sx.faqQ}
                    onClick={() => setOpenIndex(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    aria-controls={`faq-a-${i}`}
                  >
                    <span>{item.question}</span>
                    <span className={sx.plus} aria-hidden="true" />
                  </button>
                  <div className={sx.faqA} data-open={isOpen ? 'true' : 'false'} id={`faq-a-${i}`} role="region" aria-labelledby={`faq-q-${i}`} inert={!isOpen}>
                    <div>
                      <p>
                        {item.answer}
                        {item.link && <> <a href={item.link.href}>{item.link.label}</a>.</>}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Footer ─────────────────────────────────────────────────────────────── */

const footerColumns: { title: string; links: { label: string; href: string; external?: boolean; icon?: ReactNode }[] }[] = [
  {
    title: 'Product',
    links: [
      { label: 'Documentation', href: '/docs' },
      { label: 'Kit demo', href: '/kit-demo' },
      { label: 'Wallets', href: '/wallets' },
      { label: 'Studio', href: 'https://studio.partylayer.xyz', external: true },
    ],
  },
  {
    title: 'Demos',
    links: [
      { label: 'Tokenization demo', href: 'https://tokenization.partylayer.xyz', external: true },
      { label: 'DvP demo', href: 'https://dvp.partylayer.xyz', external: true },
    ],
  },
  {
    title: 'Community',
    links: [
      { label: 'GitHub', href: GITHUB_URL, external: true },
      { label: 'npm', href: NPM_URL, external: true },
      { label: 'X', href: 'https://x.com/partylayerkit', external: true },
      { label: 'Discussions', href: `${GITHUB_URL}/discussions`, external: true },
    ],
  },
  {
    title: 'Project',
    links: [
      { label: 'Issues', href: `${GITHUB_URL}/issues`, external: true },
      { label: 'License', href: `${GITHUB_URL}/blob/main/LICENSE`, external: true },
    ],
  },
];

function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className={sx.footer}>
      <div className={styles.container}>
        <div className={sx.footTop}>
          <div className={sx.footBrand}>
            <Logo />
            <p>One integration for supported Canton wallets. Open source, registry-backed, and built for developers.</p>
          </div>
          <div className={sx.footCols}>
            {footerColumns.map(col => (
              <div key={col.title} className={sx.footCol}>
                <p className={sx.footColTitle}>{col.title}</p>
                <ul>
                  {col.links.map(link => (
                    <li key={link.label}>
                      <a href={link.href} {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                        {link.label}
                        {link.external && <ExternalIcon />}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className={sx.footBottom}>
          <p>&copy; {year} PartyLayer. MIT License.</p>
          <div className={sx.footMeta}>
            <ThemeSegmented />
            <span className={sx.builtBy}>
              <span>Built by</span>
              <a href="https://cayvox.com" target="_blank" rel="noopener noreferrer" aria-label="Cayvox Labs">
                <img src="/cayvox-logo.svg" alt="Cayvox Labs" width={124} height={18} draggable={false} />
              </a>
            </span>
            <a href="mailto:info@cayvox.com">info@cayvox.com</a>
          </div>
        </div>
      </div>
    </footer>
  );
}

/* ─── FAQ data ─────────────────────────────────────────────────────────── */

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
