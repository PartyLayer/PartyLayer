'use client';

/**
 * The dock under the canvas: the generated code, and a tabbed pane with the
 * live session tools, the real client's event log and the live hook state.
 * Everything here reads the page's real client; nothing is simulated.
 */
import { useEffect, useRef, useState } from 'react';
import { useAccount, usePartyLayer, useSession } from '@partylayer/react';
import type { DemoNetworkControl } from '../components/DemoNetworkSelector';
import { CodePanel, ConnectedTools, CopyIcon, SessionPanel, TransferTest, useCopy } from './playground';
import type { Line, Template } from './config';
import type { DockTab } from './use-studio';
import s from './playground.module.css';

const EVENT_TYPES = [
  'session:connected', 'session:disconnected', 'session:expired', 'session:networkMismatch',
  'registry:status', 'registry:updated', 'wallets:changed', 'tx:status', 'error',
] as const;

interface LogEntry { id: number; at: number; type: string; summary: string; payload: unknown }

function summarize(type: string, e: Record<string, unknown>): string {
  const session = e.session as Record<string, unknown> | undefined;
  const status = e.status as Record<string, unknown> | undefined;
  const error = e.error as { code?: unknown; message?: unknown } | undefined;
  switch (type) {
    case 'session:connected': return `wallet ${String(session?.walletId ?? '?')}, network ${String(session?.network ?? '?')}`;
    case 'session:networkMismatch': return `expected ${String(e.expected ?? '?')}, wallet on ${String(e.actual ?? '?')}`;
    case 'registry:status': return status ? `${String(status.channel)} from ${String(status.source)}${status.stale ? ', stale' : ''}${status.verified ? ', verified' : ''}` : '';
    case 'error': return `${String(error?.code ?? 'ERROR')}: ${String(error?.message ?? '')}`;
    case 'tx:status': return String(e.status ?? '');
    default: return '';
  }
}

/** JSON without functions, cycles or bigints, for display. */
function toJson(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_k, v: unknown) => {
    if (typeof v === 'function') return undefined;
    if (typeof v === 'bigint') return v.toString();
    if (v instanceof Error) return { name: v.name, message: v.message };
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[circular]';
      seen.add(v);
    }
    return v;
  }, 2) ?? 'null';
}

