'use client';

/**
 * /ui-states: every state of the connect UI side by side, for review.
 *
 * Button states render inline. Menu and modal states render in iframes (one
 * window per state) so each modal's fixed overlay, the sheet breakpoint and the
 * menu's focus handling behave exactly as in an app. A scripted mock client
 * drives everything: no wallet is needed. The live section at the top is fully
 * interactive.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ConnectButton,
  PartyLayerAuthenticationProvider,
  accentPresets,
  themes,
  type PartyLayerAuthenticationAdapter,
} from '@partylayer/react';
import { MENU_STATES, MODAL_STATES, LIVE_STATE, LIVE_GUIDE } from './states';
import { DEFAULT_LOOK, MockEnv, layoutProp, lookToQuery, pageColors, useMounted, type Accent, type Direction, type Family, type Look } from './env';
import { PARTY, MANY, type Scenario } from './mock-client';
import { FORCE_CSS } from './shared';

type ModeChoice = 'light' | 'dark' | 'both';
type ViewportChoice = 'desktop' | 'mobile' | 'both';

const DESKTOP = { w: 1280, h: 800, scale: 0.6 };
const MOBILE = { w: 390, h: 844, scale: 0.6 };
// Wider than the 560px sheet breakpoint, so these show the desktop popover.
const MENU = { w: 760, h: 720, scale: 0.55 };

function Frame({ id, look, size, label }: { id: string; look: Look; size: { w: number; h: number; scale: number }; label: string }) {
  const query = lookToQuery(look);
  // Remounting the iframe replays the state from its first frame.
  const [run, setRun] = useState(0);
  const src = `/ui-states/frame?s=${id}${query ? `&${query}` : ''}`;
  return (
    <figure style={{ margin: 0 }}>
      <div style={{ width: size.w * size.scale, height: size.h * size.scale, overflow: 'hidden', borderRadius: 10,
        border: '1px solid rgba(127,127,127,0.25)', background: look.mode === 'dark' ? '#07090E' : '#F4F5F7' }}>
        <iframe
          key={run}
          title={`${label} (${look.mode}${look.rtl ? ', RTL' : ''})`}
          src={src}
          width={size.w}
          height={size.h}
          loading="lazy"
          allow="clipboard-write"
          style={{ border: 0, transform: `scale(${size.scale})`, transformOrigin: '0 0', display: 'block' }}
        />
      </div>
      <figcaption style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 12, color: '#64748B' }}>
        <span>{label}</span>
        <button type="button" onClick={() => setRun((n) => n + 1)}
          style={{ marginInlineStart: 'auto', padding: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}>
          replay
        </button>
        <a href={src} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>open ↗</a>
      </figcaption>
    </figure>
  );
}

const signInAdapter: PartyLayerAuthenticationAdapter = {
  getSession: async () => null,
  // A well-formed challenge for this origin, so the button shows its ready "Sign in" state.
  getChallenge: async (identity) => {
    const now = Date.now() - 1000;
    return { ...identity, version: 1, origin: window.location.origin, domain: window.location.host,
      nonce: 'demoNonceForTheUiStatesPage_0123456789', issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString() };
  },
  verify: async () => null,
  signOut: async () => {},
};

interface ButtonTile {
  id: string;
  title: string;
  phase: 'P0' | 'P1';
  scenario: Scenario;
  props?: React.ComponentProps<typeof ConnectButton>;
  force?: 'hover' | 'focus' | 'press';
  journal?: Array<'confirmed' | 'failed' | 'unknown' | 'submitted' | 'awaitingApproval'>;
  auth?: boolean;
}

const session = (network: 'devnet' | 'testnet' | 'mainnet', extra: Record<string, unknown> = {}): Scenario => ({
  wallets: MANY, network, session: { walletId: 'lumen', partyId: PARTY, network, ...extra } as Scenario['session'],
});

const BUTTON_TILES: ButtonTile[] = [
  { id: 'b1', title: 'B1 Idle', phase: 'P0', scenario: { wallets: MANY } },
  { id: 'b2', title: 'B2 Hover (forced)', phase: 'P0', scenario: { wallets: MANY }, force: 'hover' },
  { id: 'b3', title: 'B3 Pressed (forced)', phase: 'P0', scenario: { wallets: MANY }, force: 'press' },
  { id: 'b4', title: 'B4 Focus-visible (forced)', phase: 'P0', scenario: { wallets: MANY }, force: 'focus' },
  { id: 'b6', title: 'B6 Restoring session', phase: 'P0', scenario: { wallets: MANY, restoring: true } },
  { id: 'b7m', title: 'B7 Connected, Mainnet (no chip)', phase: 'P0', scenario: session('mainnet') },
  { id: 'b7t', title: 'B7 Connected, Testnet chip', phase: 'P0', scenario: session('testnet') },
  { id: 'b7d', title: 'B7 Connected, Devnet chip', phase: 'P0', scenario: session('devnet') },
  { id: 'b7a', title: 'B7 showNetwork="always" (Mainnet)', phase: 'P0', scenario: session('mainnet'), props: { showNetwork: 'always' } },
  { id: 'b7h', title: 'B7 Hover on account (forced)', phase: 'P0', scenario: session('devnet'), force: 'hover' },
  { id: 'b10', title: 'B10 Avatar only', phase: 'P0', scenario: session('devnet'), props: { accountStatus: 'avatar' } },
  { id: 'b7w', title: 'connectedLabel="wallet"', phase: 'P0', scenario: session('mainnet'), props: { connectedLabel: 'wallet' } },
  { id: 'b7addr', title: 'accountStatus="address"', phase: 'P0', scenario: session('mainnet'), props: { accountStatus: 'address' } },
  { id: 'b9', title: 'B9 Wrong network', phase: 'P0', scenario: session('mainnet', { networkMismatch: { expected: 'canton:da-devnet', actual: 'canton:da-mainnet' } }) },
  { id: 'b11', title: 'B11 With Sign in', phase: 'P0', scenario: session('mainnet'), auth: true },
  { id: 'b8p', title: 'B8 Pending transaction', phase: 'P1', scenario: session('mainnet'), journal: ['submitted'] },
  { id: 'b8u', title: 'B8 Unknown outcome', phase: 'P1', scenario: session('mainnet'), journal: ['unknown'] },
  { id: 'b12', title: 'B12 With balance slot', phase: 'P1', scenario: session('testnet'), props: { balance: '1,250.50 CC' } },
];

function ButtonCell({ tile, look }: { tile: ButtonTile; look: Look }) {
  const c = pageColors(look);
  const button = <ConnectButton layout={layoutProp(look.layout)} {...tile.props} />;
  return (
    <div dir={look.rtl ? 'rtl' : 'ltr'} style={{ background: c.bg, border: `1px solid ${c.line}`, borderRadius: 12, padding: '22px 18px',
      minHeight: 92, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      className={tile.force ? `ui-force-${tile.force}` : undefined}>
      <MockEnv look={look} scenario={tile.scenario} journal={tile.journal}>
        {tile.auth ? <PartyLayerAuthenticationProvider adapter={signInAdapter}>{button}</PartyLayerAuthenticationProvider> : button}
      </MockEnv>
    </div>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
      <span style={{ color: '#64748B' }}>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}
        style={{ font: 'inherit', padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(127,127,127,0.35)', background: 'transparent', color: 'inherit' }}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

const DIRECTIONS: Array<[Direction, string, string]> = [
  ['wide', 'A  Wide', 'Two panes on desktop: grouped list beside a contextual pane'],
  ['compact', 'B  Compact', 'One premium column with wallet cards (the default)'],
  ['previous', 'Previous', 'The look before this round, for comparison'],
];

function DirectionSwitch({ value, onChange, dark }: { value: Direction; onChange: (d: Direction) => void; dark: boolean }) {
  return (
    <div role="radiogroup" aria-label="Direction" style={{ display: 'inline-flex', padding: 3, gap: 2, borderRadius: 12,
      background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)' }}>
      {DIRECTIONS.map(([id, text, hint]) => {
        const on = id === value;
        return (
          <button key={id} type="button" role="radio" aria-checked={on} title={hint} onClick={() => onChange(id)}
            style={{ font: '600 13px/18px inherit', fontFamily: 'inherit', padding: '7px 14px', border: 0, borderRadius: 9, cursor: 'pointer', whiteSpace: 'pre',
              background: on ? (dark ? '#E5E7EB' : '#0F172A') : 'transparent', color: on ? (dark ? '#0F172A' : '#FFFFFF') : 'inherit' }}>
            {text}
          </button>
        );
      })}
    </div>
  );
}

function Section({ id, title, children, note }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section id={id} style={{ marginTop: 40 }}>
      <h2 style={{ fontSize: 20, margin: '0 0 4px' }}>{title}</h2>
      {note && <p style={{ margin: '0 0 16px', color: '#64748B', fontSize: 13 }}>{note}</p>}
      {children}
    </section>
  );
}

export default function UiStatesPage() {
  const mounted = useMounted();
  const [family, setFamily] = useState<Family>('default');
  const [accent, setAccent] = useState<Accent>('');
  const [mode, setMode] = useState<ModeChoice>('light');
  const [rtl, setRtl] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [radius, setRadius] = useState<Look['radius']>('');
  const [viewport, setViewport] = useState<ViewportChoice>('both');
  const [liveKey, setLiveKey] = useState(0);
  const [replay, setReplay] = useState(0);
  const [direction, setDirection] = useState<Direction>(() => {
    if (typeof window === 'undefined') return 'compact';
    const saved = new URLSearchParams(window.location.search).get('dir');
    return saved === 'wide' || saved === 'previous' ? saved : 'compact';
  });
  const chooseDirection = (d: Direction) => {
    setDirection(d);
    const url = new URL(window.location.href);
    url.searchParams.set('dir', d);
    window.history.replaceState(null, '', url);
  };

  const looks = useMemo(() => {
    const base = { ...DEFAULT_LOOK, family, accent, rtl, reduced, radius, layout: direction };
    return (mode === 'both' ? ['light', 'dark'] as const : [mode]).map((m) => ({ ...base, mode: m }));
  }, [family, accent, mode, rtl, reduced, radius, direction]);
  const primary = looks[0];
  const c = pageColors(primary);

  // Remount the live demo when the look changes, so it starts disconnected.
  useEffect(() => { setLiveKey((k) => k + 1); }, [family, accent, mode, rtl, reduced, radius, direction, replay]);

  if (!mounted) return null;

  const families = Object.keys(themes).map((f) => [f, f[0].toUpperCase() + f.slice(1)] as [Family, string]);
  const accents: Array<[Accent, string]> = [['', 'Theme accent'], ...Object.keys(accentPresets).map((a) => [a, a] as [Accent, string])];
  const viewports: Array<[ViewportChoice, string]> = [['both', 'Desktop + mobile'], ['desktop', 'Desktop 1280×800'], ['mobile', 'Mobile 390×844']];

  return (
    <div style={{ minHeight: '100vh', background: c.bg, color: c.text, fontFamily: 'ui-sans-serif, system-ui, sans-serif' }}>
      <style>{FORCE_CSS}</style>
      <div style={{ position: 'sticky', top: 0, zIndex: 50, background: c.card, borderBottom: `1px solid ${c.line}`,
        padding: '12px 24px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
        <strong style={{ fontSize: 15, marginInlineEnd: 4 }}>Connect UI states</strong>
        <DirectionSwitch value={direction} onChange={chooseDirection} dark={primary.mode === 'dark'} />
        <Select label="Theme" value={family} options={families} onChange={setFamily} />
        <Select label="Accent" value={accent} options={accents} onChange={setAccent} />
        <Select label="Mode" value={mode} options={[['light', 'Light'], ['dark', 'Dark'], ['both', 'Light + dark']]} onChange={setMode} />
        <Select label="Radius" value={radius} options={[['', 'Default'], ['none', 'None'], ['small', 'Small'], ['large', 'Large']]} onChange={setRadius} />
        <Select label="Viewport" value={viewport} options={viewports} onChange={setViewport} />
        <label style={{ fontSize: 13, display: 'inline-flex', gap: 6 }}>
          <input type="checkbox" checked={rtl} onChange={(e) => setRtl(e.target.checked)} /> RTL (Arabic)
        </label>
        <label style={{ fontSize: 13, display: 'inline-flex', gap: 6 }}>
          <input type="checkbox" checked={reduced} onChange={(e) => setReduced(e.target.checked)} /> Reduced motion
        </label>
        <button type="button" onClick={() => setReplay((n) => n + 1)}
          style={{ font: '600 13px/18px inherit', fontFamily: 'inherit', padding: '6px 12px', borderRadius: 9, cursor: 'pointer',
            border: '1px solid rgba(127,127,127,0.35)', background: 'transparent', color: 'inherit' }}>
          Replay animations
        </button>
        <nav style={{ display: 'flex', gap: 12, fontSize: 13, marginInlineStart: 'auto' }}>
          {[['live', 'Live'], ['buttons', 'Button'], ['menu', 'Menu'], ['modal', 'Modal']].map(([href, text]) => (
            <a key={href} href={`#${href}`} style={{ color: c.muted }}>{text}</a>
          ))}
        </nav>
      </div>

      <main key={replay} style={{ padding: '8px 24px 80px', maxWidth: 1680, margin: '0 auto' }}>
        <Section id="live" title={`Live: ${DIRECTIONS.find(([id]) => id === direction)?.[1].replace(/\s+/g, ' ')}`} note="Click Connect Wallet and try each fictional wallet: every one takes a different path. Change the direction or any control above to start again.">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 32, alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 520px', minWidth: 320 }}>
              <div dir={rtl ? 'rtl' : 'ltr'} style={{ background: c.card, border: `1px solid ${c.line}`, borderRadius: 18, overflow: 'hidden',
                boxShadow: primary.mode === 'dark' ? '0 20px 60px -30px rgba(0,0,0,0.8)' : '0 20px 60px -30px rgba(15,23,42,0.35)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '16px 20px', borderBottom: `1px solid ${c.line}` }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 700 }}>
                    <span style={{ width: 24, height: 24, borderRadius: 7, background: 'linear-gradient(135deg,#0EA5E9,#6366F1)' }} />Example App
                  </span>
                  <MockEnv key={liveKey} look={primary} scenario={LIVE_STATE.scenario}>
                    <ConnectButton layout={layoutProp(direction)} explorerUrl={(party) => `https://explorer.example/party/${encodeURIComponent(party)}`} />
                  </MockEnv>
                </div>
                <div style={{ height: 180, display: 'grid', placeItems: 'center', color: c.muted, fontSize: 13 }}>Your app</div>
              </div>
              <ul style={{ margin: '16px 0 0', paddingInlineStart: 18, fontSize: 13, lineHeight: '22px', color: c.muted }}>
                {LIVE_GUIDE.map(([name, what]) => <li key={name}><strong style={{ color: c.text }}>{name}</strong>: {what}</li>)}
              </ul>
            </div>
            <Frame key={`live-${liveKey}`} id="live" look={primary} size={{ ...MOBILE, scale: 0.8 }} label="Live, mobile (sheet)" />
          </div>
        </Section>

        <Section id="buttons" title="ConnectButton" note="Every state is 40px tall with a 148px minimum width. Hover, press and focus are forced with a demo-only class.">
          {looks.map((look) => (
            <div key={look.mode} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 14, marginBottom: 16 }}>
              {BUTTON_TILES.map((tile) => (
                <div key={tile.id}>
                  <div style={{ fontSize: 12, color: c.muted, marginBottom: 6 }}>{tile.title} <span style={{ opacity: 0.6 }}>· {tile.phase} · {look.mode}</span></div>
                  <ButtonCell tile={tile} look={look} />
                </div>
              ))}
            </div>
          ))}
        </Section>

        <Section id="menu" title="Account menu" note="Desktop popover; the last tile is the same menu as a bottom sheet at phone width.">
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${MENU.w * MENU.scale}px, 1fr))`, gap: 18 }}>
            {MENU_STATES.flatMap((state) => looks.map((look) => (
              <Frame key={`${state.id}-${look.mode}`} id={state.id} look={look} size={MENU} label={`${state.title} · ${state.phase}${state.note ? ` · ${state.note}` : ''}`} />
            )))}
            {looks.map((look) => (
              <Frame key={`sheet-${look.mode}`} id="m-recent" look={look} size={{ ...MOBILE, scale: 0.55 }} label="Menu as a sheet (mobile) · P1" />
            ))}
          </div>
        </Section>

        <Section id="modal" title="Wallet modal" note="Desktop panel at 1280×800 and bottom sheet at 390×844, both at 60%. Tiles with a timer note need a few seconds after loading. A frame opens without any pointer input, so the element that receives initial focus shows the keyboard focus ring: that is the keyboard look.">
          <div style={{ display: 'grid', gap: 26 }}>
            {MODAL_STATES.map((state) => (
              <div key={state.id}>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>
                  {state.title} <span style={{ fontWeight: 400, color: c.muted }}>· {state.phase}{state.note ? ` · ${state.note}` : ''}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
                  {looks.flatMap((look) => [
                    viewport !== 'mobile' && <Frame key={`d-${look.mode}`} id={state.id} look={look} size={DESKTOP} label={`Desktop · ${look.mode}`} />,
                    viewport !== 'desktop' && <Frame key={`m-${look.mode}`} id={state.id} look={look} size={MOBILE} label={`Mobile · ${look.mode}`} />,
                  ])}
                </div>
              </div>
            ))}
          </div>
        </Section>
      </main>
    </div>
  );
}
