'use client';

/**
 * The kit playground's shared parts: its state, the generated code, the
 * controls, the staged kit pictures and the session tools. Each page layout
 * arranges these; none of them owns a layout of its own.
 *
 * Two kinds of kit UI appear on the page:
 * - the live ConnectButton (exactly one), on the page's real client, which
 *   opens the real picker and holds the real session;
 * - staged pictures (the open picker, the connected account in each
 *   accountStatus) on scripted clients, inert and hidden from assistive tech,
 *   so a visitor sees every option applied without connecting first.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  ConnectButton,
  LanguageSelector,
  PartyAvatar,
  WalletModal,
  accentPresets,
  partyLayerLocales,
  themes,
  useAccount,
  useClientSession,
  usePartyLayer,
  useSignMessage,
  useWallets,
  type ConnectLayout,
  type PartyLayerLocale,
} from '@partylayer/react';
import { isCip0103Native } from '@partylayer/sdk';
import { ShowcaseKit } from '../hero-showcase';
import { sortByCanonicalOrder } from '../../lib/wallet-order';
import { registryIconUrl } from '../../lib/registry-icon';
import type { DemoNetwork, DemoNetworkControl } from '../components/DemoNetworkSelector';
import s from './playground.module.css';

// ─── State ──────────────────────────────────────────────────────────────────

export type Mode = 'light' | 'dark' | 'auto';
export type Family = keyof typeof themes;
export type Accent = 'default' | keyof typeof accentPresets;
export type Radius = 'default' | 'none' | 'small' | 'medium' | 'large';
export type Font = 'system' | 'rounded';
export type AccountStatus = 'full' | 'avatar' | 'address';

export const MODES: readonly Mode[] = ['light', 'dark', 'auto'];

export const FAMILIES: ReadonlyArray<{ key: Family; label: string; descriptor: string }> = [
  { key: 'default', label: 'Default', descriptor: 'brand' },
  { key: 'midnight', label: 'Midnight', descriptor: 'navy' },
  { key: 'slate', label: 'Slate', descriptor: 'neutral' },
  { key: 'teal', label: 'Teal', descriptor: 'trading' },
  { key: 'gold', label: 'Gold', descriptor: 'premium' },
  { key: 'warm', label: 'Warm', descriptor: 'rose' },
];

/** The family's own accent first, then the presets. */
export const ACCENTS: ReadonlyArray<{ key: Accent; label: string; color: string }> = [
  { key: 'default', label: 'Family accent', color: '' },
  { key: 'blue', label: 'Blue', color: accentPresets.blue.accentColor },
  { key: 'green', label: 'Green', color: accentPresets.green.accentColor },
  { key: 'purple', label: 'Purple', color: accentPresets.purple.accentColor },
  { key: 'orange', label: 'Orange', color: accentPresets.orange.accentColor },
  { key: 'pink', label: 'Pink', color: accentPresets.pink.accentColor },
  { key: 'red', label: 'Red', color: accentPresets.red.accentColor },
];

export const RADII: ReadonlyArray<{ key: Radius; label: string; px: number }> = [
  { key: 'none', label: 'none', px: 0 },
  { key: 'small', label: 'small', px: 8 },
  { key: 'default', label: 'default', px: 10 },
  { key: 'medium', label: 'medium', px: 12 },
  { key: 'large', label: 'large', px: 16 },
];

export const FONTS: ReadonlyArray<{ key: Font; label: string; stack: string }> = [
  { key: 'system', label: 'system', stack: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, Roboto, sans-serif' },
  { key: 'rounded', label: 'rounded', stack: 'ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif' },
];

export const ACCOUNT_STATUSES: readonly AccountStatus[] = ['full', 'avatar', 'address'];
export const SAMPLE_PARTIES = ['party-alice::1220ab', 'party-bob::99f7c2', 'party-carol::5e3d10', 'party-dave::77aa01'];

/** The URL parameter each option is shared under; defaults are left out. */
const PARAMS = {
  mode: 'theme', family: 'family', accent: 'accent', radius: 'radius', font: 'font',
  footer: 'footer', locale: 'locale', direction: 'dir', account: 'account', layout: 'layout',
} as const;

const LOCALES = new Set<string>(partyLayerLocales.map((l) => l.locale));
const oneOf = <T extends string>(list: readonly T[], value: string | null): T | null =>
  value !== null && (list as readonly string[]).includes(value) ? (value as T) : null;

/**
 * Runs an option change as a short cross-fade of the page (a view transition:
 * opacity only, 180ms), so a theme change reads as one move rather than a
 * flash. Without the API, or with reduced motion, the change is immediate.
 */
function animated<T>(set: (v: T) => void): (v: T) => void {
  return (v: T) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (!doc.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      set(v);
      return;
    }
    doc.startViewTransition(() => flushSync(() => set(v)));
  };
}