function time(at: number): string {
  const d = new Date(at);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** Logs while hidden; renders its entries only while shown, so their text is never a hidden duplicate. */
export function EventLog({ active = true }: { active?: boolean }) {
  const client = usePartyLayer();
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [paused, setPaused] = useState(false);
  const [skipped, setSkipped] = useState(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const nextId = useRef(1);
  const [copied, copy] = useCopy();

  useEffect(() => {
    const offs = EVENT_TYPES.map((type) => client.on(type as never, ((event: unknown) => {
      if (pausedRef.current) { setSkipped((n) => n + 1); return; }
      const e = (event ?? {}) as Record<string, unknown>;
      setEntries((list) => [{ id: nextId.current++, at: Date.now(), type, summary: summarize(type, e), payload: e }, ...list].slice(0, 200));
    }) as never));
    return () => offs.forEach((off) => off());
  }, [client]);

  return (
    <div className={s.log}>
      <div className={s.logBar}>
        <button type="button" className={s.reset} aria-pressed={paused} onClick={() => { setPaused(!paused); if (paused) setSkipped(0); }}>
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button type="button" className={s.reset} onClick={() => { setEntries([]); setSkipped(0); }} disabled={entries.length === 0}>Clear</button>
        <button type="button" className={s.reset} disabled={entries.length === 0}
          onClick={() => copy(entries.map((x) => `${new Date(x.at).toISOString()} ${x.type} ${toJson(x.payload).replace(/\s+/g, ' ')}`).join('\n'))}>
          <CopyIcon done={copied} /><span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
        <span className={s.logCount}>{entries.length} events{paused && skipped ? `, ${skipped} while paused` : ''}</span>
        <span className={s.srOnly} role="status">{copied ? 'Event log copied' : ''}</span>
      </div>
      <div className={s.logBody} tabIndex={0} role="log" aria-label="Client events" aria-live="off">
        {!active ? null : entries.length === 0 ? (
          <p className={s.muted}>Events from the page’s real client appear here: connect, disconnect, registry and errors.</p>
        ) : (
          <ol className={s.logList}>
            {entries.map((x) => (
              <li key={x.id} className={s.logItem} data-kind={x.type.split(':')[0]}>
                <time className={s.logTime} dateTime={new Date(x.at).toISOString()}>{time(x.at)}</time>
                <code className={s.logType}>{x.type}</code>
                <span className={s.logSummary}>{x.summary}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

export function StateView() {
  const account = useAccount();
  const session = useSession();
  return (
    <div className={s.stateView}>
      <JsonBlock title="useAccount()" value={account} />
      <JsonBlock title="useSession()" value={session} />
    </div>
  );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  const text = toJson(value);
  const [copied, copy] = useCopy();
  return (
    <section className={s.jsonBlock} aria-label={`${title}, read only`}>
      <header className={s.jsonHead}>
        <code>{title}</code>
        <button type="button" className={s.cliCopy} onClick={() => copy(text)} aria-label={`Copy ${title}`}>
          <CopyIcon done={copied} />
        </button>
      </header>
      <code className={s.jsonBody} tabIndex={0}>{text}</code>
    </section>
  );
}

const DOCK_TABS: ReadonlyArray<{ key: DockTab; label: string }> = [
  { key: 'session', label: 'Session' },
  { key: 'events', label: 'Events' },
  { key: 'state', label: 'State' },
];

export function Dock({ code, template, onTemplate, tab, onTab, showCode, control, className }: {
  code: Line[]; template: Template; onTemplate: (t: Template) => void; tab: DockTab; onTab: (t: DockTab) => void;
  showCode: boolean; control: DemoNetworkControl; className?: string;
}) {
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  // On a phone the code waits behind a button; the toolbar's Code switch is for the desktop shell.
  const [phoneCode, setPhoneCode] = useState(false);
  return (
    <section id="kd-dock" className={`${s.dock} ${className ?? ''}`} aria-label="Code and live tools" data-code={showCode || undefined}
      data-phone-code={phoneCode || undefined}>
      <button type="button" className={s.phoneCodeBtn} aria-expanded={phoneCode} aria-controls="kd-dock-code"
        onClick={() => setPhoneCode((v) => !v)}>
        {phoneCode ? 'Hide the code' : 'Show the code'}
      </button>
      <div className={s.dockCode} id="kd-dock-code" hidden={!showCode}>
        <CodePanel lines={code} template={template} onTemplate={onTemplate} className={s.dockCodePanel} />
      </div>
      <div className={s.dockSide}>
        <div className={s.dockTabs} role="tablist" aria-label="Live tools">
          {DOCK_TABS.map((t, i) => (
            <button key={t.key} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`kd-dock-${t.key}`}
              aria-selected={tab === t.key} aria-controls={`kd-dock-panel-${t.key}`} tabIndex={tab === t.key ? 0 : -1}
              className={s.dockTab} onClick={() => onTab(t.key)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next = DOCK_TABS[(i + step + DOCK_TABS.length) % DOCK_TABS.length];
                onTab(next.key);
                tabs.current[DOCK_TABS.indexOf(next)]?.focus();
              }}>
              {t.label}
            </button>
          ))}
        </div>
        {DOCK_TABS.map((t) => (
          <div key={t.key} role="tabpanel" id={`kd-dock-panel-${t.key}`} aria-labelledby={`kd-dock-${t.key}`}
            hidden={tab !== t.key} className={s.dockPanel}>
            {t.key === 'session' && (
              <div className={s.sessionStack}>
                <SessionPanel />
                <ConnectedTools className={s.connectedTools} />
                <TransferTest control={control} />
                <p className={s.muted}>Real connections need your own wallet and your approval in it.</p>
              </div>
            )}
            {t.key === 'events' && <EventLog active={tab === 'events'} />}
            {t.key === 'state' && tab === 'state' && <StateView />}
          </div>
        ))}
      </div>
    </section>
  );
}
