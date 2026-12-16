'use client';

/**
 * The playground's controls, code panel and live session tools. Each control
 * previews its own value (swatches, corner glyphs, layout drawings, the font
 * itself) and names the prop it sets, in mono.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ConnectButton,
  LanguageSelector,
  PartyAvatar,
  accentPresets,
  formatPartyId,
  partyLayerLocales,
  themes,
  useClientSession,
  useDisconnect,
  usePartyLayer,
  useSignMessage,
  useWallets,
  type ConnectLayout,
  type WalletInfo,
} from '@partylayer/react';
import { isCip0103Native } from '@partylayer/sdk';
import { sortByCanonicalOrder } from '../../lib/wallet-order';
import { registryIconUrl } from '../../lib/registry-icon';
import type { DemoNetworkControl } from '../components/DemoNetworkSelector';
import {
  ACCENT_PRESETS, ACCOUNT_STATUSES, BLURS, COLOR_KEYS, DEFAULT_RADIUS, FAMILIES, MOTIONS, RADIUS_KEYWORDS,
  TEMPLATES, cliCommand, codeText, exportTheme, importTheme, isHex,
  type Config, type Line, type Template,
} from './config';
import { StagedAccount } from './simulator';
import type { Studio } from './use-studio';
import s from './playground.module.css';

// ─── Small parts ────────────────────────────────────────────────────────────

/** A labelled control group. `api` is the prop the control sets, in mono. */
export function Field({ label, api, children, className, htmlFor }: {
  label: string; api?: string; children: ReactNode; className?: string; htmlFor?: string;
}) {
  return (
    <div className={`${s.field} ${className ?? ''}`} role={htmlFor ? undefined : 'group'} aria-label={htmlFor ? undefined : label}>
      <div className={s.fieldHead}>
        {htmlFor ? <label className={s.fieldLabel} htmlFor={htmlFor}>{label}</label> : <span className={s.fieldLabel}>{label}</span>}
        {api && <code className={s.fieldApi}>{api}</code>}
      </div>
      {children}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, labels, full, small }: {
  options: readonly T[]; value: T; onChange: (v: T) => void; labels?: Partial<Record<T, ReactNode>>; full?: boolean; small?: boolean;
}) {
  return (
    <div className={`${s.seg} ${full ? s.segFull : ''} ${small ? s.segSmall : ''}`}>
      {options.map((o) => (
        <button key={o} type="button" className={s.segBtn} aria-pressed={value === o} onClick={() => onChange(o)}>
          {labels?.[o] ?? o}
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

export function useCopy(): [boolean, (text: string) => Promise<void>] {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return [copied, copy];
}

export function CopyIcon({ done }: { done?: boolean }) {
  return done ? (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="1.4" /><path d="M10.5 3.5V3a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" stroke="currentColor" strokeWidth="1.4" /></svg>
  );
}

// ─── Theme ──────────────────────────────────────────────────────────────────

type SetFn = Studio['set'];

export function FamilyTiles({ config, set }: { config: Config; set: SetFn }) {
  return (
    <div className={s.families}>
      {FAMILIES.map((fc) => {
        const pair = themes[fc.key];
        return (
          <button key={fc.key} type="button" className={s.family} aria-pressed={config.family === fc.key}
            onClick={() => set({ family: fc.key })}>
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

export function AccentControl({ config, set, isDark }: { config: Config; set: SetFn; isDark: boolean }) {
  const familyAccent = themes[config.family][isDark ? 'dark' : 'light'].colors.primary;
  const [draft, setDraft] = useState(config.accentHex);
  useEffect(() => setDraft(config.accentHex), [config.accentHex]);
  return (
    <div className={s.accent}>
      <div className={s.swatches}>
        <button type="button" className={s.swatch} aria-pressed={config.accent === 'default'} aria-label="Family accent"
          title="Family accent" onClick={() => set({ accent: 'default' })} style={{ ['--sw' as string]: familyAccent }}>
          <span className={s.swatchSplit} aria-hidden="true" />
        </button>
        {ACCENT_PRESETS.map((a) => (
          <button key={a.key} type="button" className={s.swatch} aria-pressed={config.accent === a.key} aria-label={a.label}
            title={`accentPresets.${a.key}`} onClick={() => set({ accent: a.key })}
            style={{ ['--sw' as string]: accentPresets[a.key].accentColor }} />
        ))}
      </div>
      <div className={s.hexRow}>
        <span className={s.colorWell} data-active={config.accent === 'custom' || undefined} style={{ ['--sw' as string]: config.accentHex }}>
          <input type="color" value={config.accentHex} aria-label="Custom accent colour"
            onChange={(e) => set({ accent: 'custom', accentHex: e.target.value }, { key: 'accentHex' })} />
        </span>
        <input className={s.text} value={draft} spellCheck={false} aria-label="Custom accent hex" maxLength={7}
          onChange={(e) => {
            setDraft(e.target.value);
            const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
            if (isHex(v)) set({ accent: 'custom', accentHex: v.toLowerCase() }, { key: 'accentHex' });
          }} />
        <code className={s.hint}>accentColor</code>
      </div>
    </div>
  );
}

export function RadiusControl({ config, set }: { config: Config; set: SetFn }) {
  const kw = RADIUS_KEYWORDS[config.radius];
  return (
    <div className={s.slider}>
      <span className={s.radiusPreview} aria-hidden="true" style={{ borderTopLeftRadius: config.radius }} />
      <input type="range" min={0} max={24} step={1} value={config.radius} aria-label="Corner radius in pixels"
        aria-valuetext={`${config.radius}px${kw ? `, ${kw}` : config.radius === DEFAULT_RADIUS ? ', default' : ''}`}
        onChange={(e) => set({ radius: Number(e.target.value) }, { key: 'radius' })} />
      <output className={s.sliderValue}>{kw ? `'${kw}'` : `${config.radius}px`}</output>
    </div>
  );
}

export function FontChips({ config, set }: { config: Config; set: SetFn }) {
  return (
    <div className={`${s.seg} ${s.segFull}`}>
      {(['system', 'rounded'] as const).map((f) => (
        <button key={f} type="button" className={s.segBtn} aria-pressed={config.font === f} onClick={() => set({ font: f })}
          style={{ fontFamily: f === 'rounded' ? 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif' : undefined }}>
          {f === 'system' ? 'System' : 'Rounded'}
        </button>
      ))}
    </div>
  );
}

export function BlurControl({ config, set }: { config: Config; set: SetFn }) {
  return <Segmented options={BLURS} value={config.blur} onChange={(v) => set({ blur: v })} full small />;
}

export function MotionControl({ config, set }: { config: Config; set: SetFn }) {
  return <Segmented options={MOTIONS} value={config.motion} onChange={(v) => set({ motion: v })} full small />;
}

/** Deep colour overrides for the mode on screen; each can be cleared back to the family's. */
export function ColorsControl({ config, set, isDark }: { config: Config; set: SetFn; isDark: boolean }) {
  const key = isDark ? 'colorsDark' : 'colorsLight';
  const colors = config[key];
  const base = themes[config.family][isDark ? 'dark' : 'light'].colors;
  return (
    <div className={s.colors}>
      {COLOR_KEYS.map(({ key: k, label }) => {
        const value = colors[k] ?? toHex(base[k]);
        return (
          <div key={k} className={s.colorRow}>
            <span className={s.colorWell} style={{ ['--sw' as string]: value }}>
              <input type="color" value={value} aria-label={`${label} colour, ${isDark ? 'dark' : 'light'} mode`}
                onChange={(e) => set({ [key]: { ...colors, [k]: e.target.value } }, { key: `${key}.${k}` })} />
            </span>
            <span className={s.colorName}>{label}</span>
            <code className={s.hint}>{colors[k] ?? 'family'}</code>
            {colors[k] && (
              <button type="button" className={s.linkBtn} aria-label={`Use the family ${label.toLowerCase()} colour`}
                onClick={() => { const next = { ...colors }; delete next[k]; set({ [key]: next }); }}>Clear</button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function toHex(v: string): string {
  if (isHex(v)) return v.toLowerCase();
  const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase() : '#888888';
}

export function ThemeJsonControl({ config, set }: { config: Config; set: SetFn }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [copied, copy] = useCopy();
  const json = JSON.stringify(exportTheme(config), null, 2);
  return (
    <div className={s.jsonTools}>
      <div className={s.row}>
        <button type="button" className={s.reset} onClick={() => copy(json)}>
          <CopyIcon done={copied} /><span>{copied ? 'Copied' : 'Copy theme JSON'}</span>
        </button>
        <button type="button" className={s.reset} aria-expanded={open} onClick={() => { setOpen(!open); setError(''); }}>
          Import JSON
        </button>
        <span className={s.srOnly} role="status">{copied ? 'Theme JSON copied' : ''}</span>
      </div>
      {open && (
        <div className={s.importBox}>
          <label className={s.srOnly} htmlFor="kd-theme-json">Theme JSON to import</label>
          <textarea id="kd-theme-json" className={s.textarea} rows={6} value={text} spellCheck={false}
            placeholder={'{ "family": "midnight", "light": { "borderRadius": "large" } }'}
            onChange={(e) => setText(e.target.value)} />
          <div className={s.row}>
            <button type="button" className={s.primarySmall} onClick={() => {
              try {
                set(importTheme(text, config));
                setOpen(false); setText(''); setError('');
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}>Apply</button>
            {error && <span className={s.errorText} role="alert">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Picker ─────────────────────────────────────────────────────────────────

export function LayoutControl({ config, set }: { config: Config; set: SetFn }) {
  return (
    <div className={s.layouts}>
      {(['compact', 'wide'] as ConnectLayout[]).map((l) => (
        <button key={l} type="button" className={s.layoutBtn} aria-pressed={config.layout === l} onClick={() => set({ layout: l })}>
          <span className={s.layoutGlyph} data-layout={l} aria-hidden="true"><i /><i /></span>
          <span>{l}</span>
        </button>
      ))}
    </div>
  );
}

export function TextInput({ id, value, onChange, placeholder, maxLength, multiline }: {
  id: string; value: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number; multiline?: boolean;
}) {
  return multiline ? (
    <textarea id={id} className={s.textarea} rows={2} value={value} maxLength={maxLength} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)} />
  ) : (
    <input id={id} className={s.text} value={value} maxLength={maxLength} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)} />
  );
}

export function IconUpload({ config, set }: { config: Config; set: SetFn }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  return (
    <div className={s.iconRow}>
      <span className={s.iconPreview} aria-hidden="true">
        {config.appIcon ? <img src={config.appIcon} alt="" width={40} height={40} /> : <span className={s.iconEmpty} />}
      </span>
      <div className={s.row}>
        <button type="button" className={s.reset} onClick={() => input.current?.click()}>
          {config.appIcon ? 'Replace icon' : 'Upload icon'}
        </button>
        {config.appIcon && <button type="button" className={s.linkBtn} onClick={() => set({ appIcon: '' })}>Remove</button>}
      </div>
      <input ref={input} type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" className={s.srOnly}
        tabIndex={-1} aria-label="App icon file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          if (file.size > 256 * 1024) { setError('Choose an image under 256 KB.'); return; }
          setError('');
          const reader = new FileReader();
          reader.onload = () => set({ appIcon: String(reader.result) });
          reader.readAsDataURL(file);
        }} />
      {error && <span className={s.errorText} role="alert">{error}</span>}
    </div>
  );
}

// ─── Wallets ────────────────────────────────────────────────────────────────

/** The live list for this network and channel, in the order the picker shows it. */
export function useOrderedWallets(order: readonly string[]) {
  const { wallets, isLoading } = useWallets();
  return useMemo(() => {
    const rank = (w: WalletInfo) => {
      const i = order.indexOf(String(w.walletId));
      return i === -1 ? order.length : i;
    };
    const sorted = (list: WalletInfo[]) => [...sortByCanonicalOrder(list, (w) => w.walletId)].sort((a, b) => rank(a) - rank(b));
    return {
      isLoading,
      all: sorted([...wallets]),
      native: sorted(wallets.filter((w) => isCip0103Native(w))),
      registry: sorted(wallets.filter((w) => !isCip0103Native(w))),
    };
  }, [wallets, isLoading, order]);
}

export function WalletOrderList({ title, wallets, others, first, set }: {
  title: string; wallets: WalletInfo[]; others: WalletInfo[]; first: boolean; set: SetFn;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const ids = wallets.map((w) => String(w.walletId));
  const commit = (next: string[]) => {
    // The order covers both sections: the kit sorts within each section.
    const rest = others.map((w) => String(w.walletId));
    set({ walletOrder: first ? [...next, ...rest] : [...rest, ...next] });
  };
  const move = (id: string, to: number) => {
    const next = ids.filter((x) => x !== id);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, id);
    commit(next);
  };
  if (wallets.length === 0) return null;
  return (
    <div className={s.orderGroup}>
      <h4 className={s.orderTitle}>{title} <span>{wallets.length}</span></h4>
      <ol className={s.orderList} aria-label={`${title} order`}>
        {wallets.map((w, i) => {
          const id = String(w.walletId);
          const logo = w.icons?.sm ? registryIconUrl(w.icons.sm) : null;
          const beta = w.metadata?.beta === 'true';
          return (
            <li key={id} className={s.orderItem} draggable data-wallet-id={id}
              data-dragging={dragging === id || undefined} data-over={(over === id && dragging !== id) || undefined}
              onDragStart={(e) => { setDragging(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); }}
              onDragEnd={() => { setDragging(null); setOver(null); }}
              onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(id); } }}
              onDrop={(e) => { e.preventDefault(); if (dragging && dragging !== id) move(dragging, ids.indexOf(id)); setDragging(null); setOver(null); }}>
              <span className={s.grip} aria-hidden="true"><i /><i /><i /></span>
              {logo ? <img className={s.orderIcon} src={logo} alt="" width={28} height={28} loading="lazy" />
                : <span className={s.orderIcon} aria-hidden="true">{w.name.charAt(0)}</span>}
              <span className={s.orderName}>
                <span className={s.orderLabel}>{w.name}</span>
                <span className={s.orderMeta}>
                  {/* Catalog inclusion is not a claim of live transaction certification. */}
                  <span className={s.badge} data-tone={beta ? 'beta' : 'catalog'}
                    title="Catalog integration status; not a certification of live send or swap tests.">{beta ? 'Beta' : 'Catalog'}</span>
                  <span className={s.capCount}>{w.capabilities.length} capabilities</span>
                </span>
              </span>
              <span className={s.orderMove}>
                <button type="button" className={s.iconBtn} aria-label={`Move ${w.name} up`} disabled={i === 0} onClick={() => move(id, i - 1)}>
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 7.5L6 4.5l3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                <button type="button" className={s.iconBtn} aria-label={`Move ${w.name} down`} disabled={i === wallets.length - 1} onClick={() => move(id, i + 1)}>
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5L6 7.5l3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ─── Account ────────────────────────────────────────────────────────────────

export function AccountStatusTiles({ config, set }: { config: Config; set: SetFn }) {
  return (
    <div className={s.accountTiles}>
      {ACCOUNT_STATUSES.map((st) => (
        <div key={st} className={s.accountTile} data-active={config.accountStatus === st || undefined}>
          <StagedAccount status={st} connectedLabel={config.connectedLabel} />
          <button type="button" className={s.accountTileBtn} aria-pressed={config.accountStatus === st}
            onClick={() => set({ accountStatus: st })}>
            <code>{st}</code>
          </button>
        </div>
      ))}
    </div>
  );
}

export function SampleAvatars() {
  const parties = ['party-alice::1220ab', 'party-bob::99f7c2', 'party-carol::5e3d10', 'party-dave::77aa01'];
  return (
    <ul className={s.avatars} aria-label="Deterministic avatars for sample party ids">
      {parties.map((id) => (
        <li key={id} title={id}>
          <PartyAvatar id={id} size={28} />
          <span>{id.split('::')[0].replace('party-', '')}</span>
        </li>
      ))}
    </ul>
  );
}

/** Copy the real party id and end the real session, when there is one. */
export function LiveAccountActions() {
  const session = useClientSession();
  const { disconnect, isDisconnecting } = useDisconnect();
  const [copied, copy] = useCopy();
  if (!session) {
    return <p className={s.muted}>Connect with the button in the preview to use these.</p>;
  }
  const id = String(session.partyId);
  const f = formatPartyId(id);
  return (
    <div className={s.liveAccount}>
      <span className={s.liveId} title={id}>{f.short}</span>
      <div className={s.row}>
        <button type="button" className={s.reset} onClick={() => copy(id)}>
          <CopyIcon done={copied} /><span>{copied ? 'Copied' : 'Copy ID'}</span>
        </button>
        <button type="button" className={s.reset} onClick={() => void disconnect()} disabled={isDisconnecting}>End session</button>
        <span className={s.srOnly} role="status">{copied ? 'Party ID copied' : ''}</span>
      </div>
    </div>
  );
}

// ─── Language ───────────────────────────────────────────────────────────────

export function LanguageControl({ config, set }: { config: Config; set: SetFn }) {
  const natural = partyLayerLocales.find((l) => l.locale === config.locale)?.direction ?? 'ltr';
  const rtl = (config.direction ?? natural) === 'rtl';
  return (
    <div className={s.language}>
      <LanguageSelector aria-label="Wallet UI language" value={config.locale}
        onChange={(next) => set({ locale: next, direction: undefined }, { animate: false })} />
      <label className={s.check}>
        <input type="checkbox" checked={rtl} onChange={(e) => set({ direction: e.target.checked ? 'rtl' : 'ltr' }, { animate: false })} />
        <span>RTL</span>
      </label>
    </div>
  );
}

export function LocaleGrid({ config, set }: { config: Config; set: SetFn }) {
  return (
    <div className={s.locales}>
      {partyLayerLocales.map((l) => (
        <button key={l.locale} type="button" className={s.locale} aria-pressed={config.locale === l.locale}
          onClick={() => set({ locale: l.locale, direction: undefined }, { animate: false })}>
          <span className={s.localeNative} lang={l.locale}>{l.nativeName}</span>
          <span className={s.localeMeta}>
            <code>{l.locale}</code>
            {l.direction === 'rtl' && <span className={s.rtlTag}>RTL</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

// ─── Code ───────────────────────────────────────────────────────────────────

/**
 * The generated code, highlighted, with a template switch and a copy button.
 * Not a <pre>: the session tools' response is the page's one preformatted block.
 */
export function CodePanel({ lines, template, onTemplate, className }: {
  lines: Line[]; template: Template; onTemplate: (t: Template) => void; className?: string;
}) {
  const [copied, copy] = useCopy();
  const [cliCopied, copyCli] = useCopy();
  const t = TEMPLATES.find((x) => x.key === template)!;
  const cli = cliCommand(template);
  return (
    <div className={`${s.code} ${className ?? ''}`}>
      <div className={s.codeHead}>
        <div className={s.codeTabs} role="group" aria-label="Code template">
          {TEMPLATES.map((x) => (
            <button key={x.key} type="button" className={s.codeTab} aria-pressed={template === x.key} onClick={() => onTemplate(x.key)}>
              {x.label}
            </button>
          ))}
        </div>
        <span className={s.codeFile}>{t.file}</span>
        <button type="button" className={s.copy} onClick={() => copy(codeText(lines))} aria-label={copied ? 'Code copied' : 'Copy code'}>
          <CopyIcon done={copied} />
          <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
        </button>
        <span className={s.srOnly} role="status">{copied ? 'Code copied to the clipboard' : cliCopied ? 'Command copied' : ''}</span>
      </div>
      <div className={s.cli}>
        <code tabIndex={0} aria-label={`Create command: ${cli}`}>{cli}</code>
        <button type="button" className={s.cliCopy} onClick={() => copyCli(cli)} aria-label="Copy create command">
          <CopyIcon done={cliCopied} />
        </button>
      </div>
      <div className={s.codeBody} tabIndex={0} role="region" aria-label="Generated code">
        <code className={s.codeText}>
          {lines.map((line, i) => (
            <span key={i} className={s.codeLine}>
              <span className={s.lineNo} aria-hidden="true">{i + 1}</span>
              <span>{line.length === 0 ? ' ' : line.map(([kind, text], j) => <span key={j} className={s[`t_${kind}`]}>{text}</span>)}</span>
            </span>
          ))}
        </code>
      </div>
    </div>
  );
}

// ─── The live button and the session tools ──────────────────────────────────

/** The page's one live ConnectButton. The network chip stays off. */
export function LiveConnectButton({ config, network }: { config: Config; network: string }) {
  return (
    <ConnectButton key={network} accountStatus={config.accountStatus} connectedLabel={config.connectedLabel}
      showDisconnect={config.showDisconnect} label={config.label || undefined} showNetwork="never" />
  );
}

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

export { s as playgroundStyles };
