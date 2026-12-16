/**
 * The playground's configuration model, without React: every option the kit
 * accepts that the playground edits, its defaults, the URL form a configuration
 * is shared in, the theme JSON it imports and exports, and the code it
 * generates. Only real kit props and theme tokens appear here.
 */
import { accentPresets, themes, type ConnectLayout, type PartyLayerLocale, type ThemeOverrides } from '@partylayer/react';

export type Mode = 'light' | 'dark' | 'auto';
export type Family = keyof typeof themes;
export type AccentPreset = keyof typeof accentPresets;
export type Accent = 'default' | AccentPreset | 'custom';
export type Blur = 'default' | 'none' | 'small' | 'large';
export type Font = 'system' | 'rounded';
export type Motion = 'full' | 'reduced' | 'none';
export type AccountStatus = 'full' | 'avatar' | 'address';
export type ConnectedLabel = 'address' | 'wallet';
export type ColorKey = 'background' | 'surface' | 'text' | 'border';
export type Colors = Partial<Record<ColorKey, string>>;

export interface Config {
  mode: Mode;
  family: Family;
  accent: Accent;
  accentHex: string;
  /** Corner radius in px; 10 is the kit's default. */
  radius: number;
  blur: Blur;
  font: Font;
  motion: Motion;
  colorsLight: Colors;
  colorsDark: Colors;
  layout: ConnectLayout;
  appName: string;
  /** An uploaded app icon (data URL). Kept out of the shared URL. */
  appIcon: string;
  showAttribution: boolean;
  disclaimer: string;
  walletOrder: string[];
  rememberLastWallet: boolean;
  accountStatus: AccountStatus;
  connectedLabel: ConnectedLabel;
  showDisconnect: boolean;
  label: string;
  locale: PartyLayerLocale;
  direction: 'ltr' | 'rtl' | undefined;
}

export const DEFAULT_RADIUS = 10;

export const DEFAULTS: Config = {
  mode: 'light',
  family: 'default',
  accent: 'default',
  accentHex: '#7b3fe4',
  radius: DEFAULT_RADIUS,
  blur: 'default',
  font: 'system',
  motion: 'full',
  colorsLight: {},
  colorsDark: {},
  layout: 'compact',
  appName: 'My dApp',
  appIcon: '',
  showAttribution: true,
  disclaimer: '',
  walletOrder: [],
  rememberLastWallet: true,
  accountStatus: 'full',
  connectedLabel: 'address',
  showDisconnect: true,
  label: '',
  locale: 'en',
  direction: undefined,
};

/** The options each inspector section owns, for "Reset section". */
export const SECTIONS = {
  theme: ['family', 'accent', 'accentHex', 'radius', 'blur', 'font', 'colorsLight', 'colorsDark'],
  picker: ['layout', 'appName', 'appIcon', 'showAttribution', 'disclaimer'],
  wallets: ['walletOrder'],
  account: ['accountStatus', 'label'],
  behaviour: ['rememberLastWallet', 'motion', 'showDisconnect', 'connectedLabel'],
  language: ['locale', 'direction'],
} as const satisfies Record<string, ReadonlyArray<keyof Config>>;

export type SectionId = keyof typeof SECTIONS;

export function sectionChanged(config: Config, section: SectionId): number {
  return SECTIONS[section].filter((k) => !same(config[k], DEFAULTS[k])).length;
}

export function changedCount(config: Config): number {
  return (Object.keys(DEFAULTS) as (keyof Config)[]).filter((k) => !same(config[k], DEFAULTS[k])).length;
}

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ─── Lists the controls offer ───────────────────────────────────────────────

export const FAMILIES: ReadonlyArray<{ key: Family; label: string; descriptor: string }> = [
  { key: 'default', label: 'Default', descriptor: 'brand' },
  { key: 'midnight', label: 'Midnight', descriptor: 'navy' },
  { key: 'slate', label: 'Slate', descriptor: 'neutral' },
  { key: 'teal', label: 'Teal', descriptor: 'trading' },
  { key: 'gold', label: 'Gold', descriptor: 'premium' },
  { key: 'warm', label: 'Warm', descriptor: 'rose' },
];

