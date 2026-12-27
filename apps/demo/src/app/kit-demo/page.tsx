'use client';

/**
 * /kit-demo, the PartyLayerKit playground: a full-screen tool. A toolbar runs
 * across the top; the inspector (six tabs of real kit props) sits on the left;
 * the canvas in the middle shows the kit in device frames, with zoom, pan and a
 * light and dark compare; the dock below holds the generated code and the live
 * session, events and state. On a phone it stacks: preview first, the
 * inspector as a bottom sheet, the code behind a button.
 *
 * No mount gate: PartyLayerKit renders server-side in its disconnected state,
 * so the shell paints from the server at its final size. Staged pictures
 * arrive after hydration into fixed-size slots. Every option is in the URL.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { walletConnect } from '@partylayer/adapter-walletconnect';
import { PartyLayerKit } from '@partylayer/react';
import { createTransactionJournal } from '@partylayer/react/journal';
import { buildDemoAdapters } from '../../lib/canton-demo-adapter';
import { WC_METADATA, wcProjectId } from '../../lib/walletconnect-demo';
import { CANONICAL_WALLET_ORDER } from '../../lib/wallet-order';
import { DEMO_WALLET_ICONS } from '../../lib/demo-registry';
import { DemoNetworkSelector, useDemoNetwork } from '../components/DemoNetworkSelector';
import { buildCode, changedCount } from './config';
import { Canvas, useCanvasZoom, useDesktopShell, type CanvasZoom } from './canvas';
import { Dock } from './dock';
import { Inspector } from './inspector';
import { ActionsLab, AboutPlayground } from './lab';
import { LanguageControl, LiveConnectButton, Segmented, useCopy, playgroundStyles as s } from './playground';
import { DEVICES, useStudio, type Device, type Studio } from './use-studio';
import st from './studio.module.css';

// Devnet showcases opt into beta so newly integrated wallets are usable before
// stable promotion. The shared set supplies their official factories.
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = walletConnect({ projectId: wcProjectId(), metadata: WC_METADATA });

type Channel = 'stable' | 'beta';

/**
 * The registry channel. Like the network, a change loads the page again: the
 * client is built for one channel, and wallet SDKs bind once per page.
 */
function useChannel(): [Channel, (next: Channel) => void] {
  const [channel, setChannel] = useState<Channel>('beta');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('channel') === 'stable') setChannel('stable');
  }, []);
  const change = useCallback((next: Channel) => {
    if (next === channel) return;
    const url = new URL(window.location.href);
    if (next === 'beta') url.searchParams.delete('channel');
    else url.searchParams.set('channel', next);
    window.location.assign(url.toString());
  }, [channel]);
  return [channel, change];
}

