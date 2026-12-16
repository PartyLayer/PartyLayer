'use client';

/**
 * The canvas: the kit in device frames on a neutral ground, with zoom, pan and
 * fit. Zoom and pan are transforms only, so they never move layout. The first
 * frame holds the page's one live ConnectButton; its viewport is the
 * containing block of the real picker, which therefore opens inside that
 * frame. Every other piece of kit UI here is a staged picture.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount, type ThemeInput } from '@partylayer/react';
import { modeTheme, type Config } from './config';
import { LiveConnectButton } from './playground';
import { SimPicker, StagedAccount, StagedButton } from './simulator';
import type { Device, Studio } from './use-studio';
import s from './playground.module.css';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Which shell is on screen: true for the desktop tool, false for the stacked
 * phone layout, null before mount. The server renders the desktop answer.
 */
export function useDesktopShell(): boolean | null {
  const [desktop, setDesktop] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 961px)');
    const on = () => setDesktop(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return desktop;
}

function PagePlaceholder({ narrow }: { narrow?: boolean }) {
  return (
    <div className={s.pageBody} data-narrow={narrow || undefined} aria-hidden="true">
      <span className={s.ph} style={{ width: '42%', height: 20 }} />
      <span className={s.ph} style={{ width: '70%' }} />
      <span className={s.ph} style={{ width: '58%' }} />
      <div className={s.phRow}><span className={s.phCard} /><span className={s.phCard} /><span className={s.phCard} /></div>
    </div>
  );
}

function AppMark({ config }: { config: Config }) {
  return (
    <span className={s.appName}>
      {config.appIcon
        ? <img className={s.appGlyphImg} src={config.appIcon} alt="" width={22} height={22} />
        : <span className={s.appGlyph} aria-hidden="true" />}
      <span className={s.appNameText}>{config.appName || 'My dApp'}</span>
    </span>
  );
}

interface FrameProps {
  config: Config;
  sim: Studio['view']['sim'];
  network: string;
  live: boolean;
  /** The first frame of the main row: the live one on the stacked phone shell. */
  first: boolean;
  mode: 'light' | 'dark';
  theme?: ThemeInput;
}

/**
 * The frame's header button. In the live frame (the stacked phone shell) it is
 * the real ConnectButton; elsewhere a picture that mirrors the live session:
 * connected when the page is connected, so every frame shows the same moment.
 */
function ButtonSlot({ config, network, live, theme, sim }: Pick<FrameProps, 'config' | 'network' | 'live' | 'theme' | 'sim'>) {
  const { isConnected } = useAccount();
  return (
    <div className={s.btnSlot}>
      {live ? <LiveConnectButton config={config} network={network} />
        // The staged account panel brings its own button; a second one beside it would contradict it.
        : sim === 'account' ? null
        : isConnected ? <StagedAccount status={config.accountStatus} connectedLabel={config.connectedLabel} showDisconnect={config.showDisconnect} theme={theme} />
          : <StagedButton label={config.label} theme={theme} />}
    </div>
  );
}

function Stage({ config, sim, theme, frame = 'stage', layout }: Pick<FrameProps, 'config' | 'sim' | 'theme'> & { frame?: 'stage' | 'sheet'; layout?: 'compact' | 'wide' }) {
  return (
    <>
      {sim !== 'account' && <div className={s.scrim} aria-hidden="true" />}
      <SimPicker sim={sim} layout={layout ?? config.layout} frame={frame} theme={theme}
        className={frame === 'sheet' ? s.sheetSlot : s.stageSlot} />
    </>
  );
}

function DesktopFrame(p: FrameProps) {
  return (
    <figure className={s.frame} data-device="desktop" data-mode={p.mode} aria-label={p.live ? 'Live preview on a desktop' : `Desktop preview, ${p.mode}`}>
      <div className={s.desktop}>
        <div className={s.chrome} aria-hidden="true"><span className={s.url}>my-dapp.app</span></div>
        <div className={s.viewport} data-live={p.live || undefined}>
          <div className={s.appBar}>
            <AppMark config={p.config} />
            <span className={s.appLinks} aria-hidden="true"><i /><i /><i /></span>
            <ButtonSlot {...p} />
          </div>
          <div className={s.stageArea} data-sim={p.sim}>
            <PagePlaceholder />
            <Stage config={p.config} sim={p.sim} theme={p.theme} />
          </div>
        </div>
      </div>
      <figcaption className={s.caption}>
        <span>Desktop</span><code>layout=&quot;{p.config.layout}&quot;</code>{p.first && <span className={`${s.liveTag} ${s.phoneOnly}`}>Live</span>}<span className={s.simTag}>Simulated</span>
      </figcaption>
    </figure>
  );
}

function TabletFrame(p: FrameProps) {
  return (
    <figure className={s.frame} data-device="tablet" data-mode={p.mode} aria-label={p.live ? 'Live preview on a tablet' : `Tablet preview, ${p.mode}`}>
      <div className={s.tablet}>
        <div className={s.tabletScreen}>
          <div className={s.viewport} data-live={p.live || undefined}>
            <div className={s.appBar}>
              <AppMark config={p.config} />
              <ButtonSlot {...p} />
            </div>
            <div className={s.stageArea} data-sim={p.sim}>
              <PagePlaceholder />
              <Stage config={p.config} sim={p.sim} theme={p.theme} layout="compact" />
            </div>
          </div>
        </div>
      </div>
      <figcaption className={s.caption}><span>Tablet</span><code>744px</code>{p.first && <span className={`${s.liveTag} ${s.phoneOnly}`}>Live</span>}<span className={s.simTag}>Simulated</span></figcaption>
    </figure>
  );
}