export const ACCENT_PRESETS: ReadonlyArray<{ key: AccentPreset; label: string }> = [
  { key: 'partyYellow', label: 'Party yellow' },
  { key: 'blue', label: 'Blue' },
  { key: 'green', label: 'Green' },
  { key: 'purple', label: 'Purple' },
  { key: 'orange', label: 'Orange' },
  { key: 'pink', label: 'Pink' },
  { key: 'red', label: 'Red' },
];

export const RADIUS_KEYWORDS: Record<number, string> = { 0: 'none', 8: 'small', 12: 'medium', 16: 'large' };
export const BLURS: readonly Blur[] = ['none', 'small', 'default', 'large'];
export const MOTIONS: readonly Motion[] = ['full', 'reduced', 'none'];
export const ACCOUNT_STATUSES: readonly AccountStatus[] = ['full', 'avatar', 'address'];
export const COLOR_KEYS: ReadonlyArray<{ key: ColorKey; label: string }> = [
  { key: 'background', label: 'Background' },
  { key: 'surface', label: 'Surface' },
  { key: 'text', label: 'Text' },
  { key: 'border', label: 'Border' },
];

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

// ─── Theme ──────────────────────────────────────────────────────────────────

/** The overrides the options produce for one mode: only what differs from the family. */
export function themeOverrides(c: Config, mode: 'light' | 'dark'): ThemeOverrides {
  const o: ThemeOverrides = {};
  if (c.accent === 'custom') o.accentColor = c.accentHex;
  else if (c.accent !== 'default') Object.assign(o, accentPresets[c.accent]);
  if (c.radius !== DEFAULT_RADIUS) o.borderRadius = RADIUS_KEYWORDS[c.radius] ?? `${c.radius}px`;
  if (c.blur !== 'default') o.overlayBlur = c.blur;
  if (c.font !== 'system') o.fontStack = c.font;
  if (c.motion !== 'full') o.motion = c.motion;
  const colors = mode === 'light' ? c.colorsLight : c.colorsDark;
  if (Object.keys(colors).length > 0) o.colors = { ...colors };
  return o;
}

export function kitTheme(c: Config, resolved: 'light' | 'dark') {
  const fam = themes[c.family];
  if (c.mode === 'auto') return { lightMode: fam.light(themeOverrides(c, 'light')), darkMode: fam.dark(themeOverrides(c, 'dark')) };
  return resolved === 'dark' ? fam.dark(themeOverrides(c, 'dark')) : fam.light(themeOverrides(c, 'light'));
}

/** A fixed-mode theme, for the compare view's second copy. */
export function modeTheme(c: Config, mode: 'light' | 'dark') {
  return themes[c.family][mode](themeOverrides(c, mode));
}

export interface ThemeJson {
  mode: Mode;
  family: Family;
  light: ThemeOverrides;
  dark: ThemeOverrides;
}

export function exportTheme(c: Config): ThemeJson {
  return { mode: c.mode, family: c.family, light: themeOverrides(c, 'light'), dark: themeOverrides(c, 'dark') };
}

