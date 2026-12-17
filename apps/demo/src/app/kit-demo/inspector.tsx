'use client';

/**
 * The inspector: six tabs of options, each named after the props it sets, each
 * with its own reset. Tabs follow the ARIA tabs pattern (arrow keys move
 * between them).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sectionChanged, type SectionId } from './config';
import {
  AccentControl, AccountStatusTiles, BlurControl, ColorsControl, FamilyTiles, Field, FontChips, IconUpload,
  LanguageControl, LayoutControl, LocaleGrid, MotionControl, RadiusControl, SampleAvatars,
  Segmented, Switch, TextInput, ThemeJsonControl, WalletOrderList, useOrderedWallets,
} from './playground';
import { useWallets } from '@partylayer/react';
import { SIM_STATES, simCast, simUnavailable, walletKind } from './simulator';
import type { Studio, Tab } from './use-studio';
import s from './playground.module.css';

export const TAB_META: ReadonlyArray<{ key: Tab; label: string; api: string }> = [
  { key: 'theme', label: 'Theme', api: 'theme' },
  { key: 'picker', label: 'Picker', api: 'WalletModal' },
  { key: 'wallets', label: 'Wallets', api: 'walletOrder' },
  { key: 'account', label: 'Account', api: 'ConnectButton' },
  { key: 'behaviour', label: 'Behaviour', api: 'props' },
  { key: 'language', label: 'Language', api: 'locale' },
];

function TabIcon({ tab }: { tab: Tab }) {
  const common = { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (tab) {
    case 'theme': return <svg {...common}><path d="M10 3a7 7 0 1 0 0 14c1.1 0 1.6-.8 1.3-1.7-.4-1.1.3-2.3 1.5-2.3H15a2 2 0 0 0 2-2A7 7 0 0 0 10 3Z" /><path d="M6.5 9.5h.01M9 6.5h.01M12.5 7h.01" strokeWidth="2.4" /></svg>;
    case 'picker': return <svg {...common}><rect x="4" y="3" width="12" height="14" rx="2.5" /><path d="M7 7.5h6M7 10.5h6M7 13.5h3.5" /></svg>;
    case 'wallets': return <svg {...common}><rect x="3" y="5.5" width="14" height="10" rx="2.5" /><path d="M13 10.5h4M5.5 5.5 13 3l1 2.5" /></svg>;
    case 'account': return <svg {...common}><circle cx="10" cy="7.5" r="3" /><path d="M4.5 16.5c1-2.8 3-4 5.5-4s4.5 1.2 5.5 4" /></svg>;
    case 'behaviour': return <svg {...common}><path d="M4 6h7M15 6h1M4 14h1M9 14h7" /><circle cx="13" cy="6" r="2" /><circle cx="7" cy="14" r="2" /></svg>;
    case 'language': return <svg {...common}><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2 2.2 2.8 4.6 2.8 7s-.8 4.8-2.8 7c-2-2.2-2.8-4.6-2.8-7S8 5.2 10 3Z" /></svg>;
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={s.inspSection} aria-label={title}>
      <h3 className={s.inspSectionTitle}>{title}</h3>
      {children}
    </section>
  );
}

export function Inspector({ studio, channel, onChannel }: {
  studio: Studio; channel: 'stable' | 'beta'; onChannel: (c: 'stable' | 'beta') => void;
}) {
  const { config, set, view, setView, isDark, resetSection } = studio;
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const meta = TAB_META.find((t) => t.key === view.tab)!;
  const changed = sectionChanged(config, view.tab as SectionId);
  // On a phone the inspector is a bottom sheet: the tabs stay, the panel opens on demand.
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <aside className={s.inspector} aria-label="Inspector" data-sheet-open={sheetOpen || undefined}>
      <div className={s.inspTabs} role="tablist" aria-label="Options" aria-orientation="vertical">
        {TAB_META.map((t, i) => {
          const n = sectionChanged(config, t.key as SectionId);
          return (
            <button key={t.key} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`kd-tab-${t.key}`}
              aria-selected={view.tab === t.key} aria-controls="kd-inspector-panel" tabIndex={view.tab === t.key ? 0 : -1}
              className={s.inspTab} onClick={() => { setView({ tab: t.key }); setSheetOpen(true); }}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next = TAB_META[(i + step + TAB_META.length) % TAB_META.length];
                setView({ tab: next.key });
                tabs.current[TAB_META.indexOf(next)]?.focus();
              }}>
              <TabIcon tab={t.key} />
              <span className={s.inspTabLabel}>{t.label}</span>
              {n > 0 && <span className={s.inspTabCount} aria-label={`${n} changed`}>{n}</span>}
            </button>
          );
        })}
      </div>

      <div className={s.inspPanel} role="tabpanel" id="kd-inspector-panel" aria-labelledby={`kd-tab-${view.tab}`}>
        <header className={s.inspHead}>
          <h2 className={s.inspTitle}>{meta.label}</h2>
          <code className={s.fieldApi}>{meta.api}</code>
          <button type="button" className={s.resetSmall} disabled={changed === 0} onClick={() => resetSection(view.tab as SectionId)}>
            Reset{changed > 0 ? ` (${changed})` : ''}<span className={s.srOnly}> {meta.label.toLowerCase()} options</span>
          </button>
          <button type="button" className={s.sheetClose} aria-label="Close options" onClick={() => setSheetOpen(false)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </header>
        <div className={s.inspBody}>
          {view.tab === 'theme' && (
            <>
              <Field label="Family" api="themes"><FamilyTiles config={config} set={set} /></Field>
              <Field label="Accent" api="accentPresets"><AccentControl config={config} set={set} isDark={isDark} /></Field>
              <Field label="Corners" api="borderRadius"><RadiusControl config={config} set={set} /></Field>
              <Field label="Font" api="fontStack"><FontChips config={config} set={set} /></Field>
              <Field label="Backdrop blur" api="overlayBlur"><BlurControl config={config} set={set} /></Field>
              <Section title={`Colours, ${isDark ? 'dark' : 'light'} mode`}>
                <ColorsControl config={config} set={set} isDark={isDark} />
              </Section>
              <Section title="Theme JSON">
                <ThemeJsonControl config={config} set={set} />
              </Section>
            </>
          )}

          {view.tab === 'picker' && (
            <>
              <Field label="State simulator" api="mock client">
                <SimulatorControl studio={studio} />
              </Field>
              <Field label="Layout" api="layout"><LayoutControl config={config} set={set} /></Field>
              <Field label="App name" api="appName" htmlFor="kd-app-name">
                <TextInput id="kd-app-name" value={config.appName} maxLength={40}
                  onChange={(v) => set({ appName: v }, { key: 'appName' })} />
              </Field>
              <Field label="App icon" api="appIcon"><IconUpload config={config} set={set} /></Field>
              <Field label="Footer" api="showAttribution">
                <Switch checked={config.showAttribution} onChange={(v) => set({ showAttribution: v })} label={<code>showAttribution</code>} />
              </Field>
              <Field label="Disclaimer" api="disclaimer" htmlFor="kd-disclaimer">
                <TextInput id="kd-disclaimer" multiline value={config.disclaimer} maxLength={160}
                  placeholder="By connecting you agree to the Terms."
                  onChange={(v) => set({ disclaimer: v }, { key: 'disclaimer' })} />
              </Field>
            </>
          )}

          {view.tab === 'wallets' && <WalletsTab studio={studio} channel={channel} onChannel={onChannel} />}

          {view.tab === 'account' && (
            <>
              <Field label="Connected button" api="accountStatus"><AccountStatusTiles config={config} set={set} /></Field>
              <Field label="Button label" api="label" htmlFor="kd-label">
                <TextInput id="kd-label" value={config.label} maxLength={32} placeholder="Connect Wallet (localized)"
                  onChange={(v) => set({ label: v }, { key: 'label' })} />
              </Field>
              <Field label="Account panel" api="ConnectButton menu">
                <button type="button" className={s.reset} aria-pressed={view.sim === 'account'}
                  onClick={() => setView({ sim: view.sim === 'account' ? 'idle' : 'account' }, true)}>
                  {view.sim === 'account' ? 'Back to the picker' : 'Preview the account panel'}
                </button>
              </Field>
              <Field label="Avatars" api="PartyAvatar"><SampleAvatars /></Field>
              <Section title="Your session">
                <p className={s.muted}>Copy the party ID, sign, read the ledger and end the session in the <a className={s.inlineLink} href="#actions-lab">Actions lab</a> below the studio.</p>
              </Section>
            </>
          )}

          {view.tab === 'behaviour' && (
            <>
              <Field label="Remember last wallet" api="rememberLastWallet">
                <Switch checked={config.rememberLastWallet} onChange={(v) => set({ rememberLastWallet: v })} label={<code>rememberLastWallet</code>} />
              </Field>
              <Field label="Account menu" api="showDisconnect">
                <Switch checked={config.showDisconnect} onChange={(v) => set({ showDisconnect: v })} label={<code>showDisconnect</code>} />
              </Field>
              <Field label="Connected text" api="connectedLabel">
                <Segmented options={['address', 'wallet'] as const} value={config.connectedLabel} full small
                  onChange={(v) => set({ connectedLabel: v })} />
              </Field>
              <Field label="Motion" api="motion"><MotionControl config={config} set={set} /></Field>
              <Field label="Network chip" api="showNetwork">
                <p className={s.muted}><code>showNetwork=&quot;never&quot;</code> is kept on in this playground.</p>
              </Field>
            </>
          )}

          {view.tab === 'language' && (
            <>
              <Field label="Language" api="locale, direction"><LanguageControl config={config} set={set} /></Field>
              <Field label="All languages" api="partyLayerLocales"><LocaleGrid config={config} set={set} /></Field>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function SimulatorControl({ studio }: { studio: Studio }) {
  const { view, setView } = studio;
  const { wallets, isLoading } = useWallets();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const known = mounted && !isLoading;
  const cast = known ? simCast(view.sim, wallets) : null;
  return (
    <div className={s.sims}>
      <div className={s.simGrid}>
        {SIM_STATES.map((st) => {
          const why = known ? simUnavailable(st.key, wallets) : null;
          return (
            <button key={st.key} type="button" className={s.sim} aria-pressed={view.sim === st.key}
              title={why ?? st.hint} disabled={!!why} onClick={() => setView({ sim: st.key }, true)}>
              {st.label}
            </button>
          );
        })}
      </div>
      <p className={s.simNote} role="status">
        <span className={s.simTag}>Simulated</span>
        {view.sim === 'idle' ? (
          <span>Staged on this network’s real wallet list. Pick a state to play it.</span>
        ) : cast ? (
          <span>Played by <strong>{cast.name}</strong>, listed as {walletKindLabel(cast)}. The outcome is staged; the wallet did not do this.</span>
        ) : (
          <span>Staged on this network’s real wallet list.</span>
        )}
      </p>
      <p className={s.muted}>The Live button is never part of a simulation.</p>
    </div>
  );
}

function walletKindLabel(w: Parameters<typeof walletKind>[0]): string {
  const k = walletKind(w);
  return ({
    extension: 'a browser extension', extensionMobile: 'an extension and mobile wallet', mobile: 'a mobile wallet',
    popup: 'a popup wallet', relay: 'a phone pairing wallet', scan: 'a scan wallet', enterprise: 'an enterprise wallet', other: 'a Canton wallet',
  } as const)[k];
}

function WalletsTab({ studio, channel, onChannel }: { studio: Studio; channel: 'stable' | 'beta'; onChannel: (c: 'stable' | 'beta') => void }) {
  const { config, set } = studio;
  const { native, registry, all, isLoading } = useOrderedWallets(config.walletOrder);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <>
      <Field label="Channel" api="channel">
        <Segmented options={['stable', 'beta'] as const} value={channel} onChange={onChannel} full small />
      </Field>
      <dl className={s.miniStats}>
        <div><dt>Listed</dt><dd>{isLoading || !mounted ? '–' : all.length}</dd></div>
        <div><dt>CIP-0103</dt><dd>{isLoading || !mounted ? '–' : native.length}</dd></div>
        <div><dt>Registry</dt><dd>{isLoading || !mounted ? '–' : registry.length}</dd></div>
      </dl>
      <Field label="Order" api="walletOrder">
        <p className={s.muted}>Drag, or use the arrows. The picker sorts within each section.</p>
        <WalletOrderList title="CIP-0103 Native" wallets={native} others={registry} first set={set} />
        <WalletOrderList title="Registry" wallets={registry} others={native} first={false} set={set} />
      </Field>
    </>
  );
}