function PhoneFrame(p: FrameProps) {
  return (
    <figure className={s.frame} data-device="phone" data-mode={p.mode} aria-label={p.live ? 'Live preview on a phone' : `Phone preview, ${p.mode}`}>
      <div className={s.phone}>
        <div className={s.phoneScreen}>
          <div className={s.viewport} data-live={p.live || undefined}>
            <div className={s.appBar} data-phone="">
              <AppMark config={p.config} />
              <ButtonSlot {...p} />
            </div>
            <div className={s.stageArea} data-sim={p.sim}>
              <PagePlaceholder narrow />
              <Stage config={p.config} sim={p.sim} theme={p.theme} frame="sheet" layout="compact" />
            </div>
          </div>
        </div>
      </div>
      <figcaption className={s.caption}><span>Phone</span><code>sheet</code>{p.first && <span className={`${s.liveTag} ${s.phoneOnly}`}>Live</span>}<span className={s.simTag}>Simulated</span></figcaption>
    </figure>
  );
}

const FRAMES: Record<Exclude<Device, 'all'>, (p: FrameProps) => ReactNode> = {
  desktop: DesktopFrame, tablet: TabletFrame, phone: PhoneFrame,
};

function devicesFor(device: Device): Exclude<Device, 'all'>[] {
  return device === 'all' ? ['desktop', 'tablet', 'phone'] : [device];
}

export type Zoom = number | 'fit';
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5];

export function useCanvasZoom() {
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [fit, setFit] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const scale = zoom === 'fit' ? fit : zoom;
  const zoomTo = useCallback((z: Zoom) => { setZoom(z); setPan({ x: 0, y: 0 }); }, []);
  const step = useCallback((dir: 1 | -1) => {
    setZoom((z) => {
      const cur = z === 'fit' ? fit : z;
      const next = dir > 0 ? ZOOM_STEPS.find((x) => x > cur + 0.001) : [...ZOOM_STEPS].reverse().find((x) => x < cur - 0.001);
      return next ?? cur;
    });
  }, [fit]);
  return { zoom, scale, fit, setFit, pan, setPan, zoomTo, step, setZoom };
}

export type CanvasZoom = ReturnType<typeof useCanvasZoom>;

export function Canvas({ studio, network, z, shell }: { studio: Studio; network: string; z: CanvasZoom; shell: boolean | null }) {
  const { config, view, resolved } = studio;
  const ground = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const desktopShell = shell === true;
  const devices = devicesFor(view.device);
  const other: 'light' | 'dark' = resolved === 'light' ? 'dark' : 'light';
  const rows: Array<{ mode: 'light' | 'dark'; theme?: ThemeInput; primary: boolean }> = view.compare
    ? [{ mode: resolved, primary: true }, { mode: other, theme: modeTheme(config, other), primary: false }]
    : [{ mode: resolved, primary: true }];
  const { setFit, setPan, setZoom } = z;

  // Fit: the world's layout size is untouched by its transform, so measure it directly.
  useIsoLayoutEffect(() => {
    const g = ground.current;
    const w = world.current;
    if (!g || !w || !desktopShell) return;
    const measure = () => {
      const pad = 56;
      const f = Math.min((g.clientWidth - pad) / w.offsetWidth, (g.clientHeight - pad) / w.offsetHeight, 1);
      setFit(Math.max(0.15, Math.round(f * 1000) / 1000));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(g);
    ro.observe(w);
    return () => ro.disconnect();
  }, [desktopShell, setFit]);

  // Trackpad and wheel: scroll pans, pinch or Ctrl/Cmd + scroll zooms. The live picker keeps its own scrolling.
  useEffect(() => {
    const g = ground.current;
    if (!g || !desktopShell) return;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.pl-panel, .pl-menu, [data-pl-language-picker]')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        setZoom((cur) => {
          const base = cur === 'fit' ? z.fit : cur;
          return Math.min(2, Math.max(0.15, Math.round(base * Math.exp(-e.deltaY * 0.01) * 100) / 100));
        });
      } else {
        setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
      }
    };
    g.addEventListener('wheel', onWheel, { passive: false });
    return () => g.removeEventListener('wheel', onWheel);
  }, [desktopShell, setPan, setZoom, z.fit]);

  // Drag the ground (not a frame's live content) to pan.
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!desktopShell || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest('[data-live], button, a, input')) return;
    drag.current = { x: e.clientX, y: e.clientY, px: z.pan.x, py: z.pan.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y });
  };
  const onPointerUp = () => { drag.current = null; };

  // Until the fit is measured the world stays transparent, so the measured
  // scale replaces the CSS estimate without a visible shift.
  const ready = desktopShell && z.scale > 0;
  const style = desktopShell && z.scale > 0
    ? { transform: `translate(calc(-50% + ${z.pan.x}px), calc(-50% + ${z.pan.y}px)) scale(${z.scale})` }
    : undefined;

  return (
    <div ref={ground} className={s.ground} data-dragging={drag.current ? '' : undefined}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <div ref={world} className={s.world} style={style} data-device={view.device} data-compare={view.compare || undefined}
        data-ready={ready || undefined}>
        {rows.map((row) => (
          <div key={row.mode} className={s.frameRow} data-mode={row.mode}>
            {view.compare && <span className={s.rowLabel}>{row.mode === 'light' ? 'Light' : 'Dark'}</span>}
            {devices.map((d, i) => {
              const Frame = FRAMES[d];
              return (
                <Frame key={d} config={config} sim={view.sim} network={network} mode={row.mode}
                  live={shell === false && row.primary && i === 0} first={row.primary && i === 0} theme={row.theme} />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