/** Read a theme JSON back into options. Throws with a readable message. */
export function importTheme(text: string, base: Config): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object') throw new Error('Expected an object with "family" and "light" or "dark".');
  const j = raw as Partial<ThemeJson>;
  const next: Config = { ...base };
  if (j.mode && ['light', 'dark', 'auto'].includes(j.mode)) next.mode = j.mode;
  if (j.family) {
    if (!(j.family in themes)) throw new Error(`Unknown family "${String(j.family)}".`);
    next.family = j.family;
  }
  const o: ThemeOverrides = { ...(j.light ?? {}), ...(next.mode === 'dark' ? j.dark ?? {} : {}) };
  const preset = ACCENT_PRESETS.find((p) => accentPresets[p.key].accentColor.toLowerCase() === String(o.accentColor ?? '').toLowerCase());
  if (preset) next.accent = preset.key;
  else if (isHex(o.accentColor)) { next.accent = 'custom'; next.accentHex = o.accentColor.toLowerCase(); }
  else next.accent = 'default';
  const r = typeof o.borderRadius === 'string' ? o.borderRadius : '';
  const kw = Object.entries(RADIUS_KEYWORDS).find(([, v]) => v === r);
  next.radius = kw ? Number(kw[0]) : /^\d+px$/.test(r) ? Math.min(32, parseInt(r, 10)) : DEFAULT_RADIUS;
  next.blur = (['none', 'small', 'large'] as const).find((b) => b === o.overlayBlur) ?? 'default';
  next.font = o.fontStack === 'rounded' ? 'rounded' : 'system';
  next.motion = (['reduced', 'none'] as const).find((m) => m === o.motion) ?? 'full';
  const pick = (cs: unknown): Colors => {
    const out: Colors = {};
    if (cs && typeof cs === 'object') {
      for (const { key } of COLOR_KEYS) {
        const v = (cs as Record<string, unknown>)[key];
        if (isHex(v)) out[key] = v.toLowerCase();
      }
    }
    return out;
  };
  next.colorsLight = pick(j.light?.colors);
  next.colorsDark = pick(j.dark?.colors);
  return next;
}

// ─── URL ────────────────────────────────────────────────────────────────────

/** Short parameter names; a parameter is present only when its option differs from the default. */
const P = {
  mode: 'theme', family: 'family', accent: 'accent', radius: 'radius', blur: 'blur', font: 'font', motion: 'motion',
  layout: 'layout', appName: 'app', showAttribution: 'footer', disclaimer: 'disclaimer', walletOrder: 'order',
  rememberLastWallet: 'remember', accountStatus: 'account', connectedLabel: 'shows', showDisconnect: 'menu',
  label: 'label', locale: 'locale', direction: 'dir',
} as const;
const COLOR_PARAM: Record<ColorKey, string> = { background: 'bg', surface: 'sf', text: 'tx', border: 'bd' };

export function writeConfig(c: Config, url: URL): void {
  const q = url.searchParams;
  const put = (k: string, v: string | null) => (v === null ? q.delete(k) : q.set(k, v));
  put(P.mode, c.mode === DEFAULTS.mode ? null : c.mode);
  put(P.family, c.family === DEFAULTS.family ? null : c.family);
  put(P.accent, c.accent === 'default' ? null : c.accent === 'custom' ? c.accentHex.replace('#', '') : c.accent);
  put(P.radius, c.radius === DEFAULT_RADIUS ? null : String(c.radius));
  put(P.blur, c.blur === 'default' ? null : c.blur);
  put(P.font, c.font === 'system' ? null : c.font);
  put(P.motion, c.motion === 'full' ? null : c.motion);
  put(P.layout, c.layout === 'compact' ? null : c.layout);
  put(P.appName, c.appName === DEFAULTS.appName ? null : c.appName);
  put(P.showAttribution, c.showAttribution ? null : 'off');
  put(P.disclaimer, c.disclaimer ? c.disclaimer : null);
  put(P.walletOrder, c.walletOrder.length ? c.walletOrder.join(',') : null);
  put(P.rememberLastWallet, c.rememberLastWallet ? null : 'off');
  put(P.accountStatus, c.accountStatus === 'full' ? null : c.accountStatus);
  put(P.connectedLabel, c.connectedLabel === 'address' ? null : c.connectedLabel);
  put(P.showDisconnect, c.showDisconnect ? null : 'off');
  put(P.label, c.label ? c.label : null);
  put(P.locale, c.locale === 'en' ? null : c.locale);
  put(P.direction, c.direction ?? null);
  for (const [mode, colors] of [['l', c.colorsLight], ['d', c.colorsDark]] as const) {
    for (const { key } of COLOR_KEYS) put(`${mode}${COLOR_PARAM[key]}`, colors[key] ? colors[key]!.replace('#', '') : null);
  }
}

