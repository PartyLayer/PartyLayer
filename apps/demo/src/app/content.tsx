'use client';

import { useConnectLayoutParam } from '../lib/connect-layout-param';
import { createContext, useContext, useMemo, useState, useRef, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
// Note: useClientSession = the legacy SDK-layer getter (partyId/walletId here);
// useAccount = the new reactive session-store hook (the live session indicator).
import { PartyLayerKit, WalletModal, useClientSession, ConnectButton, truncatePartyId, useAccount, PartyAvatar, formatPartyId, ThemeProvider, lightTheme, darkTheme, accentPresets, useWallets } from '@partylayer/react';
import { flushSync } from 'react-dom';
import styles from './landing.module.css';
import sx from './sections.module.css';
import hx from './how.module.css';
import dx from './directory.module.css';
import qx from './quickstart.module.css';
import { DEFAULT_RETRY_POLICY, type SessionStoreOptions } from '@partylayer/session';
import { buildDemoAdapters } from '../lib/canton-demo-adapter';
import { WC_METADATA, wcProjectId } from '../lib/walletconnect-demo';

import { CANONICAL_WALLET_ORDER } from '../lib/wallet-order';
import type { RegistryCardSummary } from '../lib/demo-registry';
import type { PackageFacts } from '../lib/landing-registry';
import { NETWORK_ORDER, KIND_ORDER, walletKinds, walletMatches, facetCounts, type LandingWallet, type NetworkFilter, type WalletKind } from '../lib/landing-wallets';
import reactPackage from '../../../../packages/react/package.json';
import { WORDMARK_PATH, WORDMARK_VIEWBOX } from '../lib/brand-wordmark';
import { useBreakpoint } from './hooks/useBreakpoint';
import { DemoNetworkSelector, useDemoNetwork, type DemoNetworkControl } from './components/DemoNetworkSelector';
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };


/* ─── Links ────────────────────────────────────────────────────────────── */

const GITHUB_URL = 'https://github.com/PartyLayer/PartyLayer';
const NPM_URL = 'https://www.npmjs.com/package/@partylayer/react';
const NPM_ORG_URL = 'https://www.npmjs.com/org/partylayer';

/* ─── Registry wallets ─────────────────────────────────────────────────── */

/** The registry's wallets (stable, plus any only in beta), read on the
 *  server by page.tsx and handed down once; every list on the page uses it. */
const LandingWalletsContext = createContext<readonly LandingWallet[]>([]);
const useLandingWallets = () => useContext(LandingWalletsContext);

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

/* ─── Global Styles: document-level rules for this page only ─────────────── */

