'use client';

/**
 * The playground's state: the configuration with undo and redo, the view
 * (device, compare, simulated state, inspector tab, template), and the URL that
 * carries both, so any setup can be shared. The URL is read after mount, so the
 * server render and the first client render agree.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { partyLayerLocales } from '@partylayer/react';
import {
  DEFAULTS, SECTIONS, kitTheme, readConfig, writeConfig,
  type Config, type SectionId, type Template,
} from './config';

export type Device = 'desktop' | 'tablet' | 'phone' | 'all';
export type Sim =
  | 'idle' | 'loading' | 'connecting' | 'pairing' | 'notInstalled' | 'rejected' | 'error' | 'success' | 'search'
  | 'failed' | 'empty' | 'account';
export type Tab = 'theme' | 'picker' | 'wallets' | 'account' | 'behaviour' | 'language';
export type DockTab = 'events' | 'state';

export interface View {
  device: Device;
  compare: boolean;
  sim: Sim;
  tab: Tab;
  template: Template;
  dockTab: DockTab;
  code: boolean;
}

export const DEVICES: readonly Device[] = ['desktop', 'tablet', 'phone', 'all'];
export const SIMS: readonly Sim[] = ['idle', 'loading', 'connecting', 'pairing', 'notInstalled', 'rejected', 'error', 'success', 'search', 'failed', 'empty', 'account'];
export const TABS: readonly Tab[] = ['theme', 'picker', 'wallets', 'account', 'behaviour', 'language'];
const VIEW_DEFAULTS: View = { device: 'desktop', compare: false, sim: 'idle', tab: 'theme', template: 'react', dockTab: 'events', code: true };

const LOCALES = new Set<string>(partyLayerLocales.map((l) => l.locale));

interface History { past: Config[]; present: Config; future: Config[]; key: string | null; at: number }
type Action =
  | { type: 'set'; patch: Partial<Config>; key?: string }
  | { type: 'load'; config: Config }
  | { type: 'undo' }
  | { type: 'redo' };

const LIMIT = 100;

function reducer(h: History, a: Action): History {
  switch (a.type) {
    case 'load':
      return { past: [], present: a.config, future: [], key: null, at: 0 };
    case 'set': {
      const next = { ...h.present, ...a.patch };
      if (JSON.stringify(next) === JSON.stringify(h.present)) return h;
      const now = Date.now();
      // Typing in one field within a second is one step, not one per key.
      if (a.key && a.key === h.key && now - h.at < 1000) return { ...h, present: next, future: [], at: now };
      return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], key: a.key ?? null, at: now };
    }
    case 'undo': {
      if (h.past.length === 0) return h;
      return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], key: null, at: 0 };
    }
    case 'redo': {
      if (h.future.length === 0) return h;
      return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), key: null, at: 0 };
    }
  }
}

/**
 * Runs a change as a short cross-fade of the page (a view transition: opacity
 * only, 180ms). Without the API, or with reduced motion, it is immediate.
 */
export function fade(update: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  doc.startViewTransition(() => flushSync(update));
}

export function useStudio() {
  const [h, dispatch] = useReducer(reducer, { past: [], present: DEFAULTS, future: [], key: null, at: 0 });
  const [view, setViewState] = useState<View>(VIEW_DEFAULTS);
  const [fromUrl, setFromUrl] = useState(false);
  const [systemDark, setSystemDark] = useState(false);
  const config = h.present;

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    dispatch({ type: 'load', config: readConfig(q, LOCALES) });
    const v: View = { ...VIEW_DEFAULTS };
    const pick = <T extends string>(k: string, list: readonly T[]) => {
      const x = q.get(k);
      return x !== null && (list as readonly string[]).includes(x) ? (x as T) : undefined;
    };
    v.device = pick('device', DEVICES) ?? v.device;
    v.sim = pick('state', SIMS) ?? v.sim;
    v.tab = pick('tab', TABS) ?? v.tab;
    v.template = pick('code', ['react', 'next'] as const) ?? v.template;
    v.compare = q.get('compare') === 'on';
    setViewState(v);
    setFromUrl(true);
  }, []);

  useEffect(() => {
    if (!fromUrl) return;
    const url = new URL(window.location.href);
    writeConfig(config, url);
    const put = (k: string, value: string, def: string) => (value === def ? url.searchParams.delete(k) : url.searchParams.set(k, value));
    put('device', view.device, VIEW_DEFAULTS.device);
    put('state', view.sim, VIEW_DEFAULTS.sim);
    put('tab', view.tab, VIEW_DEFAULTS.tab);
    put('code', view.template, VIEW_DEFAULTS.template);
    put('compare', view.compare ? 'on' : 'off', 'off');
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  }, [fromUrl, config, view]);

  useEffect(() => {
    if (config.mode !== 'auto') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [config.mode]);

  const resolved: 'light' | 'dark' = config.mode === 'dark' || (config.mode === 'auto' && systemDark) ? 'dark' : 'light';
  const theme = useMemo(() => kitTheme(config, resolved), [config, resolved]);

  /** Discrete choices cross-fade; `key` groups keystrokes in one field into one undo step. */
  const set = useCallback((patch: Partial<Config>, opts: { key?: string; animate?: boolean } = {}) => {
    const run = () => dispatch({ type: 'set', patch, key: opts.key });
    if (opts.animate === false || opts.key) run();
    else fade(run);
  }, []);
  const setView = useCallback((patch: Partial<View>, animate = false) => {
    const run = () => setViewState((v) => ({ ...v, ...patch }));
    if (animate) fade(run);
    else run();
  }, []);
  const undo = useCallback(() => fade(() => dispatch({ type: 'undo' })), []);
  const redo = useCallback(() => fade(() => dispatch({ type: 'redo' })), []);
  const resetAll = useCallback(() => fade(() => dispatch({ type: 'set', patch: { ...DEFAULTS } })), []);
  const resetSection = useCallback((section: SectionId) => {
    const patch: Partial<Config> = {};
    for (const k of SECTIONS[section]) (patch as Record<string, unknown>)[k] = DEFAULTS[k];
    fade(() => dispatch({ type: 'set', patch }));
  }, []);

  // A stable handle for keyboard shortcuts registered once.
  const latest = useRef({ undo, redo });
  latest.current = { undo, redo };

  return {
    config, set, view, setView, resolved, isDark: resolved === 'dark', theme,
    canUndo: h.past.length > 0, canRedo: h.future.length > 0, undo, redo, resetAll, resetSection, latest,
  };
}

export type Studio = ReturnType<typeof useStudio>;