export function readConfig(q: URLSearchParams, locales: ReadonlySet<string>): Config {
  const c: Config = { ...DEFAULTS, colorsLight: {}, colorsDark: {} };
  const one = <T extends string>(k: string, list: readonly T[]): T | undefined => {
    const v = q.get(k);
    return v !== null && (list as readonly string[]).includes(v) ? (v as T) : undefined;
  };
  c.mode = one(P.mode, ['light', 'dark', 'auto'] as const) ?? c.mode;
  c.family = one(P.family, FAMILIES.map((f) => f.key)) ?? c.family;
  const accent = q.get(P.accent);
  if (accent) {
    if (ACCENT_PRESETS.some((p) => p.key === accent)) c.accent = accent as AccentPreset;
    else if (isHex(`#${accent}`)) { c.accent = 'custom'; c.accentHex = `#${accent.toLowerCase()}`; }
  }
  const radius = Number(q.get(P.radius));
  if (q.has(P.radius) && Number.isInteger(radius) && radius >= 0 && radius <= 32) c.radius = radius;
  c.blur = one(P.blur, BLURS) ?? c.blur;
  c.font = one(P.font, ['system', 'rounded'] as const) ?? c.font;
  c.motion = one(P.motion, MOTIONS) ?? c.motion;
  c.layout = one(P.layout, ['compact', 'wide'] as const) ?? c.layout;
  const app = q.get(P.appName);
  if (app) c.appName = app.slice(0, 40);
  if (q.get(P.showAttribution) === 'off') c.showAttribution = false;
  const disclaimer = q.get(P.disclaimer);
  if (disclaimer) c.disclaimer = disclaimer.slice(0, 160);
  const order = q.get(P.walletOrder);
  if (order) c.walletOrder = order.split(',').map((s) => s.trim()).filter((s) => /^[\w:.-]{1,64}$/.test(s)).slice(0, 40);
  if (q.get(P.rememberLastWallet) === 'off') c.rememberLastWallet = false;
  c.accountStatus = one(P.accountStatus, ACCOUNT_STATUSES) ?? c.accountStatus;
  c.connectedLabel = one(P.connectedLabel, ['address', 'wallet'] as const) ?? c.connectedLabel;
  if (q.get(P.showDisconnect) === 'off') c.showDisconnect = false;
  const label = q.get(P.label);
  if (label) c.label = label.slice(0, 32);
  const locale = q.get(P.locale);
  if (locale && locales.has(locale)) c.locale = locale as PartyLayerLocale;
  c.direction = one(P.direction, ['ltr', 'rtl'] as const) ?? c.direction;
  for (const [mode, target] of [['l', c.colorsLight], ['d', c.colorsDark]] as const) {
    for (const { key } of COLOR_KEYS) {
      const v = q.get(`${mode}${COLOR_PARAM[key]}`);
      if (v && isHex(`#${v}`)) target[key] = `#${v.toLowerCase()}`;
    }
  }
  return c;
}

// ─── Generated code ─────────────────────────────────────────────────────────

export type Kind = 'kw' | 'str' | 'tag' | 'attr' | 'fn' | 'punc' | 'plain' | 'com';
export type Seg = [Kind, string];
export type Line = Seg[];
export type Template = 'react' | 'next';

export const TEMPLATES: ReadonlyArray<{ key: Template; label: string; cli: string; file: string }> = [
  { key: 'react', label: 'React', cli: 'react-vite', file: 'src/App.tsx' },
  { key: 'next', label: 'Next.js', cli: 'next-ssr', file: 'app/providers.tsx' },
];

const q = (s: string) => JSON.stringify(s);