export function usePlayground() {
  const [mode, setModeRaw] = useState<Mode>('light');
  const [family, setFamilyRaw] = useState<Family>('default');
  const [accent, setAccentRaw] = useState<Accent>('default');
  const [radius, setRadiusRaw] = useState<Radius>('default');
  const [font, setFontRaw] = useState<Font>('system');
  const [showAttribution, setShowAttributionRaw] = useState(true);
  const [locale, setLocale] = useState<PartyLayerLocale>('en');
  const [direction, setDirection] = useState<'ltr' | 'rtl' | undefined>(undefined);
  const [accountStatus, setAccountStatusRaw] = useState<AccountStatus>('full');
  const [layout, setLayoutRaw] = useState<ConnectLayout>('compact');
  const [systemDark, setSystemDark] = useState(false);
  const [fromUrl, setFromUrl] = useState(false);

  // Every option lives in the URL, so a configuration can be shared. Read
  // after mount, so the server render and the first client render agree.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const m = oneOf(MODES, q.get(PARAMS.mode));
    if (m) setModeRaw(m);
    const f = oneOf(FAMILIES.map((x) => x.key), q.get(PARAMS.family));
    if (f) setFamilyRaw(f);
    const a = oneOf(ACCENTS.map((x) => x.key), q.get(PARAMS.accent));
    if (a) setAccentRaw(a);
    const r = oneOf(RADII.map((x) => x.key), q.get(PARAMS.radius));
    if (r) setRadiusRaw(r);
    const fo = oneOf(FONTS.map((x) => x.key), q.get(PARAMS.font));
    if (fo) setFontRaw(fo);
    if (q.get(PARAMS.footer) === 'off') setShowAttributionRaw(false);
    const l = q.get(PARAMS.locale);
    if (l && LOCALES.has(l)) setLocale(l as PartyLayerLocale);
    const d = oneOf(['ltr', 'rtl'] as const, q.get(PARAMS.direction));
    if (d) setDirection(d);
    const ac = oneOf(ACCOUNT_STATUSES, q.get(PARAMS.account));
    if (ac) setAccountStatusRaw(ac);
    const ly = oneOf(['compact', 'wide'] as const, q.get(PARAMS.layout));
    if (ly) setLayoutRaw(ly);
    setFromUrl(true);
  }, []);

  useEffect(() => {
    if (!fromUrl) return;
    const url = new URL(window.location.href);
    const put = (key: string, value: string | null) => {
      if (value === null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    };
    put(PARAMS.mode, mode === 'light' ? null : mode);
    put(PARAMS.family, family === 'default' ? null : family);
    put(PARAMS.accent, accent === 'default' ? null : accent);
    put(PARAMS.radius, radius === 'default' ? null : radius);
    put(PARAMS.font, font === 'system' ? null : font);
    put(PARAMS.footer, showAttribution ? null : 'off');
    put(PARAMS.locale, locale === 'en' ? null : locale);
    put(PARAMS.direction, direction ?? null);
    put(PARAMS.account, accountStatus === 'full' ? null : accountStatus);
    put(PARAMS.layout, layout === 'compact' ? null : layout);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  }, [fromUrl, mode, family, accent, radius, font, showAttribution, locale, direction, accountStatus, layout]);

  useEffect(() => {
    if (mode !== 'auto') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [mode]);

  const isDark = mode === 'dark' || (mode === 'auto' && systemDark);

  // The family resolves to its callable light/dark pair; accent, radius and
  // font compose on top. 'auto' passes the dynamic { lightMode, darkMode }
  // form, so the kit follows the OS and keeps the chosen options.
  const kitTheme = useMemo(() => {
    const overrides = {
      ...(accent === 'default' ? {} : accentPresets[accent]),
      ...(radius === 'default' ? {} : { borderRadius: radius }),
      ...(font === 'system' ? {} : { fontStack: font }),
    };
    const fam = themes[family];
    if (mode === 'auto') return { lightMode: fam.light(overrides), darkMode: fam.dark(overrides) };
    return mode === 'dark' ? fam.dark(overrides) : fam.light(overrides);
  }, [mode, family, accent, radius, font]);

  const effectiveDirection = direction ?? (locale === 'ar' ? 'rtl' : 'ltr');

  const setters = useMemo(() => ({
    setMode: animated(setModeRaw),
    setFamily: animated(setFamilyRaw),
    setAccent: animated(setAccentRaw),
    setRadius: animated(setRadiusRaw),
    setFont: animated(setFontRaw),
    setShowAttribution: animated(setShowAttributionRaw),
    setAccountStatus: animated(setAccountStatusRaw),
    setLayout: animated(setLayoutRaw),
  }), []);

  const reset = useCallback(() => {
    animated<void>(() => {
      setModeRaw('light'); setFamilyRaw('default'); setAccentRaw('default'); setRadiusRaw('default');
      setFontRaw('system'); setShowAttributionRaw(true); setLocale('en'); setDirection(undefined);
      setAccountStatusRaw('full'); setLayoutRaw('compact');
    })(undefined);
  }, []);

  return {
    mode, family, accent, radius, font, showAttribution, locale, setLocale, direction, setDirection,
    effectiveDirection, accountStatus, layout, isDark, kitTheme, reset, ...setters,
  };
}

export type Playground = ReturnType<typeof usePlayground>;

/** How many options differ from the kit's defaults (for a "changed" count). */
export function changedCount(p: Playground): number {
  return [
    p.mode !== 'light', p.family !== 'default', p.accent !== 'default', p.radius !== 'default',
    p.font !== 'system', !p.showAttribution, p.locale !== 'en', p.direction !== undefined,
    p.accountStatus !== 'full', p.layout !== 'compact',
  ].filter(Boolean).length;
}

// ─── Generated code ─────────────────────────────────────────────────────────

type Kind = 'kw' | 'str' | 'tag' | 'attr' | 'fn' | 'punc' | 'plain' | 'com';
type Seg = [Kind, string];
type Line = Seg[];

/** The code for the current options: only what differs from the defaults. */
export function buildCode(p: Playground, network: DemoNetwork): Line[] {
  const imports = ['PartyLayerKit', 'ConnectButton'];
  const overrides: string[] = [];
  if (p.accent !== 'default') overrides.push(`...accentPresets.${p.accent}`);
  if (p.radius !== 'default') overrides.push(`borderRadius: '${p.radius}'`);
  if (p.font !== 'system') overrides.push(`fontStack: '${p.font}'`);
  const arg = overrides.length === 0 ? ''
    : overrides.length === 1 && p.accent !== 'default' ? `accentPresets.${p.accent}`
      : `{ ${overrides.join(', ')} }`;
  if (p.accent !== 'default') imports.push('accentPresets');

  const call = (m: 'light' | 'dark') => {
    if (p.family === 'default') {
      imports.includes(`${m}Theme`) || imports.push(`${m}Theme`);
      return `${m}Theme(${arg})`;
    }
    return `themes.${p.family}.${m}(${arg})`;
  };
  let theme: string | null = null;
  if (p.family === 'default' && !arg) {
    theme = p.mode === 'light' ? null : `"${p.mode}"`;
  } else {
    if (p.family !== 'default') imports.push('themes');
    theme = p.mode === 'auto'
      ? `{{ lightMode: ${call('light')}, darkMode: ${call('dark')} }}`
      : `{${call(p.mode)}}`;
  }

  const attr = (name: string, value: string, isString: boolean): Line =>
    [['plain', '      '], ['attr', name], ['punc', '='], [isString ? 'str' : 'plain', value]];

  const kitProps: Line[] = [
    attr('network', `"${network}"`, true),
    attr('channel', '"beta"', true),
    attr('appName', '"My dApp"', true),
  ];
  if (theme) kitProps.push(attr('theme', theme, theme.startsWith('"')));
  if (p.layout !== 'compact') kitProps.push(attr('layout', `"${p.layout}"`, true));
  if (p.locale !== 'en') kitProps.push(attr('locale', `"${p.locale}"`, true));
  if (p.direction) kitProps.push(attr('direction', `"${p.direction}"`, true));
  if (p.showAttribution) kitProps.push([['plain', '      '], ['attr', 'showAttribution']]);

  const buttonProps: Seg[] = [];
  if (p.accountStatus !== 'full') buttonProps.push(['plain', ' '], ['attr', 'accountStatus'], ['punc', '='], ['str', `"${p.accountStatus}"`]);
  buttonProps.push(['plain', ' '], ['attr', 'showNetwork'], ['punc', '='], ['str', '"never"']);

  return [
    [['kw', 'import'], ['punc', ' { '], ['plain', imports.join(', ')], ['punc', ' } '], ['kw', 'from'], ['plain', ' '], ['str', "'@partylayer/react'"], ['punc', ';']],
    [],
    [['kw', 'export default function'], ['plain', ' '], ['fn', 'App'], ['punc', '() {']],
    [['plain', '  '], ['kw', 'return'], ['punc', ' (']],
    [['plain', '    '], ['tag', '<PartyLayerKit']],
    ...kitProps,
    [['plain', '    '], ['tag', '>']],
    [['plain', '      '], ['tag', '<ConnectButton'], ...buttonProps, ['tag', ' />']],
    [['plain', '    '], ['tag', '</PartyLayerKit>']],
    [['plain', '  '], ['punc', ');']],
    [['punc', '}']],
  ];
}

export function codeText(lines: Line[]): string {
  return lines.map((line) => line.map(([, t]) => t).join('')).join('\n');
}

/**
 * The live code, highlighted, with a copy button. Not a <pre>: the session
 * tools' response is the page's one preformatted block.
 */
export function CodePanel({ lines, title = 'App.tsx', className }: { lines: Line[]; title?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(0);
  const text = codeText(lines);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className={`${s.code} ${className ?? ''}`}>
      <div className={s.codeHead}>
        <span className={s.codeFile}>{title}</span>
        <button type="button" className={s.copy} onClick={copy} aria-label={copied ? 'Code copied' : 'Copy code'}>
          <CopyIcon done={copied} />
          <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
        </button>
        <span className={s.srOnly} role="status">{copied ? 'Code copied to the clipboard' : ''}</span>
      </div>
      <div className={s.codeBody} tabIndex={0} role="region" aria-label="Generated code">
        <code className={s.codeText}>
          {lines.map((line, i) => (
            <span key={i} className={s.codeLine}>
              <span className={s.lineNo} aria-hidden="true">{i + 1}</span>
              <span>{line.length === 0 ? ' ' : line.map(([kind, t], j) => <span key={j} className={s[`t_${kind}`]}>{t}</span>)}</span>
            </span>
          ))}
        </code>
      </div>
    </div>
  );
}

function CopyIcon({ done }: { done: boolean }) {
  return done ? (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="1.4" /><path d="M10.5 3.5V3a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" stroke="currentColor" strokeWidth="1.4" /></svg>
  );
}

// ─── Controls ───────────────────────────────────────────────────────────────

/** A labelled control group. `api` is the prop the control sets, in mono. */
export function Field({ label, api, children, className }: { label: string; api?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`${s.field} ${className ?? ''}`} role="group" aria-label={label}>
      <div className={s.fieldHead}>
        <span className={s.fieldLabel}>{label}</span>
        {api && <code className={s.fieldApi}>{api}</code>}
      </div>
      {children}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, labels, full }: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
  full?: boolean;
}) {
  return (
    <div className={`${s.seg} ${full ? s.segFull : ''}`}>
      {options.map((o) => (
        <button key={o} type="button" className={s.segBtn} aria-pressed={value === o} onClick={() => onChange(o)}>
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export function ModeControl({ p }: { p: Playground }) {
  return (
    <Segmented options={MODES} value={p.mode} onChange={p.setMode} full
      labels={{ light: 'Light', dark: 'Dark', auto: 'Auto' }} />
  );
}

export function FamilyTiles({ p, columns = 3 }: { p: Playground; columns?: 2 | 3 | 6 }) {
  return (
    <div className={s.families} data-columns={columns}>
      {FAMILIES.map((fc) => {
        const pair = themes[fc.key];
        return (
          <button key={fc.key} type="button" className={s.family} aria-pressed={p.family === fc.key}
            onClick={() => p.setFamily(fc.key)}>
            <span className={s.familySwatch} aria-hidden="true">
              <span style={{ background: pair.light.colors.background }}><i style={{ background: pair.light.colors.primary }} /></span>
              <span style={{ background: pair.dark.colors.background }}><i style={{ background: pair.dark.colors.primary }} /></span>
            </span>
            <span className={s.familyName}>{fc.label}</span>{' '}
            <span className={s.familyDesc}>{fc.descriptor}</span>
            <span className={s.srOnly}> theme family</span>
          </button>
        );
      })}
    </div>
  );
}

export function AccentSwatches({ p }: { p: Playground }) {
  const familyAccent = themes[p.family][p.isDark ? 'dark' : 'light'].colors.primary;
  return (
    <div className={s.swatches}>
      {ACCENTS.map((a) => (
        <button key={a.key} type="button" className={s.swatch} aria-pressed={p.accent === a.key}
          aria-label={a.label} title={a.label} onClick={() => p.setAccent(a.key)}
          style={{ ['--sw' as string]: a.color || familyAccent }}>
          {a.key === 'default' && <span className={s.swatchSplit} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

export function RadiusTiles({ p }: { p: Playground }) {
  return (
    <div className={s.radii}>
      {RADII.map((r) => (
        <button key={r.key} type="button" className={s.radius} aria-pressed={p.radius === r.key}
          aria-label={`Corner radius ${r.label}`} title={`${r.label} (${r.px}px)`} onClick={() => p.setRadius(r.key)}>
          <span className={s.radiusCorner} style={{ borderTopLeftRadius: r.px }} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export function FontChips({ p }: { p: Playground }) {
  return (
    <div className={s.seg}>
      {FONTS.map((f) => (
        <button key={f.key} type="button" className={s.segBtn} aria-pressed={p.font === f.key}
          style={{ fontFamily: f.stack }} onClick={() => p.setFont(f.key)}>
          {f.label === 'system' ? 'System' : 'Rounded'}
        </button>
      ))}
    </div>
  );
}

export function LayoutControl({ p }: { p: Playground }) {
  return (
    <div className={s.layouts}>
      {(['compact', 'wide'] as ConnectLayout[]).map((l) => (
        <button key={l} type="button" className={s.layoutBtn} aria-pressed={p.layout === l} onClick={() => p.setLayout(l)}>
          <span className={s.layoutGlyph} data-layout={l} aria-hidden="true"><i /><i /></span>
          <span>{l}</span>
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className={s.switch} onClick={() => onChange(!checked)}>
      <span className={s.switchTrack} aria-hidden="true"><span className={s.switchThumb} /></span>
      <span className={s.switchLabel}>{label}</span>
    </button>
  );
}

export function AttributionControl({ p }: { p: Playground }) {
  return <Switch checked={p.showAttribution} onChange={p.setShowAttribution} label={<code>showAttribution</code>} />;
}

export function LanguageControl({ p }: { p: Playground }) {
  return (
    <div className={s.language}>
      <LanguageSelector aria-label="Wallet UI language" value={p.locale}
        onChange={(next) => { p.setLocale(next); p.setDirection(undefined); }} />
      <label className={s.check}>
        <input type="checkbox" checked={p.effectiveDirection === 'rtl'}
          onChange={(e) => p.setDirection(e.target.checked ? 'rtl' : 'ltr')} />
        <span>RTL</span>
      </label>
    </div>
  );
}

export function AccountStatusControl({ p }: { p: Playground }) {
  return <Segmented options={ACCOUNT_STATUSES} value={p.accountStatus} onChange={p.setAccountStatus} full />;
}

export function SampleAvatars() {
  return (
    <ul className={s.avatars} aria-label="Deterministic avatars for sample party ids">
      {SAMPLE_PARTIES.map((id) => (
        <li key={id} title={id}>
          <PartyAvatar id={id} size={28} />
          <span>{id.split('::')[0].replace('party-', '')}</span>
        </li>
      ))}
    </ul>
  );
}

export function ResetButton({ p }: { p: Playground }) {
  const n = changedCount(p);
  return (
    <button type="button" className={s.reset} onClick={p.reset} disabled={n === 0}>
      Reset{n > 0 ? ` (${n})` : ''}
    </button>
  );
}

/** Copies the page URL, which carries every option, network included. */
export function ShareButton({ className }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <>
      <button type="button" className={`${s.reset} ${className ?? ''}`} onClick={copy}>
        <LinkIcon />
        <span>{copied ? 'Link copied' : 'Copy link'}</span>
      </button>
      <span className={s.srOnly} role="status">{copied ? 'Link to this configuration copied' : ''}</span>
    </>
  );
}

function LinkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.75 9.25a2.5 2.5 0 0 0 3.54 0l2.5-2.5a2.5 2.5 0 0 0-3.54-3.54l-.75.75M9.25 6.75a2.5 2.5 0 0 0-3.54 0l-2.5 2.5a2.5 2.5 0 0 0 3.54 3.54l.75-.75"
        stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ─── The live button and the staged pictures ────────────────────────────────

/** The page's one live ConnectButton. The network chip stays off. */
export function LiveConnectButton({ p, network }: { p: Playground; network: DemoNetwork }) {
  return <ConnectButton key={network} accountStatus={p.accountStatus} showNetwork="never" />;
}

/** Mount after hydration only, so staged pictures never affect the first paint. */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

/**
 * The open picker as a picture: the shipped WalletModal on a scripted client
 * listing the page's real wallets. It inherits the page kit's theme, language,
 * direction, layout and attribution, so every option shows here at once.
 * Its slot has a fixed size in CSS, so nothing moves when it arrives.
 */
export function StagedPicker({ layout, className, frame = 'stage' }: { layout: ConnectLayout; className?: string; frame?: 'stage' | 'sheet' }) {
  const { wallets, isLoading } = useWallets();
  const mounted = useMounted();
  return (
    <div className={`${s.picker} ${className ?? ''}`} data-layout={layout} data-frame={frame} inert aria-hidden="true">
      {mounted && !isLoading && (
        <div className={s.pickerIn}>
          <ShowcaseKit wallets={wallets}>
            <WalletModal isOpen layout={layout} rememberLastWallet={false} onClose={() => {}} />
          </ShowcaseKit>
        </div>
      )}
    </div>
  );
}

/** A connected ConnectButton as a picture, for one accountStatus. */
export function StagedAccount({ status, className }: { status: AccountStatus; className?: string }) {
  const { wallets } = useWallets();
  const mounted = useMounted();
  return (
    <div className={`${s.account} ${className ?? ''}`} inert aria-hidden="true">
      {mounted && (
        <ShowcaseKit wallets={wallets} connected>
          <StagedAccountButton status={status} />
        </ShowcaseKit>
      )}
    </div>
  );
}

function StagedAccountButton({ status }: { status: AccountStatus }) {
  const { status: s2 } = useAccount();
  return s2 === 'connected' ? <ConnectButton showNetwork="never" accountStatus={status} /> : null;
}

// ─── Session tools ──────────────────────────────────────────────────────────

export function SessionPanel({ className }: { className?: string }) {
  const session = useClientSession();
  return (
    <section className={`${s.panel} ${className ?? ''}`} aria-labelledby="kd-session">
      <header className={s.panelHead}>
        <h3 id="kd-session" className={s.panelTitle}>{session ? 'Active Session' : 'Session'}</h3>
        <span className={s.panelMeta}>{session ? 'useClientSession()' : 'Not connected'}</span>
      </header>
      {session ? (
        <dl className={s.facts}>
          <div><dt>Party ID</dt><dd className={s.mono}>{String(session.partyId)}</dd></div>
          <div><dt>Wallet</dt><dd>{String(session.walletId)}</dd></div>
          <div><dt>Session ID</dt><dd className={s.mono}>{String(session.sessionId)}</dd></div>
          <div><dt>Network</dt><dd>{session.network || 'devnet'}</dd></div>
        </dl>
      ) : (
        <p className={s.empty}>Connect a wallet to start your session</p>
      )}
    </section>
  );
}

export function SignPanel({ className }: { className?: string }) {
  const { signMessage, isSigning, error } = useSignMessage();
  const [result, setResult] = useState<string | null>(null);
  const sign = async () => {
    setResult(null);
    const r = await signMessage({ message: 'Hello Canton from PartyLayerKit!' });
    if (r) setResult(String(r.signature));
  };
  return (
    <section className={`${s.panel} ${className ?? ''}`} aria-labelledby="kd-sign">
      <header className={s.panelHead}>
        <h3 id="kd-sign" className={s.panelTitle}>Sign Message</h3>
        <span className={s.panelMeta}>useSignMessage()</span>
      </header>
      <p className={s.panelText}>Ask the connected wallet to sign a short message. Nothing reaches the ledger.</p>
      <button type="button" className={s.primary} onClick={sign} disabled={isSigning}>
        {isSigning ? 'Signing…' : 'Sign "Hello Canton"'}
      </button>
      {result && (
        <div className={s.result} data-tone="ok">
          <div className={s.resultLabel}>Signature</div>
          <div className={s.resultValue}>{result}</div>
        </div>
      )}
      {error && <div className={s.result} data-tone="error" role="alert">{error.message}</div>}
    </section>
  );
}

export function BridgePanel({ className }: { className?: string }) {
  const client = usePartyLayer();
  const [out, setOut] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const query = async () => {
    setLoading(true);
    setOut(null);
    try {
      const provider = (client as unknown as { asProvider: () => { request: (a: { method: string }) => Promise<unknown> } }).asProvider();
      setOut(JSON.stringify(await provider.request({ method: 'status' }), null, 2));
    } catch (err) {
      setOut(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };
  return (
    <section className={`${s.panel} ${className ?? ''}`} aria-labelledby="kd-bridge">
      <header className={s.panelHead}>
        <h3 id="kd-bridge" className={s.panelTitle}>CIP-0103 Bridge</h3>
        <span className={s.panelMeta}>client.asProvider()</span>
      </header>
      <p className={s.panelText}>Call the CIP-0103 provider interface the kit exposes for the session.</p>
      <button type="button" className={s.secondary} onClick={query} disabled={loading}>
        {loading ? 'Querying…' : 'Query provider.request("status")'}
      </button>
      {out && (
        <div className={s.result}>
          <div className={s.resultLabel}>Response</div>
          <pre className={s.resultPre}>{out}</pre>
        </div>
      )}
    </section>
  );
}

/** Sign and bridge appear once a session exists. */
export function ConnectedTools({ className }: { className?: string }) {
  const session = useClientSession();
  if (!session) return null;
  return (
    <div className={className}>
      <SignPanel />
      <BridgePanel />
    </div>
  );
}

/**
 * The real transfer test for the selected network. A full page load, not
 * client-side navigation: some wallet SDKs (Loop) bind to one Canton network
 * per page.
 */
export function TransferTest({ control, className }: { control: DemoNetworkControl; className?: string }) {
  const { network, networkLabel } = control;
  return (
    <section aria-label="Transfer test" className={`${s.transfer} ${className ?? ''}`}>
      <div className={s.transferText}>
        <span className={s.transferTitle}>Transfer test</span>
        <span className={s.transferBody}>
          Send up to 1 CC from your own {networkLabel} wallet, approve it in the wallet, and verify the result on the ledger.
          {network === 'mainnet' ? ' Mainnet transfers move real Canton Coin.' : ''}
        </span>
      </div>
      <a className={s.transferLink} href={`/kit-demo/transfer/${network}`}>
        Open {networkLabel} transfer test
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 8h8M8.5 4.5L12 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </a>
    </section>
  );
}

// ─── Wallet catalog ─────────────────────────────────────────────────────────

export function useWalletGroups() {
  const { wallets, isLoading } = useWallets();
  // Same predicate as the picker's "CIP-0103 Native" section.
  const native = sortByCanonicalOrder(wallets.filter((w) => isCip0103Native(w)), (w) => w.walletId);
  const registry = sortByCanonicalOrder(wallets.filter((w) => !isCip0103Native(w)), (w) => w.walletId);
  return { wallets, isLoading, native, registry };
}

export function WalletStats({ className }: { className?: string }) {
  const { wallets, isLoading, native, registry } = useWalletGroups();
  const v = (n: number) => (isLoading ? '–' : String(n));
  return (
    <dl className={`${s.stats} ${className ?? ''}`}>
      <div><dt>Total wallets</dt><dd>{v(wallets.length)}</dd></div>
      <div><dt>CIP-0103 Native</dt><dd>{v(native.length)}</dd></div>
      <div><dt>Registry</dt><dd>{v(registry.length)}</dd></div>
    </dl>
  );
}

export function WalletCatalog({ className, headingLevel = 2 }: { className?: string; headingLevel?: 2 | 3 }) {
  const { wallets, isLoading, native, registry } = useWalletGroups();
  const H = headingLevel === 2 ? 'h3' : 'h4';
  return (
    <div className={`${s.catalog} ${className ?? ''}`} aria-busy={isLoading}>
      {isLoading ? (
        <div className={s.catalogGrid}>
          {Array.from({ length: 6 }, (_, i) => <div key={i} className={s.skel} />)}
        </div>
      ) : wallets.length === 0 ? (
        <p className={s.empty}>No wallets discovered. Install a CIP-0103 compatible wallet.</p>
      ) : (
        <>
          {native.length > 0 && (
            <div className={s.catalogGroup}>
              <H className={s.groupTitle}>CIP-0103 Native <span>{native.length}</span></H>
              <ul className={s.catalogGrid}>
                {native.map((w) => <WalletCard key={w.walletId} name={w.name} beta={w.metadata?.beta === 'true'} capabilities={w.capabilities} iconUrl={w.icons?.sm} isNative />)}
              </ul>
            </div>
          )}
          {registry.length > 0 && (
            <div className={s.catalogGroup}>
              <H className={s.groupTitle}>Registry <span>{registry.length}</span></H>
              <ul className={s.catalogGrid}>
                {registry.map((w) => <WalletCard key={w.walletId} name={w.name} beta={w.metadata?.beta === 'true'} capabilities={w.capabilities} iconUrl={w.icons?.sm} website={w.website} />)}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function WalletCard({ name, capabilities, isNative, website, iconUrl, beta }: {
  beta?: boolean; name: string; capabilities: string[]; isNative?: boolean; website?: string; iconUrl?: string;
}) {
  const logo = iconUrl ? registryIconUrl(iconUrl) : null;
  return (
    <li className={s.wallet}>
      {logo
        ? <img className={s.walletIcon} src={logo} alt={`${name} logo`} width={40} height={40} loading="lazy" />
        : <span className={s.walletIcon} aria-hidden="true">{name.charAt(0).toUpperCase()}</span>}
      <div className={s.walletBody}>
        <div className={s.walletHead}>
          <span className={s.walletName}>{name}</span>
          {/* Catalog inclusion is not a claim of live transaction certification. */}
          <span className={s.badge} data-tone={beta ? 'beta' : 'catalog'}
            title="Catalog integration status; not a certification of live send or swap tests.">
            {beta ? 'Beta' : 'Catalog'}
          </span>
          {isNative && <span className={s.badge} data-tone="cip">CIP-0103</span>}
        </div>
        <div className={s.caps}>
          {capabilities.slice(0, 4).map((c) => <span key={c}>{c}</span>)}
          {capabilities.length > 4 && <span data-more>+{capabilities.length - 4}</span>}
        </div>
        {website && (
          <a className={s.walletLink} href={website} target="_blank" rel="noopener noreferrer">
            {website.replace(/^https?:\/\//, '')}
          </a>
        )}
      </div>
    </li>
  );
}

export { s as playgroundStyles };