function GlobalStyles() {
  return (
    <style>{`
      html { scroll-behavior: smooth; color-scheme: light; background: #fafaf9; }
      html[data-lp-theme="dark"] { color-scheme: dark; background: #0b0c0e; }
      /* overflow-x: hidden (globals.css) turns body into a scroll container, which
         silently disables position: sticky on the nav; clip keeps the guard without that. */
      html, body { overflow-x: clip; }
      @media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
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
function SessionIndicator({ compact = false }: { compact?: boolean }) {
  const { status, party, networkId } = useAccount();
  if (status === 'disconnected') return null; // unobtrusive when there's no live session
  return (
    <span title={`session: ${status}`} className={sx.session} data-status={status}>
      <span className={sx.sessionState}>{status}</span>
      {!compact && party && <span className={sx.sessionPart}>{truncatePartyId(party, 6)}</span>}
      {!compact && networkId && <span className={sx.sessionPart}>{networkId}</span>}
    </span>
  );
}

function WalletIcon() {
  return (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
    </svg>
  );
}

/** npm's square mark (the "n" cut from a square), monochrome to sit beside
 *  the GitHub glyph at the same optical size. */
function NpmMark() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M1.5 1.5v21h21v-21h-21zm16.8 16.8h-2.94V7.44h-3.36v10.86H5.7V5.7h12.6v12.6z" />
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
            <a href={NPM_ORG_URL} target="_blank" rel="noopener noreferrer" aria-label="PartyLayer on npm" className={`${styles.iconLink} ${styles.github}`}>
              <NpmMark />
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
            <div className={styles.mobileMeta}>
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="PartyLayer on GitHub" className={styles.iconLink}>
                <GitHubIcon size={18} />
              </a>
              <a href={NPM_ORG_URL} target="_blank" rel="noopener noreferrer" aria-label="PartyLayer on npm" className={styles.iconLink}>
                <NpmMark />
              </a>
              <ThemeSegmented />
            </div>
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

        <WorksWith />

        <HeroStage suppressed={stageSuppressed} network={network} networkLabel={networkLabel} />
      </div>

      <RegistryBand />
    </section>
  );
}

/** The registry's own marks, as a compact "works with" line under the
 *  actions: the first few wallets and the real count, linking to the
 *  directory. Decorative marks; the count and names are in the text. */
function WorksWith() {
  const wallets = useLandingWallets();
  const shown = wallets.slice(0, 7);
  return (
    <a href="#wallets" className={styles.worksWith}>
      <span className={styles.worksMarks} aria-hidden="true">
        {shown.map(w => <img key={w.id} src={w.icon} alt="" width={28} height={28} decoding="async" />)}
      </span>
      <span className={styles.worksText}>
        <span>Works with <strong>{wallets.length}</strong> Canton wallets</span>
        <span className={styles.worksMore}>
          {shown.slice(0, 2).map(w => w.name).join(', ')} and more <ArrowRight />
        </span>
      </span>
    </a>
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

/** The registry's name for a connected wallet id. */
function walletName(wallets: readonly LandingWallet[], walletId: string | undefined): string | undefined {
  if (!walletId) return undefined;
  return wallets.find(w => w.id === walletId)?.name ?? walletId;
}

/** The first registry wallets that list a network, for the scene's side panel. */
function stageWallets(wallets: readonly LandingWallet[], network: string) {
  return wallets.filter(w => w.supportedNetworks.includes(network)).slice(0, 6);
}

function UserGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 12.5a4 4 0 100-8 4 4 0 000 8zM4.5 20a7.5 7.5 0 0115 0" />
    </svg>
  );
}

function HeroStage({ suppressed, network, networkLabel }: { suppressed: boolean; network: string; networkLabel: string }) {
  const { status, isConnected, party, networkId } = useAccount();
  const session = useClientSession();
  const [phase, setPhase] = useState<'idle' | 'open' | 'closed'>('idle');
  const [live, setLive] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const tapRef = useRef<{ x: number; y: number } | null>(null);
  // The picker shows three skeleton rows and no search while the wallet list
  // loads, then grows to the full list. On a phone it is a bottom sheet, so
  // that growth moves its top edge: a layout shift with no input behind it.
  // The scene opens the picker only once the list is in, at its final size.
  const { isLoading: walletsLoading } = useWallets();
  const wallets = useLandingWallets();
  // The last beat of the first-load sequence: once the picker has opened, its
  // first wallet row lights the way the kit's own hover does, then settles.
  // Once per page view; never with reduced motion or after the visitor acts.
  const [cue, setCue] = useState(false);
  const cuedRef = useRef(false);

  useEffect(() => {
    if (phase !== 'idle' || walletsLoading) return;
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
  }, [phase, walletsLoading]);

  // A restored session, or the nav's own picker, retires the scene's picker.
  useEffect(() => {
    if (phase === 'open' && !live && status !== 'disconnected') setPhase('closed');
  }, [phase, live, status]);
  useEffect(() => {
    if (suppressed) setPhase(p => (p === 'open' ? 'closed' : p));
  }, [suppressed]);

  const modalShown = phase === 'open' && !suppressed;

  useEffect(() => {
    if (!modalShown || live || cuedRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const on = window.setTimeout(() => { cuedRef.current = true; setCue(true); }, 700);
    const off = window.setTimeout(() => setCue(false), 2300);
    return () => { window.clearTimeout(on); window.clearTimeout(off); setCue(false); };
  }, [modalShown, live]);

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
            <span className={styles.netPill}>{networkLabel}</span>
          </div>

          <div ref={viewportRef} className={styles.viewport} data-cue={cue && !live ? 'row' : undefined}
            onPointerDown={(e) => { if (modalShown && !live) { tapRef.current = { x: e.clientX, y: e.clientY }; goLive(); } }}
            onClick={onViewportClick}
          >
            <div className={styles.app} inert={modalShown}>
              <div className={styles.appBar}>
                <span className={styles.appBrand}>Your dApp</span>
                <span className={styles.appEnd}>
                  <ConnectButton showNetwork="never" accountStatus="full" />
                </span>
              </div>

              <div className={styles.appBody}>
                <div className={styles.panel}>
                  <div className={styles.account}>
                    {isConnected && party
                      ? <PartyAvatar id={party} size={44} />
                      : <span className={styles.avatarSlot} aria-hidden="true"><UserGlyph /></span>}
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.accountLabel}>{isConnected ? 'Connected party' : 'No wallet connected'}</div>
                      <div className={styles.accountParty} title={formatted?.full}>{isConnected && formatted ? formatted.short : '—'}</div>
                    </div>
                  </div>
                  <dl className={styles.facts}>
                    <dt>Wallet</dt><dd>{isConnected ? (walletName(wallets, session?.walletId) ?? '—') : '—'}</dd>
                    <dt>Network</dt><dd>{networkId ?? networkLabel}</dd>
                    <dt>Status</dt><dd style={{ textTransform: 'capitalize' }}>{status}</dd>
                  </dl>
                  {isConnected && session?.capabilitiesSnapshot?.length ? (
                    <div className={styles.caps}>
                      {session.capabilitiesSnapshot.map(c => <span key={c} className={styles.cap}>{c}</span>)}
                    </div>
                  ) : null}
                </div>
                <div className={styles.panel} aria-hidden="true">
                  <div className={styles.panelTitle}>Wallets on {networkLabel}</div>
                  <div className={styles.rows}>
                    {stageWallets(wallets, network).map(w => (
                      <div key={w.id} className={styles.row}>
                        <img src={w.icon} alt="" width={28} height={28} loading="lazy" decoding="async" />
                        <span className={styles.rowName}>{w.name}</span>
                        <span className={styles.rowMeta}>{transportLabel(w)}</span>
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

/* ─── Registry band ────────────────────────────────────────────────────────
 * The proof for a wallet kit is the wallet list. Every mark comes from the
 * registry manifest bundled at build time, so the band paints on the server
 * with its final size: no fetch, no layout shift. */

function RegistryBand() {
  const wallets = useLandingWallets();
  return (
    <div className={styles.band}>
      <div className={styles.container}>
        <div className={styles.bandHead}>
          <p className={styles.bandTitle}>
            <strong>{wallets.length}</strong> Canton wallets in the PartyLayer registry
          </p>
          <a href="#wallets" className={styles.bandLink}>All wallets <ArrowRight /></a>
        </div>
        <div className={styles.gridFrame}>
          <ul className={styles.grid}>
            {wallets.map(w => (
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

/* ─── How it works: one connect, traced through five layers ────────────────
 * Left, the layer stack: a vertical tablist on a rail whose yellow fill shows
 * how far a request has travelled. Right, the selected layer's inspector.
 * Below, the trace of one connect, step by step, with the CIP-0103 methods
 * and payload shapes the SDK really uses; the steps the selected layer takes
 * part in are lit, and "Play" walks the trace with the rail following it.
 * Every layer's detail and every step are in the server HTML. */

type ArchNodeId = 'dapp' | 'hooks' | 'sdk' | 'connection' | 'wallets';

/** The hooks and what each returns, from packages/react. */
const ARCH_HOOKS: { name: string; returns: string }[] = [
  { name: 'useConnect', returns: '{ connect, isConnecting, error, reset }' },
  { name: 'useSession', returns: '{ status, account, networkId, … }' },
  { name: 'useDisconnect', returns: '{ disconnect, isDisconnecting, error }' },
  { name: 'useWallets', returns: '{ wallets, isLoading, error, refetch }' },
  { name: 'useSignMessage', returns: '{ signMessage, isSigning, error }' },
  { name: 'usePartyLayer', returns: 'PartyLayerClient' },
];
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
  { id: 'connection', label: 'Connection Layer', sub: 'CIP-0103, auto-detected', title: 'Connection Transports' },
  { id: 'wallets', label: 'Wallets', sub: 'in the registry', title: 'Supported Wallets' },
];

/**
 * One connect, in order. `at` is the layer doing the step (the rail follows
 * it during playback); `lanes` are the layers taking part (lit when one of
 * them is selected). The calls are the SDK's own: the announce handshake,
 * then `connect`, `getPrimaryAccount` and `status` on the wallet's CIP-0103
 * provider (sdk/src/announce-adapter.ts), and the shapes are those of
 * core/src/cip0103-types.ts.
 */
const CONNECT_TRACE: { at: ArchNodeId; lanes: ArchNodeId[]; route: string; call: string; result: string }[] = [
  { at: 'dapp', lanes: ['dapp'], route: 'dApp', call: '<ConnectButton /> click', result: 'WalletModal opens' },
  { at: 'hooks', lanes: ['dapp', 'hooks'], route: 'dApp → hooks', call: "connect({ walletId: 'console' })", result: 'Promise<Session>' },
  { at: 'sdk', lanes: ['sdk'], route: 'SDK → registry', call: 'GET /v1/stable/registry.json', result: '{ metadata, wallets }' },
  { at: 'sdk', lanes: ['sdk', 'wallets'], route: 'SDK → wallets', call: 'canton:requestProvider', result: 'canton:announceProvider { id, name, icon }' },
  { at: 'connection', lanes: ['connection', 'wallets'], route: 'SDK → wallet', call: "request({ method: 'connect' })", result: '{ isConnected: true }' },
  { at: 'wallets', lanes: ['connection', 'wallets'], route: 'SDK → wallet', call: "request({ method: 'getPrimaryAccount' })", result: "{ partyId, status: 'allocated' }" },
  { at: 'wallets', lanes: ['connection', 'wallets'], route: 'SDK → wallet', call: "request({ method: 'status' })", result: '{ connection, provider, network }' },
  { at: 'sdk', lanes: ['sdk', 'dapp'], route: 'SDK → dApp', call: 'Session', result: '{ sessionId, walletId, partyId, network }' },
  { at: 'dapp', lanes: ['hooks', 'dapp'], route: 'hooks → dApp', call: 'useAccount().status', result: "'connected'" },
];

const TRACE_STEP_MS = 1100;

/**
 * Plays a one-time entrance for the children marked `data-reveal-item` when
 * the element first scrolls into view: opacity and transform only, so nothing
 * moves in layout. Skipped under reduced motion and for anything already on
 * screen at mount, so content is never hidden while it is being read.
 */
function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    el.dataset.reveal = 'pending';
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      el.dataset.reveal = 'in';
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

function ArchGlyph({ id }: { id: ArchNodeId }) {
  const wallets = useLandingWallets();
  if (id === 'dapp') return <span className={sx.mono} style={{ fontSize: 12 }}>{'<ConnectButton />'}</span>;
  if (id === 'hooks') return <span className={sx.mono} style={{ fontSize: 12 }}>use*()</span>;
  if (id === 'connection') return <span className={sx.mono} style={{ fontSize: 12 }}>5 transports</span>;
  if (id === 'wallets') {
    return (
      <span className={hx.marks}>
        {wallets.slice(0, 4).map(w => <img key={w.id} src={w.icon} alt="" width={20} height={20} loading="lazy" decoding="async" />)}
      </span>
    );
  }
  return null;
}

/** One line icon per transport, drawn on a 16px grid. */
function TransportIcon({ label }: { label: string }) {
  const paths: Record<string, ReactNode> = {
    'Injected': <><path d="M5.5 2.5v3M10.5 2.5v3" /><path d="M3.5 5.5h9v2a4.5 4.5 0 01-9 0v-2zM8 12v1.5" /></>,
    'QR Code': <><path d="M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4z" /><path d="M9.5 9.5h1.5v1.5M13.5 9.5v4h-4" /></>,
    'Deep Link': <><path d="M6.8 9.2l2.4-2.4" /><path d="M7.5 4.5l1-1a2.8 2.8 0 014 4l-1 1M8.5 11.5l-1 1a2.8 2.8 0 01-4-4l1-1" /></>,
    'OAuth2': <><circle cx="5.5" cy="10.5" r="2.5" /><path d="M7.3 8.7l5.2-5.2M10.5 5.5l1.5 1.5M12 4l1.5 1.5" /></>,
    'CIP-0103 Native': <><path d="M8 1.8l5.2 3v6.4L8 14.2l-5.2-3V4.8z" /><path d="M5.8 8.2l1.5 1.5 3-3" /></>,
  };
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[label]}
    </svg>
  );
}

function ArchDetail({ id }: { id: ArchNodeId }) {
  const wallets = useLandingWallets();
  switch (id) {
    case 'dapp':
      return (
        <>
          <div className={hx.codeCard}>
            <HighlightedCode code={LANDING_INTEGRATION_EXAMPLE} showLineNumbers />
          </div>
          {/* What those nine lines render: the shipped button, live. */}
          <div className={hx.result}>
            <span className={hx.resultLabel}>Renders</span>
            <ConnectButton />
          </div>
        </>
      );
    case 'hooks':
      return (
        <ul className={hx.hookList}>
          {ARCH_HOOKS.map(h => (
            <li key={h.name}>
              <span className={hx.hookName}>{h.name}<span>()</span></span>
              <span className={hx.hookReturns}>{h.returns}</span>
            </li>
          ))}
        </ul>
      );
    case 'sdk':
      return (
        <dl className={hx.capList}>
          {ARCH_CAPABILITIES.map(({ m, d }) => (
            <div key={m} className={hx.capRow}><dt>{m}</dt><dd>{d}</dd></div>
          ))}
        </dl>
      );
    case 'connection':
      return (
        <ul className={hx.transports}>
          {ARCH_TRANSPORTS.map(label => (
            <li key={label} data-accent={label === 'CIP-0103 Native' ? 'true' : undefined}>
              <TransportIcon label={label} />
              <span>{label}</span>
            </li>
          ))}
        </ul>
      );
    case 'wallets':
      return (
        <ul className={hx.walletList}>
          {wallets.map(w => (
            <li key={w.id}><img src={w.icon} alt="" width={22} height={22} loading="lazy" decoding="async" /><span>{w.name}</span></li>
          ))}
        </ul>
      );
  }
}

function PlayGlyph({ playing }: { playing: boolean }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      {playing ? <path d="M4 3.5h3v9H4zM9 3.5h3v9H9z" /> : <path d="M5 3.2v9.6a.5.5 0 00.76.43l7.6-4.8a.5.5 0 000-.86l-7.6-4.8A.5.5 0 005 3.2z" />}
    </svg>
  );
}

function ArchitectureShowcase() {
  const wallets = useLandingWallets();
  const [active, setActive] = useState<ArchNodeId>('dapp');
  const [step, setStep] = useState<number | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const traceRef = useReveal<HTMLDivElement>();
  const index = archNodes.findIndex(n => n.id === active);
  const playing = step !== null;

  // Playback: one step per tick, the rail and inspector following the layer
  // doing the step; it ends on the last step and gives control back.
  useEffect(() => {
    if (step === null) return;
    const timer = window.setTimeout(() => {
      if (step >= CONNECT_TRACE.length - 1) {
        setStep(null);
        return;
      }
      setStep(step + 1);
      setActive(CONNECT_TRACE[step + 1].at);
    }, step >= CONNECT_TRACE.length - 1 ? TRACE_STEP_MS * 1.6 : TRACE_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [step]);

  const select = (id: ArchNodeId) => {
    setStep(null);
    setActive(id);
  };

  const togglePlay = () => {
    if (playing) {
      setStep(null);
      return;
    }
    setStep(0);
    setActive(CONNECT_TRACE[0].at);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    const jump = e.key === 'Home' ? 0 : e.key === 'End' ? archNodes.length - 1 : null;
    if (!delta && jump === null) return;
    e.preventDefault();
    const next = jump ?? (index + delta + archNodes.length) % archNodes.length;
    select(archNodes[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section className={sx.section} style={{ paddingBottom: 48 }}>
      <div className={styles.container}>
        <div className={sx.splitHead}>
          <h2 className={sx.h2}>How PartyLayer Works</h2>
          <p className={sx.lede}>From your first line of code to a connected wallet: the entire flow, abstracted.</p>
        </div>

        <div className={hx.panel}>
          <div className={hx.stack} style={{ '--hx-progress': index / (archNodes.length - 1) } as React.CSSProperties}>
            <p className={hx.paneTitle}>Architecture</p>
            <span className={hx.rail} aria-hidden="true"><span className={hx.railFill} /></span>
            <div role="tablist" aria-orientation="vertical" aria-label="PartyLayer layers" onKeyDown={onKeyDown} className={hx.tabs}>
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
                    className={hx.layer}
                    data-core={node.id === 'sdk' ? 'true' : undefined}
                    data-passed={i < index ? 'true' : undefined}
                    onClick={() => select(node.id)}
                  >
                    <span className={hx.station} aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                    <span className={hx.layerText}>
                      <span className={hx.layerLabel}>
                        {node.label}
                        {node.id === 'sdk' && <span className={hx.cipBadge}>CIP-0103</span>}
                      </span>
                      <span className={hx.layerSub}>{node.id === 'wallets' ? `${wallets.length} ${node.sub}` : node.sub}</span>
                    </span>
                    <span className={hx.layerGlyph} aria-hidden="true"><ArchGlyph id={node.id} /></span>
                  </button>
                );
              })}
            </div>
            <p className={hx.stackHint}>Click any node to explore</p>
          </div>

          <div className={hx.inspectorCol}>
            {archNodes.map((node, i) => (
              <div
                key={node.id}
                role="tabpanel"
                id={`arch-panel-${node.id}`}
                aria-labelledby={`arch-tab-${node.id}`}
                hidden={node.id !== active}
                className={hx.inspector}
              >
                <div className={hx.inspectorHead}>
                  <span className={hx.inspectorTitle}>{node.title}</span>
                  <span className={hx.inspectorMeta} aria-hidden="true">{String(i + 1).padStart(2, '0')} / 05</span>
                </div>
                <ArchDetail id={node.id} />
              </div>
            ))}
          </div>

          <div className={hx.trace} ref={traceRef}>
            <div className={hx.traceHead}>
              <p className={hx.traceTitle}>Connect trace <span>{CONNECT_TRACE.length} steps, one connect</span></p>
              <button type="button" className={hx.play} onClick={togglePlay} data-playing={playing ? 'true' : undefined}>
                <PlayGlyph playing={playing} />
                {playing ? 'Stop' : 'Play the trace'}
              </button>
            </div>
            <ol className={hx.traceList}>
              {CONNECT_TRACE.map((row, i) => {
                const state = playing ? (i < step ? 'done' : i === step ? 'current' : 'todo') : row.lanes.includes(active) ? 'lit' : 'rest';
                return (
                  <li key={i} data-state={state} data-reveal-item="" style={{ '--hx-i': i } as React.CSSProperties}>
                    <span className={hx.traceStep} aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                    <span className={hx.traceRoute}>{row.route}</span>
                    <code className={hx.traceCall}>{row.call}</code>
                    <code className={hx.traceResult}><span aria-hidden="true">← </span>{row.result}</code>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Features: a bento of real artifacts ───────────────────────────────────
 * Six cards on a 12-column grid in a 5/7, 7/5, 5/7 rhythm, each with its own
 * artifact built from real data: the repository's layout, the published
 * stable registry's header and first entry (read on the server), the
 * wallets per network, the ten
 * methods CIP-0103 makes mandatory, the PartyId brand caught by the compiler,
 * and the shipped ConnectButton under the kit's own themes and accent presets. */

const proofItems: { key: string; title: string; description: string }[] = [
  { key: 'oss', title: 'Open Source', description: 'MIT licensed. View, fork, and contribute on GitHub.' },
  { key: 'registry', title: 'Registry-Backed', description: 'Schema-validated wallet registry, published in public and served from one origin.' },
  { key: 'multi', title: 'Multi-Wallet', description: 'Supported wallet runtimes included. Availability follows your network, channel and application configuration.' },
  { key: 'cip', title: 'CIP-0103 Standard', description: 'Full CIP-0103 compliance with a typed provider interface, native requests and events. Available operations follow the connected wallet’s capabilities.' },
  { key: 'ts', title: 'TypeScript-First', description: 'Branded types, strict mode, and full IntelliSense for every API surface.' },
  { key: 'theme', title: 'Theme System', description: 'Light, dark, and auto themes with fully customizable design tokens.' },
];


/** The methods the CIP-0103 specification mandates (core CIP0103_MANDATORY_METHODS). */
const CIP_MANDATORY = ['connect', 'disconnect', 'isConnected', 'status', 'getActiveNetwork', 'listAccounts', 'getPrimaryAccount', 'signMessage', 'prepareExecute', 'ledgerApi'];
const CIP_EVENTS = ['statusChanged', 'accountsChanged', 'txChanged'];

/** The kit's accent presets (packages/react theme.tsx accentPresets). */
const ACCENTS: { key: keyof typeof accentPresets; label: string }[] = [
  { key: 'partyYellow', label: 'partyYellow' },
  { key: 'blue', label: 'blue' },
  { key: 'green', label: 'green' },
  { key: 'purple', label: 'purple' },
  { key: 'orange', label: 'orange' },
  { key: 'pink', label: 'pink' },
  { key: 'red', label: 'red' },
];

const NETWORK_TABS = ['devnet', 'testnet', 'mainnet'] as const;

function FolderGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" aria-hidden="true">
      <path d="M1.8 4.2a1 1 0 011-1h3.3l1.4 1.6h5.7a1 1 0 011 1v6.5a1 1 0 01-1 1H2.8a1 1 0 01-1-1z" />
    </svg>
  );
}

function FileGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" aria-hidden="true">
      <path d="M4 1.8h5l3 3v9.4H4z" /><path d="M9 1.8v3h3" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

function MultiWalletArtifact() {
  const [net, setNet] = useState<(typeof NETWORK_TABS)[number]>('devnet');
  const wallets = useLandingWallets();
  const on = wallets.filter(w => w.supportedNetworks.includes(net)).length;
  return (
    <div className={hx.multi}>
      <div className={hx.netTabs}>
        {NETWORK_TABS.map(n => (
          <span key={n} data-on={n === net ? 'true' : undefined} onPointerEnter={() => setNet(n)} onClick={() => setNet(n)}>
            {n[0].toUpperCase() + n.slice(1)}
          </span>
        ))}
        <em>{on} of {wallets.length}</em>
      </div>
      <div className={hx.tiles}>
        {wallets.map(w => (
          <img key={w.id} src={w.icon} alt="" width={44} height={44} loading="lazy" decoding="async" data-off={w.supportedNetworks.includes(net) ? undefined : 'true'} />
        ))}
      </div>
    </div>
  );
}

function ThemeArtifact() {
  const [accent, setAccent] = useState<keyof typeof accentPresets>('partyYellow');
  const preset = accentPresets[accent];
  return (
    <div className={hx.themeArt}>
      <div className={hx.themeTiles}>
        {(['light', 'dark'] as const).map(mode => (
          <div key={mode} className={hx.themeTile} data-mode={mode}>
            {/* The shipped button under the kit's own theme; inert, so it is a
                picture of the component, not a second control. */}
            <div inert>
              <ThemeProvider theme={(mode === 'light' ? lightTheme : darkTheme)({ ...preset })}>
                <ConnectButton showNetwork="never" />
              </ThemeProvider>
            </div>
            <code>{mode}Theme</code>
          </div>
        ))}
      </div>
      <div className={hx.themeBar}>
        <div className={hx.swatches}>
          {ACCENTS.map(a => (
            <span
              key={a.key}
              data-on={a.key === accent ? 'true' : undefined}
              style={{ background: accentPresets[a.key].accentColor }}
              onPointerEnter={() => setAccent(a.key)}
              onClick={() => setAccent(a.key)}
            />
          ))}
        </div>
        <code className={hx.themeCode}>accentPresets.{accent}</code>
      </div>
    </div>
  );
}

function FeatureArtifact({ k, registry }: { k: string; registry: RegistryCardSummary }) {
  switch (k) {
    case 'oss':
      return (
        <div className={hx.repo}>
          <div className={hx.repoHead}>
            <GitHubIcon size={16} />
            <span>PartyLayer / <b>PartyLayer</b></span>
            <em>MIT</em>
          </div>
          <ul className={hx.repoTree}>
            <li data-reveal-item="" style={{ '--hx-i': 0 } as React.CSSProperties}><FolderGlyph /><b>packages</b><span>react  sdk  core  provider  session</span></li>
            <li data-reveal-item="" style={{ '--hx-i': 1 } as React.CSSProperties}><FolderGlyph /><b>registry</b><span>v1/stable  v1/beta</span></li>
            <li data-reveal-item="" style={{ '--hx-i': 2 } as React.CSSProperties}><FolderGlyph /><b>apps</b><span>demo  tokenization  dvp</span></li>
            <li data-reveal-item="" style={{ '--hx-i': 3 } as React.CSSProperties}><FileGlyph /><b>LICENSE</b><span>MIT</span></li>
          </ul>
          <div className={hx.repoClone}><span>$</span> git clone github.com/PartyLayer/PartyLayer</div>
        </div>
      );
    case 'registry':
      return (
        <div className={hx.registry}>
          <div className={hx.regUrl}>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></svg>
            {registry.path}
          </div>
          <div className={hx.regBody}>
            <dl className={hx.regMeta}>
              <div><dt>schemaVersion</dt><dd>{registry.schemaVersion}</dd></div>
              <div><dt>channel</dt><dd>{registry.channel}</dd></div>
              <div><dt>sequence</dt><dd>{registry.sequence}</dd></div>
              <div><dt>publishedAt</dt><dd>{registry.publishedAt.slice(0, 10)}</dd></div>
              <div><dt>wallets</dt><dd>{registry.wallets}</dd></div>
            </dl>
            <div className={hx.json}>
              {'{\n'}
              {'  '}<span className={hx.k}>&quot;id&quot;</span>: <span className={hx.s}>&quot;{registry.entry.id}&quot;</span>,{'\n'}
              {'  '}<span className={hx.k}>&quot;name&quot;</span>: <span className={hx.s}>&quot;{registry.entry.name}&quot;</span>,{'\n'}
              {'  '}<span className={hx.k}>&quot;supportedNetworks&quot;</span>: [{'\n    '}{registry.entry.supportedNetworks.map((n, i) => <span key={n}>{i ? ', ' : ''}<span className={hx.s}>&quot;{n}&quot;</span></span>)}{'\n  '}],{'\n'}
              {'  '}<span className={hx.k}>&quot;adapter&quot;</span>: {'{ '}<span className={hx.k}>&quot;transport&quot;</span>: <span className={hx.s}>&quot;{registry.entry.transport}&quot;</span>{' }'},{'\n'}
              {'  '}<span className={hx.k}>&quot;cip0103&quot;</span>: {'{ '}<span className={hx.k}>&quot;native&quot;</span>: <span className={hx.b}>{String(registry.entry.native)}</span>{' }\n'}
              {'}'}
            </div>
          </div>
        </div>
      );
    case 'multi':
      return <MultiWalletArtifact />;
    case 'cip':
      return (
        <div className={hx.cip}>
          <div className={hx.cipHead}><span>CIP-0103</span>mandatory methods</div>
          <ul className={hx.cipMethods}>
            {CIP_MANDATORY.map((m, i) => (
              <li key={m} data-reveal-item="" style={{ '--hx-i': i } as React.CSSProperties}><CheckGlyph />{m}</li>
            ))}
          </ul>
          <div className={hx.cipEvents}>
            <span>events</span>
            {CIP_EVENTS.map(e => <code key={e}>{e}</code>)}
          </div>
        </div>
      );
    case 'ts':
      return (
        <div className={hx.editor}>
          <div className={hx.editorTab}><span>TS</span>wallet.ts</div>
          <ol className={hx.editorCode}>
            <li><span className={hx.kw}>import type</span> {'{ '}<span className={hx.ty}>PartyId</span>{' }'} <span className={hx.kw}>from</span> <span className={hx.str}>&apos;@partylayer/react&apos;</span>;</li>
            <li />
            <li><span className={hx.kw}>const</span> party: <span className={hx.ty}>PartyId</span> = session.partyId;</li>
            <li><span className={hx.kw}>const</span> typo: <span className={hx.ty}>PartyId</span> = <span className={hx.squiggle}><span className={hx.str}>&apos;alice::1220&apos;</span></span>;</li>
          </ol>
          <div className={hx.tsError}>
            <span className={hx.tsCode}>ts(2322)</span>
            Type &apos;string&apos; is not assignable to type &apos;<span className={hx.ty}>PartyId</span>&apos;.
          </div>
        </div>
      );
    case 'theme':
      return <ThemeArtifact />;
  }
  return null;
}

function ProofBar({ registry }: { registry: RegistryCardSummary }) {
  const bentoRef = useReveal<HTMLDivElement>();
  return (
    <section id="features" className={sx.section} style={{ paddingTop: 0 }}>
      <div className={styles.container}>
        <div className={hx.bento} ref={bentoRef}>
          {proofItems.map((item, i) => (
            <div key={item.key} className={hx.card} data-k={item.key} style={{ '--hx-i': i } as React.CSSProperties}>
              <div className={hx.art} aria-hidden="true"><FeatureArtifact k={item.key} registry={registry} /></div>
              <div className={hx.cardText}>
                <h3 className={hx.cardTitle}>{item.title}</h3>
                <p className={hx.cardBody}>{item.description}</p>
              </div>
            </div>
          ))}
        </div>

        <div className={sx.badges}>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={sx.pill}>
            <GitHubIcon size={17} />
            <span>Star on GitHub</span>
          </a>
          <a href={NPM_URL} target="_blank" rel="noopener noreferrer" className={sx.pill}>
            <NpmIcon size={17} />
            <span>@partylayer/react</span>
          </a>
        </div>
      </div>
    </section>
  );
}

/* ─── Quickstart data ───────────────────────────────────────────────────────
 * Every file below is real: the React and Next.js files are the quick-start
 * guide's own (docs/quick-start.md), the install lines are the packages'
 * documented commands, and every snippet that imports @partylayer compiles
 * in gate:docs-snippets. */

const INSTALL_REACT = `npm install @partylayer/react @tanstack/react-query

# or with yarn
yarn add @partylayer/react @tanstack/react-query

# or with pnpm
pnpm add @partylayer/react @tanstack/react-query`;

const REACT_MAIN = `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PartyLayerKit } from '@partylayer/react';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PartyLayerKit network="devnet" appName="My dApp">
      <App />
    </PartyLayerKit>
  </StrictMode>,
);`;

const REACT_APP = `import { ConnectButton } from '@partylayer/react';

export default function App() {
  return (
    <main>
      <h1>My Canton dApp</h1>
      <ConnectButton />
    </main>
  );
}`;

const NEXT_PROVIDERS = `'use client';

import type { ReactNode } from 'react';
import { PartyLayerKit } from '@partylayer/react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <PartyLayerKit network="devnet" appName="My dApp">
      {children}
    </PartyLayerKit>
  );
}`;

const NEXT_LAYOUT = `import type { ReactNode } from 'react';
import { Providers } from './providers';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Providers>{children}</Providers></body>
    </html>
  );
}`;

const NEXT_PAGE = `'use client';