function overridesSource(o: ThemeOverrides, presetKey: AccentPreset | null): string {
  const parts: string[] = [];
  if (presetKey) parts.push(`...accentPresets.${presetKey}`);
  else if (o.accentColor) parts.push(`accentColor: '${o.accentColor}'`);
  if (o.borderRadius) parts.push(`borderRadius: '${o.borderRadius}'`);
  if (o.overlayBlur) parts.push(`overlayBlur: '${o.overlayBlur}'`);
  if (o.fontStack) parts.push(`fontStack: '${o.fontStack}'`);
  if (o.motion) parts.push(`motion: '${o.motion}'`);
  if (o.colors && Object.keys(o.colors).length) {
    parts.push(`colors: { ${Object.entries(o.colors).map(([k, v]) => `${k}: '${v}'`).join(', ')} }`);
  }
  if (parts.length === 0) return '';
  if (parts.length === 1 && presetKey) return `accentPresets.${presetKey}`;
  return `{ ${parts.join(', ')} }`;
}

/** The theme prop's source, and the imports it needs. */
export function themeSource(c: Config): { source: string | null; imports: string[] } {
  const imports: string[] = [];
  const preset = c.accent !== 'default' && c.accent !== 'custom' ? c.accent : null;
  if (preset) imports.push('accentPresets');
  const call = (m: 'light' | 'dark') => {
    const arg = overridesSource(themeOverrides(c, m), preset);
    if (c.family === 'default') {
      if (!imports.includes(`${m}Theme`)) imports.push(`${m}Theme`);
      return `${m}Theme(${arg})`;
    }
    return `themes.${c.family}.${m}(${arg})`;
  };
  const plain = c.family === 'default' && !overridesSource(themeOverrides(c, 'light'), preset) && !overridesSource(themeOverrides(c, 'dark'), preset);
  if (plain) {
    return { source: c.mode === 'light' ? null : `"${c.mode}"`, imports: [] };
  }
  if (c.family !== 'default') imports.push('themes');
  const source = c.mode === 'auto'
    ? `{{ lightMode: ${call('light')}, darkMode: ${call('dark')} }}`
    : `{${call(c.mode)}}`;
  return { source, imports };
}

interface Prop { name: string; value?: string; string?: boolean }

export function kitProps(c: Config, network: string, channel: 'stable' | 'beta'): { props: Prop[]; imports: string[] } {
  const { source, imports } = themeSource(c);
  const props: Prop[] = [{ name: 'network', value: q(network), string: true }];
  if (channel === 'beta') props.push({ name: 'channel', value: '"beta"', string: true });
  props.push({ name: 'appName', value: q(c.appName || 'My dApp'), string: true });
  if (c.appIcon) props.push({ name: 'appIcon', value: '"/app-icon.png"', string: true });
  if (source) props.push({ name: 'theme', value: source, string: source.startsWith('"') });
  if (c.layout !== 'compact') props.push({ name: 'layout', value: q(c.layout), string: true });
  if (c.walletOrder.length) props.push({ name: 'walletOrder', value: `{[${c.walletOrder.map((id) => `'${id}'`).join(', ')}]}` });
  if (c.locale !== 'en') props.push({ name: 'locale', value: q(c.locale), string: true });
  if (c.direction) props.push({ name: 'direction', value: q(c.direction), string: true });
  if (c.showAttribution) props.push({ name: 'showAttribution' });
  if (c.disclaimer) props.push({ name: 'disclaimer', value: q(c.disclaimer), string: true });
  if (!c.rememberLastWallet) props.push({ name: 'rememberLastWallet', value: '{false}' });
  return { props, imports };
}

export function buttonProps(c: Config): Prop[] {
  const props: Prop[] = [];
  if (c.label) props.push({ name: 'label', value: q(c.label), string: true });
  if (c.accountStatus !== 'full') props.push({ name: 'accountStatus', value: q(c.accountStatus), string: true });
  if (c.connectedLabel !== 'address') props.push({ name: 'connectedLabel', value: q(c.connectedLabel), string: true });
  if (!c.showDisconnect) props.push({ name: 'showDisconnect', value: '{false}' });
  props.push({ name: 'showNetwork', value: '"never"', string: true });
  return props;
}