/** The app name is part of the client's identity, so the kit gets it once typing pauses. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}

const DEVICE_LABELS: Record<Device, string> = { desktop: 'Desktop', tablet: 'Tablet', phone: 'Phone', all: 'All' };

const SHORTCUTS: ReadonlyArray<[string[], string]> = [
  [['?'], 'Show this list'],
  [['⌘', 'Z'], 'Undo'],
  [['⌘', '⇧', 'Z'], 'Redo'],
  [['1', '2', '3', '4'], 'Desktop, tablet, phone, all devices'],
  [['K'], 'Compare light and dark'],
  [['0'], 'Fit the canvas'],
  [['+', '−'], 'Zoom in and out'],
  [['C'], 'Show or hide the code'],
];

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShareButton() {
  const [copied, copy] = useCopy();
  return (
    <>
      <button type="button" className={st.tool} onClick={() => copy(window.location.href)} title="Copy a link to this setup">
        <Icon d={copied ? 'M3.5 8.5l3 3 6-7' : 'M6.5 9.5l3-3M5 7.5L3.8 8.7a2.5 2.5 0 0 0 3.5 3.5L8.5 11M11 8.5l1.2-1.2a2.5 2.5 0 0 0-3.5-3.5L7.5 5'} />
        <span>{copied ? 'Link copied' : 'Share'}</span>
      </button>
      <span className={s.srOnly} role="status">{copied ? 'Link to this setup copied' : ''}</span>
    </>
  );
}

function Toolbar({ studio, networkControl, onHelp, helpOpen }: {
  studio: Studio; networkControl: ReturnType<typeof useDemoNetwork>; onHelp: () => void; helpOpen: boolean;
}) {
  const { config, set, view, setView, isDark, canUndo, canRedo, undo, redo, resetAll } = studio;
  const changed = changedCount(config);
  return (
    <header className={st.toolbar}>
      <div className={st.title}>
        <a href="/" className={st.brand} aria-label="PartyLayer home">
          <img src={isDark ? '/partylayer-wordmark-dark.svg' : '/partylayer-wordmark.svg'} alt="" width={112} height={23} draggable={false} />
        </a>
        <h1 className={st.h1}>Canton wallet connection playground</h1>
      </div>

      <div className={st.context}>
        <DemoNetworkSelector {...networkControl} dark={isDark} variant="pill" />
        <div className={st.language}><LanguageControl config={config} set={set} /></div>
      </div>

      <div className={st.actions}>
        <div role="group" aria-label="Mode" className={st.mode}>
          <Segmented options={['light', 'dark', 'auto'] as const} value={config.mode} small
            labels={{ light: 'Light', dark: 'Dark', auto: 'Auto' }} onChange={(v) => set({ mode: v })} />
        </div>
        <div role="group" aria-label="History" className={st.history}>
          <button type="button" className={st.iconTool} onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (⌘Z)" aria-keyshortcuts="Control+Z Meta+Z">
            <Icon d="M6 4.5L3 7.5l3 3M3.5 7.5H10a3 3 0 0 1 0 6H8" />
          </button>
          <button type="button" className={st.iconTool} onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (⌘⇧Z)" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y">
            <Icon d="M10 4.5l3 3-3 3M12.5 7.5H6a3 3 0 0 0 0 6h2" />
          </button>
        </div>
        <button type="button" className={st.tool} onClick={resetAll} disabled={changed === 0}>
          <span>Reset all</span>{changed > 0 && <span className={st.count}>{changed}</span>}
        </button>
        <ShareButton />
        <button type="button" className={st.tool} aria-pressed={view.code} aria-controls="kd-dock-code"
          onClick={() => setView({ code: !view.code })} title="Code (C)" aria-keyshortcuts="C" data-desktop="">
          <Icon d="M6 4.5L2.5 8 6 11.5M10 4.5L13.5 8 10 11.5" />
          <span>Code</span>
        </button>
        <button type="button" className={st.iconTool} onClick={onHelp} aria-label="Keyboard shortcuts" aria-haspopup="dialog"
          aria-expanded={helpOpen} title="Keyboard shortcuts (?)" aria-keyshortcuts="?" data-desktop="">
          <span aria-hidden="true" className={st.q}>?</span>
        </button>
        <a href="#actions-lab" className={st.labLink}>Actions lab</a>
        <nav aria-label="Documentation" className={st.docs}>
          <a href="/docs">Docs</a>
          <a href="/docs/quick-start">Quick start</a>
        </nav>
      </div>
    </header>
  );
}

function CanvasBar({ studio, z, network, live }: { studio: Studio; z: CanvasZoom; network: string; live: boolean }) {
  const { view, setView, config } = studio;
  const pct = Math.round(z.scale * 100);
  return (
    <div className={st.canvasBar}>
      <div role="group" aria-label="Device" className={st.devices}>
        <Segmented options={DEVICES} value={view.device} small labels={DEVICE_LABELS}
          onChange={(d) => { setView({ device: d }, true); z.zoomTo('fit'); }} />
      </div>
      <button type="button" className={st.tool} aria-pressed={view.compare} onClick={() => setView({ compare: !view.compare }, true)}
        title="Compare modes (K)" aria-keyshortcuts="K">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 3h3.5A2.5 2.5 0 0 1 14 5.5v5a2.5 2.5 0 0 1-2.5 2.5H8Z" fill="currentColor" /></svg>
        <span>Compare modes</span>
      </button>
      <div className={st.zoom} role="group" aria-label="Zoom">
        <button type="button" className={st.iconTool} aria-label="Zoom out" onClick={() => z.step(-1)} title="Zoom out (−)"><Icon d="M4 8h8" /></button>
        <output className={st.zoomValue}>{z.scale > 0 ? `${pct}%` : 'Fit'}</output>
        <button type="button" className={st.iconTool} aria-label="Zoom in" onClick={() => z.step(1)} title="Zoom in (+)"><Icon d="M4 8h8M8 4v8" /></button>
        <button type="button" className={st.tool} aria-pressed={z.zoom === 'fit'} onClick={() => z.zoomTo('fit')} title="Fit (0)">Fit</button>
        <button type="button" className={st.tool} aria-pressed={z.zoom === 1} onClick={() => z.zoomTo(1)} data-wide="">100%</button>
      </div>
      {/* The real ConnectButton. Its picker opens over the canvas at full size; the frames mirror it. */}
      <div className={`${st.live} ${s.liveSlot}`}>
        <span className={st.liveTag}>Live</span>
        {live && <LiveConnectButton config={config} network={network} />}
      </div>
    </div>
  );
}