import { ConnectButton } from '@partylayer/react';

export default function Home() {
  return (
    <main>
      <h1>My Canton dApp</h1>
      <ConnectButton />
    </main>
  );
}`;

const INSTALL_SDK = 'npm install @partylayer/sdk';

const VANILLA_MAIN = `import { createPartyLayer } from '@partylayer/sdk';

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
}`;

const CIP_ACCOUNTS = `import { usePartyLayer } from '@partylayer/react';

// Render inside PartyLayerKit after connecting a wallet.
function WalletAccounts() {
  const client = usePartyLayer();
  const readAccounts = async () => {
    const accounts = await client.asProvider().request({ method: 'listAccounts' });
    console.log(accounts);
  };
  return <button onClick={readAccounts}>Read connected accounts</button>;
}`;

type QuickFile = { name: string; code: string };
/** `pkg`: an install step also shows what that package brings, read from its package.json. */
type QuickStep = { label: string; files: QuickFile[]; pkg?: 'react' | 'sdk' };
const QUICK_TABS: { id: string; label: string; steps: QuickStep[]; renders: boolean }[] = [
  {
    id: 'react',
    label: 'React',
    renders: true,
    steps: [
      { label: 'Install', files: [{ name: 'terminal', code: INSTALL_REACT }], pkg: 'react' },
      { label: 'Wrap', files: [{ name: 'main.tsx', code: REACT_MAIN }] },
      { label: 'Connect', files: [{ name: 'App.tsx', code: REACT_APP }] },
    ],
  },
  {
    id: 'next',
    label: 'Next.js',
    renders: true,
    steps: [
      { label: 'Install', files: [{ name: 'terminal', code: INSTALL_REACT }], pkg: 'react' },
      { label: 'Wrap', files: [{ name: 'app/providers.tsx', code: NEXT_PROVIDERS }, { name: 'app/layout.tsx', code: NEXT_LAYOUT }] },
      { label: 'Connect', files: [{ name: 'app/page.tsx', code: NEXT_PAGE }] },
    ],
  },
  {
    id: 'vanilla',
    label: 'Vanilla JS',
    renders: false,
    steps: [
      { label: 'Install', files: [{ name: 'terminal', code: INSTALL_SDK }], pkg: 'sdk' },
      { label: 'Connect', files: [{ name: 'main.ts', code: VANILLA_MAIN }] },
    ],
  },
  {
    id: 'cip0103',
    label: 'CIP-0103',
    renders: false,
    steps: [
      { label: 'Request', files: [{ name: 'WalletAccounts.tsx', code: CIP_ACCOUNTS }] },
    ],
  },
];

/** The create-partylayer-app templates (packages/create-partylayer-app). */
const CREATE_TEMPLATES = [
  { id: 'react-vite', label: 'React + Vite' },
  { id: 'next-ssr', label: 'Next.js' },
  { id: 'vue-nuxt-pinia', label: 'Nuxt' },
  { id: 'vanilla', label: 'Vanilla TS' },
] as const;

function createCommand(template: string): string {
  return `npm create partylayer-app@latest my-dapp -- --template ${template} --pm npm`;
}

/** Copies text, with a textarea fallback where the async clipboard is refused. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

/* ─── Supported wallets: a filterable directory of the bundled registry ─────
 * Rendered on the server from the same manifest the picker reads, so every
 * wallet is in the HTML with its final layout; the filters only hide cards
 * once the page is interactive, and with no script every card shows. Each
 * card is a list item whose name is a heading, so a reader can jump wallet
 * to wallet. Connection types and capabilities are read from each entry. */

const KIND_LABELS: Record<WalletKind, string> = {
  extension: 'Extension',
  popup: 'Popup',
  mobile: 'Mobile',
  remote: 'Remote',
  script: 'Script',
};
/** Capability flags worth showing, in reading order, with their labels. */
const CAPABILITY_LABELS: [string, string][] = [
  ['submitTransaction', 'Submit tx'],
  ['signMessage', 'Sign message'],
  ['signTransaction', 'Sign tx'],
  ['transactionStatus', 'Tx status'],
  ['ledgerApi', 'Ledger API'],
  ['events', 'Events'],
  ['remoteSigner', 'Remote signer'],
];

function WalletGrid() {
  const [net, setNet] = useState<NetworkFilter>('all');
  const [kind, setKind] = useState<WalletKind | 'all'>('all');
  const wallets = useLandingWallets();
  const counts = facetCounts(wallets, net, kind);
  const shown = counts.shown;
  const total = wallets.length;
  const netCount = (n: NetworkFilter) => counts.networks[n];
  const kindCount = (k: WalletKind | 'all') => counts.kinds[k];

  return (
    <section id="wallets" className={`${sx.section} ${sx.ruled}`}>
      <div className={styles.container}>
        <div className={sx.splitHead}>
          <h2 className={sx.h2}>Supported wallets</h2>
          <p className={sx.lede}>Canton wallets in the PartyLayer registry, with beta integrations marked below.</p>
        </div>

        <div className={dx.toolbar}>
          <div className={dx.filter} role="group" aria-label="Filter by network">
            <span className={dx.filterLabel} aria-hidden="true">Network</span>
            {(['all', ...NETWORK_ORDER] as NetworkFilter[]).map(n => (
              <button key={n} type="button" className={dx.chip} aria-pressed={net === n} data-empty={netCount(n) === 0 ? 'true' : undefined} onClick={() => setNet(n)}>
                {n === 'all' ? 'All' : n[0].toUpperCase() + n.slice(1)}
                <span className={dx.count}>{netCount(n)}</span>
              </button>
            ))}
          </div>
          <div className={dx.filter} role="group" aria-label="Filter by connection">
            <span className={dx.filterLabel} aria-hidden="true">Connection</span>
            {(['all', ...KIND_ORDER] as (WalletKind | 'all')[]).map(k => (
              <button key={k} type="button" className={dx.chip} aria-pressed={kind === k} data-empty={kindCount(k) === 0 ? 'true' : undefined} onClick={() => setKind(k)}>
                {k === 'all' ? 'All' : KIND_LABELS[k]}
                <span className={dx.count}>{kindCount(k)}</span>
              </button>
            ))}
          </div>
          <p className={dx.status} role="status" aria-live="polite">
            {shown === total ? `${total} wallets` : `${shown} of ${total} wallets`}
          </p>
        </div>

        <ul className={dx.grid}>
          {wallets.map(wallet => {
            const kinds = walletKinds(wallet);
            const caps = CAPABILITY_LABELS.filter(([key]) => wallet.capabilities.includes(key));
            return (
              <li key={wallet.id} className={dx.card} hidden={!walletMatches(wallet, net, kind)} data-beta={wallet.beta ? 'true' : undefined}>
                <div className={dx.cardHead}>
                  <img src={wallet.icon} alt={`${wallet.name} logo`} width={44} height={44} loading="lazy" decoding="async" />
                  <h3 className={dx.name}>{wallet.name}</h3>
                  {wallet.beta && <span className={dx.beta} title="A beta integration: available, still being validated">Beta</span>}
                  <span className={dx.kinds}>{kinds.map(k => KIND_LABELS[k]).join(' / ') || transportLabel(wallet)}</span>
                </div>
                <p className={dx.desc}>{cardDescription(wallet)}</p>
                {caps.length > 0 && (
                  <ul className={dx.caps} aria-label={`${wallet.name} capabilities`}>
                    {caps.map(([key, label]) => <li key={key}>{label}</li>)}
                  </ul>
                )}
                <div className={dx.cardFoot}>
                  <span className={dx.nets}>
                    {NETWORK_ORDER.filter(n => wallet.supportedNetworks.includes(n)).map(n => (
                      <span key={n} className={dx.net} data-net={n}>{n}</span>
                    ))}
                  </span>
                  <Link href={`/wallets/${wallet.id}`} className={dx.link}>Integration details →</Link>
                </div>
              </li>
            );
          })}
        </ul>
        {shown === 0 && (
          <div className={dx.empty}>
            <p>No wallet in the registry matches both filters.</p>
            <button type="button" className={dx.chip} onClick={() => { setNet('all'); setKind('all'); }}>Clear filters</button>
          </div>
        )}

        <div className={dx.foot}>
          <p>
            Wallet providers can apply for registry inclusion.{' '}
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={sx.textLink}>Learn more →</a>
          </p>
        </div>
      </div>
    </section>
  );
}

/* ─── Developer quickstart ──────────────────────────────────────────────────
 * Left: the scaffolder first (one command, a template picker), then the
 * guides. Right: a code window with one tab per stack and the steps of the
 * path (install, wrap, connect) inside it, copy per step, and for the React
 * stacks the shipped button the code renders, live. */

function CopyButton({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onCopy = () => {
    void copyText(text).then(() => {
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    });
  };
  return (
    <button type="button" onClick={onCopy} className={className} data-copied={copied ? 'true' : 'false'} aria-label={copied ? 'Copied' : label}>
      <CopyGlyph done={copied} />
      <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

/** What an install step brings, from the package's own package.json. */
function PackagePanel({ pkg }: { pkg: PackageFacts['react'] }) {
  return (
    <div className={qx.pkg}>
      <div className={qx.fileName}>node_modules/{pkg.name}/package.json</div>
      <dl className={qx.pkgRows}>
        <dt>{pkg.name}</dt><dd>{pkg.version}</dd>
        <dt>Includes</dt><dd>{pkg.includes.map((name, i) => <span key={name}>{i > 0 && ', '}<span className={qx.word}>{name}</span></span>)}</dd>
        {pkg.adapters > 0 && <><dt>Bundled</dt><dd>{pkg.adapters} wallet integration packages</dd></>}
        {pkg.peers.length > 0 && <><dt>Peers</dt><dd>{pkg.peers.map(([name, range], i) => <span key={name}>{i > 0 && ', '}<span className={qx.word}>{name} {range}</span></span>)}</dd></>}
      </dl>
    </div>
  );
}

function DeveloperQuickstart({ packages }: { packages: PackageFacts }) {
  const [activeTab, setActiveTab] = useState(QUICK_TABS[0].id);
  const [stepIndex, setStepIndex] = useState(0);
  const [template, setTemplate] = useState<(typeof CREATE_TEMPLATES)[number]['id']>('react-vite');
  const tab = QUICK_TABS.find(t => t.id === activeTab)!;
  const step = tab.steps[Math.min(stepIndex, tab.steps.length - 1)];
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const stepRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectTab = (id: string) => {
    const next = QUICK_TABS.find(t => t.id === id)!;
    setActiveTab(id);
    // Keep the reader on the same step where the stack has it.
    setStepIndex(i => Math.min(i, next.steps.length - 1));
  };

  const roving = (count: number, current: number, onMove: (i: number) => void, refs: React.MutableRefObject<(HTMLButtonElement | null)[]>) => (e: React.KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const jump = e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null;
    if (!delta && jump === null) return;
    e.preventDefault();
    const next = jump ?? (current + delta + count) % count;
    onMove(next);
    refs.current[next]?.focus();
  };

  const tabIndex = QUICK_TABS.findIndex(t => t.id === activeTab);
  const currentStep = Math.min(stepIndex, tab.steps.length - 1);
  const copyAll = step.files.map(f => f.code).join('\n\n');
  const nextStep = tab.steps[currentStep + 1];

  return (
    <section id="quickstart" className={`${sx.section} ${sx.ruled}`}>
      <div className={styles.container}>
        <div className={qx.grid}>
          <div className={qx.copyCol}>
            <h2 className={sx.h2}>Developer quickstart</h2>
            <p className={sx.lede}>Add wallet connectivity to your Canton dapp in minutes.</p>

            <div className={qx.create}>
              <div className={qx.createHead}>
                <span className={qx.createTitle}>Start from a template</span>
                <span className={qx.createMeta}>create-partylayer-app</span>
              </div>
              <div className={qx.templates} role="group" aria-label="Template">
                {CREATE_TEMPLATES.map(t => (
                  <button key={t.id} type="button" aria-pressed={template === t.id} onClick={() => setTemplate(t.id)}>{t.label}</button>
                ))}
              </div>
              <div className={qx.command}>
                <code>
                  <span className={qx.prompt} aria-hidden="true">$ </span>
                  {createCommand(template).split(' ').map((word, i) => (
                    <span key={i}>{i > 0 && ' '}<span className={qx.word}>{word}</span></span>
                  ))}
                </code>
                <CopyButton text={createCommand(template)} label="Copy the create command" className={qx.commandCopy} />
              </div>
            </div>

            <div className={qx.actions}>
              <Link href="/docs" className={sx.inkButton}><BookIcon size={16} /> Full Documentation</Link>
              <Link href="/kit-demo" className={sx.ghostButton}>
                <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" /></svg>
                Interactive Demo
              </Link>
            </div>
            <nav className={qx.guides} aria-label="Guides">
              <a href="/docs/quick-start">React and Next.js quickstart <span className={qx.arrow}>→</span></a>
              <a href="/docs/vue">Vue and Nuxt guide <span className={qx.arrow}>→</span></a>
              <a href="/docs/react-native">React Native guide <span className={qx.arrow}>→</span></a>
              <a href="/docs/integration-support">Get integration help <span className={qx.arrow}>→</span></a>
            </nav>
          </div>

          <div className={qx.window}>
            <div className={qx.bar}>
              <div className={qx.tabs} role="tablist" aria-label="Quickstart examples" onKeyDown={roving(QUICK_TABS.length, tabIndex, i => selectTab(QUICK_TABS[i].id), tabRefs)}>
                {QUICK_TABS.map((t, i) => (
                  <button
                    key={t.id}
                    ref={el => { tabRefs.current[i] = el; }}
                    type="button"
                    role="tab"
                    id={`qs-tab-${t.id}`}
                    aria-selected={activeTab === t.id}
                    aria-controls="qs-panel"
                    tabIndex={activeTab === t.id ? 0 : -1}
                    className={qx.tab}
                    onClick={() => selectTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={qx.steps}>
              <div className={qx.stepList} role="tablist" aria-label={`${tab.label} steps`} onKeyDown={roving(tab.steps.length, currentStep, setStepIndex, stepRefs)}>
                {tab.steps.map((s, i) => (
                  <button
                    key={s.label}
                    ref={el => { stepRefs.current[i] = el; }}
                    type="button"
                    role="tab"
                    id={`qs-step-${i}`}
                    aria-selected={currentStep === i}
                    aria-controls="qs-panel"
                    tabIndex={currentStep === i ? 0 : -1}
                    className={qx.step}
                    data-done={i < currentStep ? 'true' : undefined}
                    onClick={() => setStepIndex(i)}
                  >
                    <span className={qx.stepNo} aria-hidden="true">{i + 1}</span>
                    {s.label}
                  </button>
                ))}
              </div>
              <CopyButton text={copyAll} label={`Copy the ${step.label.toLowerCase()} step`} className={qx.copy} />
            </div>
            {/* One fixed height for every step, so switching never moves the
                page. A step that is not the last ends on the way to the next
                one, which takes the room a short step leaves. */}
            <div className={qx.stage}>
              <div className={qx.body} role="tabpanel" id="qs-panel" aria-labelledby={`qs-tab-${activeTab} qs-step-${currentStep}`} tabIndex={0}>
                {step.files.map(file => (
                  <div key={file.name} className={qx.file} data-terminal={file.name === 'terminal' ? 'true' : undefined}>
                    <div className={qx.fileName}>{file.name}</div>
                    <HighlightedCode code={file.code} showLineNumbers={file.name !== 'terminal'} />
                  </div>
                ))}
                {step.pkg && <PackagePanel pkg={packages[step.pkg]} />}
              </div>
              {nextStep && (
                <button type="button" className={qx.next} onClick={() => setStepIndex(currentStep + 1)}>
                  <span className={qx.nextLabel}>Next</span>
                  <span className={qx.stepNo} aria-hidden="true">{currentStep + 2}</span>
                  <span>{nextStep.label}</span>
                  <span className={qx.nextFiles}>{nextStep.files.map(f => f.name).join(', ')}</span>
                  <span className={qx.nextArrow} aria-hidden="true">→</span>
                </button>
              )}
            </div>
            <div className={qx.foot}>
              {tab.renders ? (
                <>
                  <span className={qx.footLabel}>Renders</span>
                  {/* The shipped button inside the same kit; inert, so it is a
                      picture of what the code renders, not a second control. */}
                  <div className={qx.preview} inert>
                    <span className={qx.previewTitle} aria-hidden="true">My Canton dApp</span>
                    <ConnectButton showNetwork="never" />
                  </div>
                </>
              ) : (
                <>
                  <span className={qx.footLabel}>{tab.id === 'vanilla' ? '@partylayer/sdk' : 'CIP-0103'}</span>
                  <span className={qx.footMeta}>{tab.id === 'vanilla' ? 'Your own buttons, the SDK\u2019s connection.' : 'client.asProvider() is the connected wallet\u2019s provider.'}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Interactive demo: an ink band holding the live controls ────────────── */

function FactIcon({ kind }: { kind: 'wallet' | 'session' | 'network' }) {
  const paths = {
    wallet: <><path d="M3 6.5A1.5 1.5 0 014.5 5h11A1.5 1.5 0 0117 6.5v8a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 14.5z" /><path d="M13 10.5h1.5M3 8h14" /></>,
    session: <><path d="M6.5 6.5L3 10l3.5 3.5M13.5 6.5L17 10l-3.5 3.5M11.5 4.5l-3 11" /></>,
    network: <><path d="M10 3v14M3 10h14" /><path d="M10 3c2.2 2 3.3 4.3 3.3 7S12.2 15 10 17c-2.2-2-3.3-4.3-3.3-7S7.8 5 10 3z" /><circle cx="10" cy="10" r="7" /></>,
  };
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[kind]}
    </svg>
  );
}

const PACKAGE_VERSION = reactPackage.version;

/** The connected session, as the kit reports it: no value here is invented. */
function DemoSession() {
  const { party, networkId } = useAccount();
  const session = useClientSession();
  const wallets = useLandingWallets();
  if (!party || !session) return null;
  const f = formatPartyId(party);
  const wallet = wallets.find(w => w.id === session.walletId);
  const since = new Date(session.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (
    <div className={sx.demoSession}>
      <div className={sx.demoIdentity}>
        <span className={sx.demoAvatar}>
          <PartyAvatar id={party} size={56} />
          {wallet && <img src={wallet.icon} alt="" width={22} height={22} className={sx.demoBadge} />}
        </span>
        <div style={{ minWidth: 0 }}>
          <div className={sx.demoHint}>{f.hint || f.short}</div>
          <div className={sx.demoFp} title={f.full}>{f.hint ? `::${f.fingerprintShort}` : f.full}</div>
        </div>
      </div>
      <dl className={sx.demoFacts}>
        <div><dt>Wallet</dt><dd>{wallet?.name ?? session.walletId}</dd></div>
        <div><dt>Network</dt><dd className={sx.mono}>{networkId ?? session.network}</dd></div>
        <div><dt>Connected at</dt><dd className={sx.mono}>{since}</dd></div>
        <div><dt>Status</dt><dd><SessionIndicator compact /></dd></div>
      </dl>
      {session.capabilitiesSnapshot.length > 0 && (
        <div className={sx.demoCaps} aria-label="Capabilities the wallet granted">
          {session.capabilitiesSnapshot.map(c => <span key={c}>{c}</span>)}
        </div>
      )}
    </div>
  );
}

function DemoCTA({ networkControl }: { networkControl: DemoNetworkControl }) {
  const theme = useLandingTheme();
  const { status, isConnected } = useAccount();
  const wallets = useLandingWallets();
  const available = wallets.filter(w => w.supportedNetworks.includes(networkControl.network));

  return (
    <section id="demo" className={sx.band}>
      <div className={styles.container}>
        <div className={sx.bandGrid}>
          <div className={sx.demoCopy}>
            <h2 className={sx.h2}>Interactive demo</h2>
            <p className={sx.lede}>Choose a Canton network and open the wallet picker.</p>
            <ul className={sx.facts}>
              <li>
                <FactIcon kind="wallet" />
                <div><strong>Real wallets.</strong> The picker lists the registry&rsquo;s wallets for the network you choose, and connecting opens the wallet itself.</div>
              </li>
              <li>
                <FactIcon kind="session" />
                <div><strong>A real CIP-0103 session.</strong> The party, network and capabilities shown after you connect are what the wallet returned, read live from the kit&rsquo;s hooks.</div>
              </li>
              <li>
                <FactIcon kind="network" />
                <div><strong>Devnet by default.</strong> Switch to Testnet or Mainnet in the app&rsquo;s header; the page reloads on the network you pick.</div>
              </li>
            </ul>
            <Link href="/kit-demo" className={sx.bandLink}>Open the full kit demo <span aria-hidden="true">→</span></Link>
          </div>

          <div className={sx.app}>
            <div className={sx.appHeader}>
              <h4 className={sx.consoleTitle}>Your dApp</h4>
              <div className={sx.appControls}>
                <DemoNetworkSelector {...networkControl} dark={theme === 'dark'} variant="pill" />
                <ConnectButton showNetwork="never" />
              </div>
            </div>

            <div className={sx.appStage}>
              {isConnected ? <DemoSession /> : (
                <div className={sx.demoEmpty}>
                  <div className={sx.constellation} aria-hidden="true">
                    {available.slice(0, 7).map(w => <img key={w.id} src={w.icon} alt="" width={44} height={44} loading="lazy" decoding="async" />)}
                  </div>
                  <p className={sx.demoCount}>{available.length} registry wallets on {networkControl.networkLabel}</p>
                  <ConnectButton className={sx.heroConnect} label="Choose a wallet" />
                </div>
              )}
            </div>

            <div className={sx.appFoot} aria-hidden="true">
              <span><span className={sx.dimText}>useAccount().status</span> {status}</span>
              <span>@partylayer/react {PACKAGE_VERSION}</span>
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
        {/* Closing row: the one command, the docs, the source. */}
        <div className={sx.closing}>
          <p className={sx.closingLine}>Install once. Connect every supported Canton&nbsp;wallet.</p>
          <div className={sx.closingActions}>
            <CopyInstallButton />
            <Link href="/docs" className={styles.primary}><BookIcon size={18} /> Read the docs</Link>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={sx.ghostButton}>
              <GitHubIcon size={16} /> GitHub
            </a>
          </div>
        </div>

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
          <div className={sx.footLegal}>
            <p>&copy; {year} PartyLayer. MIT License.</p>
            <a href={NPM_URL} target="_blank" rel="noopener noreferrer" className={sx.version}>@partylayer/react {PACKAGE_VERSION}</a>
          </div>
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

      {/* The closing graphic: the wordmark at the width of the page, cut by
          the page's edge. Drawn from the logo's own outline, not set in a font. */}
      <div className={sx.giant} aria-hidden="true">
        <svg viewBox={WORDMARK_VIEWBOX} preserveAspectRatio="xMidYMin meet">
          <defs>
            <linearGradient id="pl-foot-wordmark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.13" />
              <stop offset="0.85" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={WORDMARK_PATH} fill="url(#pl-foot-wordmark)" />
        </svg>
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

function LandingContent({ networkControl, registryCard, packages }: { networkControl: DemoNetworkControl; registryCard: RegistryCardSummary; packages: PackageFacts }) {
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
          <ProofBar registry={registryCard} />
          <WalletGrid />
          <DeveloperQuickstart packages={packages} />
          <DemoCTA networkControl={networkControl} />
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

export default function Home({ registryCard, wallets, packages }: { registryCard: RegistryCardSummary; wallets: readonly LandingWallet[]; packages: PackageFacts }) {
  const networkControl = useDemoNetwork();
  // The kit follows the page's chosen theme, never the OS.
  const theme = useLandingTheme();
  useThemeAttribute();
  // `?layout=wide` shows the two-pane picker; compact is the default.
  const [layout] = useConnectLayoutParam();
  const { network } = networkControl;
  // The kit's logos come from the same list as every wallet on the page.
  const walletIcons = useMemo(() => Object.fromEntries(wallets.map(w => [w.id, w.icon])), [wallets]);
  // No mount gate: PartyLayerKit renders server-side in its disconnected state
  // (session restore runs in a mount effect, not during render, so the first
  // client render matches the server's disconnected paint, no hydration mismatch).
  // This lets the apex (H1, hero, all static copy) paint from the server for SEO,
  // and removes the prior loading-skeleton flash.
  return (
    <PartyLayerKit
      network={network}
      channel="beta"
      walletIcons={walletIcons}
      appName="PartyLayer"
      appIcon="/favicon-new.svg"
      walletOrder={CANONICAL_WALLET_ORDER}
      theme={theme}
      additionalAdapters={DEMO_ADDITIONAL_ADAPTERS} walletConnect={DEMO_WALLET_CONNECT}
      registryUrl="/registry"
      sessionOptions={APEX_SESSION_OPTIONS}
      layout={layout}
    >
      <LandingWalletsContext.Provider value={wallets}>
        <LandingContent networkControl={networkControl} registryCard={registryCard} packages={packages} />
      </LandingWalletsContext.Provider>
    </PartyLayerKit>
  );
}
