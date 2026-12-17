'use client';

// The live part of a scenario page. It renders on the server as a static
// frame (the code as text, the preview area at its final size), then loads
// Sandpack after the first paint, and Monaco only when the code pane shows.
// Every box keeps its size, so nothing shifts while they load.
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  DRIVER_DELAYS,
  DRIVER_METHOD_LABEL,
  DRIVER_OPTIONS,
  type DriverMethod,
} from '../scenarios/catalog';
import { variantsOf } from '../scenarios/definitions';
import { BRIDGE_PREVIEW } from '../scenarios/sandbox';
import { useTheme } from './theme';
import { bridgeMessage, readState, writeState, type WorkbenchState } from './workbench-state';

/** Origins Sandpack serves its preview from (https://<version>-sandpack.codesandbox.io and siblings). */
const PREVIEW_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*codesandbox\.io$/;
import { StaticFrame, type PaneView } from './StaticFrame';

const LiveSandbox = dynamic(() => import('./LiveSandbox').then((m) => m.LiveSandbox), {
  ssr: false,
  loading: () => null,
});

export interface WorkbenchProps {
  slug: string;
  driver: DriverMethod[];
}

function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  describe,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  describe?: (value: T) => string | null;
}) {
  return (
    <div className="st-seg" role="group" aria-label={label}>
      {options.map((option) => {
        const detail = describe?.(option.value);
        return (
          <button
            key={String(option.value)}
            type="button"
            className="st-seg-button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            title={detail ?? undefined}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const VIEWS: { key: PaneView; label: string }[] = [
  { key: 'preview', label: 'Preview' },
  { key: 'code', label: 'Code' },
  { key: 'console', label: 'Console' },
];

/** Tabs for narrow screens, where one pane shows at a time. */
function ViewTabs({ view, onChange, controls }: { view: PaneView; onChange: (view: PaneView) => void; controls: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(event: KeyboardEvent, index: number) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + VIEWS.length) % VIEWS.length;
    onChange(VIEWS[next].key);
    refs.current[next]?.focus();
  }
  return (
    <div className="st-view-tabs" role="tablist" aria-label="Show">
      {VIEWS.map((item, index) => (
        <button
          key={item.key}
          ref={(node) => {
            refs.current[index] = node;
          }}
          type="button"
          role="tab"
          aria-selected={view === item.key}
          aria-controls={controls}
          tabIndex={view === item.key ? 0 : -1}
          className="st-view-tab"
          onClick={() => onChange(item.key)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Workbench({ slug, driver }: WorkbenchProps) {
  const variants = variantsOf(slug);
  const variantKeys = variants.map((v) => v.key);
  const theme = useTheme();
  const panesId = useId();

  const [state, setState] = useState<WorkbenchState>({ variant: variants[0].key, answers: {}, delay: 0 });
  const [hydrated, setHydrated] = useState(false);
  const [view, setView] = useState<PaneView>('preview');
  const [live, setLive] = useState(false);

  // URL → state once, after hydration (the server renders the defaults).
  useEffect(() => {
    setState(readState(window.location.search, variantKeys, driver));
    setHydrated(true);
    // Start Sandpack after the first paint, not before it.
    // The chunk is fetched first, so the live frame replaces the static one in
    // a single render.
    const start = () => {
      import('./LiveSandbox').then(() => setLive(true), () => setLive(true));
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(start, { timeout: 1200 });
    else setTimeout(start, 300);
  }, []);

  // State → URL, without a navigation.
  useEffect(() => {
    if (!hydrated) return;
    const query = writeState(state, variants[0].key);
    const url = `${window.location.pathname}${query}${window.location.hash}`;
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, '', url);
    }
  }, [state, hydrated, variants]);

  // The bridge: answer the preview's "ready", push every change after it.
  // Only the Sandpack preview frame on this page may talk to it: the sender
  // must be one of this page's iframes and be served from codesandbox.io, and
  // replies go to that origin only.
  const previewWindow = useRef<MessageEventSource | null>(null);
  const previewOrigin = useRef<string | null>(null);
  const message = bridgeMessage(state, driver, theme);
  const latest = useRef(message);
  latest.current = message;
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const data = event.data as { source?: string; type?: string } | null;
      if (!data || data.source !== BRIDGE_PREVIEW || data.type !== 'ready' || !event.source) return;
      if (!PREVIEW_ORIGIN.test(event.origin)) return;
      const fromOwnFrame = Array.from(document.querySelectorAll('iframe')).some((f) => f.contentWindow === event.source);
      if (!fromOwnFrame) return;
      previewWindow.current = event.source;
      previewOrigin.current = event.origin;
      (event.source as Window).postMessage(latest.current, event.origin);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  const serialized = JSON.stringify(message);
  useEffect(() => {
    const target = previewWindow.current as Window | null;
    const origin = previewOrigin.current;
    if (target && origin && typeof target.postMessage === 'function') target.postMessage(JSON.parse(serialized), origin);
  }, [serialized]);

  const variant = variants.find((v) => v.key === state.variant) ?? variants[0];
  const update = useCallback((patch: Partial<WorkbenchState>) => setState((s) => ({ ...s, ...patch })), []);

  return (
    <section className="st-workbench" aria-label="Live example">
      {(variants.length > 1 || driver.length > 0) && (
        <div className="st-controls">
          {variants.length > 1 && (
            <div className="st-control">
              <span className="st-control-label">Framework</span>
              <Segmented
                label="Framework"
                options={variants.map((v) => ({ value: v.key, label: v.label }))}
                value={state.variant}
                onChange={(value) => update({ variant: value })}
              />
            </div>
          )}
          {driver.map((method) => (
            <div className="st-control" key={method}>
              <span className="st-control-label">Wallet answer: {DRIVER_METHOD_LABEL[method].toLowerCase()}</span>
              <Segmented
                label={`Mock wallet answer to ${DRIVER_METHOD_LABEL[method].toLowerCase()}`}
                options={DRIVER_OPTIONS[method].map((o) => ({ value: o.value, label: o.label }))}
                value={state.answers[method] ?? ''}
                onChange={(value) => update({ answers: { ...state.answers, [method]: value } })}
                describe={(value) => {
                  const code = DRIVER_OPTIONS[method].find((o) => o.value === value)?.code;
                  return code ? `The app receives ${code}` : 'The wallet approves';
                }}
              />
            </div>
          ))}
          {driver.length > 0 && (
            <div className="st-control">
              <span className="st-control-label">Response time</span>
              <Segmented
                label="Mock wallet response time"
                options={DRIVER_DELAYS}
                value={state.delay}
                onChange={(value) => update({ delay: value })}
              />
            </div>
          )}
          {driver.length > 0 && (
            <p className="st-control-note" aria-live="polite">
              {driver
                .map((method) => {
                  const option = DRIVER_OPTIONS[method].find((o) => o.value === (state.answers[method] ?? ''));
                  return option?.code ? `${DRIVER_METHOD_LABEL[method]}: the app receives ${option.code}.` : null;
                })
                .filter(Boolean)
                .join(' ') || 'The mock wallet approves every request. Changes apply to the next request.'}
            </p>
          )}
        </div>
      )}

      <ViewTabs view={view} onChange={setView} controls={panesId} />

      <div id={panesId} className="st-panes" data-view={view}>
        {live ? (
          <LiveSandbox
            key={variant.key}
            variant={variant}
            theme={theme}
            view={view}
            onView={setView}
          />
        ) : (
          <StaticFrame variant={variant} view={view} status="Starting the sandbox" />
        )}
      </div>
    </section>
  );
}