function HelpDialog({ dialog, onClose }: { dialog: React.RefObject<HTMLDialogElement | null>; onClose: () => void }) {
  return (
    <dialog ref={dialog} className={st.help} aria-labelledby="kd-help-title" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className={st.helpIn}>
        <header className={st.helpHead}>
          <h2 id="kd-help-title" className={st.helpTitle}>Keyboard shortcuts</h2>
          <button type="button" className={st.iconTool} aria-label="Close" onClick={() => dialog.current?.close()}>
            <Icon d="M4 4l8 8M12 4l-8 8" />
          </button>
        </header>
        <dl className={st.keys}>
          {SHORTCUTS.map(([keys, what]) => (
            <div key={what}>
              <dt>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <p className={st.helpNote}>Choose Devnet, Testnet or Mainnet, style the kit, copy the code. The button marked Live in the canvas is the real ConnectButton; every other picture is staged.</p>
        <p className={st.helpNote}>On Windows and Linux, Ctrl takes the place of ⌘. Drag the canvas to pan; pinch, or hold ⌘ and scroll, to zoom. Shortcuts pause while you type.</p>
        <p className={st.helpNote}>
          New to the kit? Read the <a href="/docs/quick-start">React and Next.js quick start</a> or see <a href="/wallets">wallet networks and capabilities</a>.
        </p>
      </div>
    </dialog>
  );
}

// The dock's height is the reader's own; it is applied before first paint so nothing moves.
const DOCK_KEY = 'partylayer-kit-demo:dock';
const DOCK_MIN = 44;
const DOCK_SCRIPT = `try{var h=parseInt(localStorage.getItem(${JSON.stringify(DOCK_KEY)}),10);if(h>=${DOCK_MIN})document.documentElement.style.setProperty('--kd-dock-h',h+'px')}catch(e){}`;

function dockHeight(): number {
  const dock = document.getElementById('kd-dock');
  return dock ? Math.round(dock.getBoundingClientRect().height) : 0;
}

function dockMax(): number {
  return Math.max(DOCK_MIN, Math.round(window.innerHeight * 0.72));
}

/**
 * A horizontal separator between the canvas and the dock: drag it, use the
 * arrow keys, or press Enter to collapse and restore. The height is kept in
 * localStorage. The canvas refits as it grows.
 */
function DockResizer() {
  const [now, setNow] = useState<number | null>(null);
  const restore = useRef(280);
  const apply = useCallback((h: number, save = true) => {
    const v = Math.max(DOCK_MIN, Math.min(dockMax(), Math.round(h)));
    document.documentElement.style.setProperty('--kd-dock-h', `${v}px`);
    setNow(v);
    if (save) { try { window.localStorage.setItem(DOCK_KEY, String(v)); } catch { /* private mode */ } }
  }, []);
  useEffect(() => { setNow(dockHeight()); }, []);
  const toggle = () => {
    const h = dockHeight();
    if (h > DOCK_MIN + 4) { restore.current = h; apply(DOCK_MIN); } else apply(restore.current > DOCK_MIN + 4 ? restore.current : 280);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = dockHeight();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => apply(startH + (startY - ev.clientY), false);
    const up = (ev: PointerEvent) => {
      apply(startH + (startY - ev.clientY));
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const collapsed = now !== null && now <= DOCK_MIN + 4;
  return (
    <>
      <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: DOCK_SCRIPT }} />
      <div className={st.resizer} role="separator" aria-orientation="horizontal" tabIndex={0}
        aria-label="Dock height" aria-controls="kd-dock" aria-valuemin={DOCK_MIN} aria-valuemax={720}
        aria-valuenow={now ?? undefined} title="Drag to resize; Enter collapses"
        onPointerDown={onPointerDown} onDoubleClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') { e.preventDefault(); apply(dockHeight() + 32); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); apply(dockHeight() - 32); }
          else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
          else if (e.key === 'Home') { e.preventDefault(); apply(DOCK_MIN); }
          else if (e.key === 'End') { e.preventDefault(); apply(dockMax()); }
        }}>
        <span className={st.grip} aria-hidden="true" />
      </div>
      <button type="button" className={st.dockToggle} aria-controls="kd-dock" aria-expanded={!collapsed} onClick={toggle}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" data-collapsed={collapsed || undefined}><path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className={s.srOnly}>{collapsed ? 'Expand the dock' : 'Collapse the dock'}</span>
      </button>
    </>
  );
}

/** Shortcuts never fire while typing or inside a menu, list or dialog. */
function useShortcuts(studio: Studio, z: CanvasZoom, openHelp: () => void) {
  const latest = useRef({ studio, z, openHelp });
  latest.current = { studio, z, openHelp };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"], [role="option"], [role="dialog"]')) return;
      // Only an open dialog keeps its keys: focus can rest on a just-closed one for a moment.
      if ((t?.closest?.('dialog') as HTMLDialogElement | null)?.open) return;
      const { studio: sd, z: zz, openHelp: help } = latest.current;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) sd.redo(); else sd.undo(); return; }
      if (mod && key === 'y') { e.preventDefault(); sd.redo(); return; }
      if (mod || e.altKey) return;
      const devices: Record<string, Device> = { 1: 'desktop', 2: 'tablet', 3: 'phone', 4: 'all' };
      if (e.key === '?') { e.preventDefault(); help(); return; }
      if (devices[e.key]) { sd.setView({ device: devices[e.key] }, true); zz.zoomTo('fit'); return; }
      if (e.key === '0') { zz.zoomTo('fit'); return; }
      if (e.key === '+' || e.key === '=') { zz.step(1); return; }
      if (e.key === '-' || e.key === '_') { zz.step(-1); return; }
      if (key === 'k') { sd.setView({ compare: !sd.view.compare }, true); return; }
      if (key === 'c') { sd.setView({ code: !sd.view.code }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export default function KitDemoPage() {
  const networkControl = useDemoNetwork();
  const { network } = networkControl;
  const studio = useStudio();
  const { config, view, setView, isDark, theme } = studio;
  const [channel, setChannel] = useChannel();
  const appName = useSettled(config.appName.trim() || 'My dApp', 500);
  const z = useCanvasZoom();
  const shell = useDesktopShell();
  const code = useMemo(() => buildCode(config, network, channel, view.template), [config, network, channel, view.template]);
  // Transfers started in the Actions lab keep their records across a reload,
  // like the standalone transfer test, so an unknown outcome is never lost.
  const journal = useMemo(() => typeof window === 'undefined' ? undefined : createTransactionJournal({
    namespace: `partylayer-kit-demo:${network}`,
    storage: {
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
      removeItem: (key) => window.localStorage.removeItem(key),
    },
  }), [network]);
  const help = useRef<HTMLDialogElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpOpener = useRef<HTMLElement | null>(null);
  const openHelp = useCallback(() => {
    if (help.current && !help.current.open) {
      helpOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      help.current.showModal();
      setHelpOpen(true);
    }
  }, []);
  // Opened by the ? key, the dialog has no button to return focus to, and the
  // browser can leave it on the closed dialog's Close button, where shortcuts
  // are ignored. Return it to where it was, or to the page.
  const closeHelp = useCallback(() => {
    setHelpOpen(false);
    const dialog = help.current;
    if (!dialog || !dialog.contains(document.activeElement)) return;
    const opener = helpOpener.current;
    if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();
  }, []);
  useShortcuts(studio, z, openHelp);

  return (
    <div className={`${s.root} ${st.app}`} data-theme={isDark ? 'dark' : 'light'} data-kit-demo="">
      <PartyLayerKit
        locale={config.locale}
        direction={config.direction}
        network={network}
        channel={channel}
        appName={appName}
        appIcon={config.appIcon || undefined}
        theme={theme}
        layout={config.layout}
        showAttribution={config.showAttribution}
        disclaimer={config.disclaimer || undefined}
        rememberLastWallet={config.rememberLastWallet}
        walletOrder={config.walletOrder.length ? config.walletOrder : CANONICAL_WALLET_ORDER}
        walletIcons={DEMO_WALLET_ICONS}
        additionalAdapters={DEMO_ADDITIONAL_ADAPTERS}
        walletConnect={DEMO_WALLET_CONNECT}
        registryUrl="/registry"
        transactionJournal={journal}
      >
        <div className={st.studio}>
        <Toolbar studio={studio} networkControl={networkControl} onHelp={openHelp} helpOpen={helpOpen} />

        <div className={st.body}>
          <Inspector studio={studio} channel={channel} onChannel={setChannel} />

          <main className={st.work}>
            <section className={st.canvas} aria-label="Preview" id="kd-live">
              <CanvasBar studio={studio} z={z} network={network} live={shell !== false} />
              <Canvas studio={studio} network={network} z={z} shell={shell} />
            </section>
            <DockResizer />
            <Dock code={code} template={view.template} onTemplate={(t) => setView({ template: t })}
              tab={view.dockTab} onTab={(t) => setView({ dockTab: t })} showCode={view.code}
              className={st.dock} />
          </main>
        </div>
        <nav aria-label="Below the studio">
        <a href="#actions-lab" className={st.labCue}>
          <span><strong>Actions lab</strong> below: sign a message, read the ledger and run the transfer test with your live session.</span>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </a>
        </nav>
        </div>

        <ActionsLab control={networkControl} />
        <AboutPlayground />

        <HelpDialog dialog={help} onClose={closeHelp} />
      </PartyLayerKit>
    </div>
  );
}