const indent = (n: number): Seg => ['plain', ' '.repeat(n)];
const attrLine = (n: number, p: Prop): Line =>
  p.value === undefined
    ? [indent(n), ['attr', p.name]]
    : [indent(n), ['attr', p.name], ['punc', '='], [p.string ? 'str' : 'plain', p.value]];
const importLine = (names: string[]): Line =>
  [['kw', 'import'], ['punc', ' { '], ['plain', names.join(', ')], ['punc', ' } '], ['kw', 'from'], ['plain', ' '], ['str', "'@partylayer/react'"], ['punc', ';']];

function buttonLine(n: number, props: Prop[]): Line[] {
  const inline = props.map((p) => (p.value === undefined ? p.name : `${p.name}=${p.value}`)).join(' ');
  if (inline.length <= 44) {
    const segs: Seg[] = [indent(n), ['tag', '<ConnectButton']];
    for (const p of props) segs.push(['plain', ' '], ['attr', p.name], ...(p.value === undefined ? [] : [['punc', '='] as Seg, [p.string ? 'str' : 'plain', p.value] as Seg]));
    segs.push(['tag', ' />']);
    return [segs];
  }
  return [[indent(n), ['tag', '<ConnectButton']], ...props.map((p) => attrLine(n + 2, p)), [indent(n), ['tag', '/>']]];
}

export function buildCode(c: Config, network: string, channel: 'stable' | 'beta', template: Template): Line[] {
  const { props, imports } = kitProps(c, network, channel);
  const names = ['PartyLayerKit', ...(template === 'react' ? ['ConnectButton'] : []), ...imports];
  if (template === 'react') {
    return [
      importLine(names),
      [],
      [['kw', 'export default function'], ['plain', ' '], ['fn', 'App'], ['punc', '() {']],
      [indent(2), ['kw', 'return'], ['punc', ' (']],
      [indent(4), ['tag', '<PartyLayerKit']],
      ...props.map((p) => attrLine(6, p)),
      [indent(4), ['tag', '>']],
      ...buttonLine(6, buttonProps(c)),
      [indent(4), ['tag', '</PartyLayerKit>']],
      [indent(2), ['punc', ');']],
      [['punc', '}']],
    ];
  }
  return [
    [['str', "'use client'"], ['punc', ';']],
    [],
    [['kw', 'import'], ['plain', ' '], ['kw', 'type'], ['punc', ' { '], ['plain', 'ReactNode'], ['punc', ' } '], ['kw', 'from'], ['plain', ' '], ['str', "'react'"], ['punc', ';']],
    importLine(names),
    [],
    [['kw', 'export function'], ['plain', ' '], ['fn', 'Providers'], ['punc', '({ children }: { children: ReactNode }) {']],
    [indent(2), ['kw', 'return'], ['punc', ' (']],
    [indent(4), ['tag', '<PartyLayerKit']],
    ...props.map((p) => attrLine(6, p)),
    [indent(4), ['tag', '>']],
    [indent(6), ['punc', '{children}']],
    [indent(4), ['tag', '</PartyLayerKit>']],
    [indent(2), ['punc', ');']],
    [['punc', '}']],
    [],
    [['com', '// In a client component of your header:']],
    ...buttonLine(0, buttonProps(c)).map((l, i) => (i === 0 ? [['com', '// '] as Seg, ...l.slice(1)] : [['com', '// '] as Seg, ...l])),
  ];
}

export function codeText(lines: Line[]): string {
  return lines.map((line) => line.map(([, t]) => t).join('')).join('\n');
}

export function cliCommand(template: Template): string {
  const t = TEMPLATES.find((x) => x.key === template)!;
  return `npm create partylayer-app@latest my-dapp -- --template ${t.cli}`;
}
