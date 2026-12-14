'use client';

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { detectNetworkMismatch, type Session } from '@partylayer/core';
import type { TransactionFlowRecord } from './use-transaction-flow';
import { useLocale } from './localization';
import { useTheme } from './theme';
import type { TransactionJournal } from './transaction-journal';
import { BASE_CSS, BASE_STYLE_ID, useStyles } from './ui-styles';

const EMPTY: readonly TransactionFlowRecord[] = [];
const noop = () => () => {};
const HISTORY_LIMIT = 100;
const unresolved = (record: TransactionFlowRecord) =>
  record.status === 'awaitingApproval' || record.status === 'submitted' || record.status === 'unknown';
/**
 * Keep at most {@link HISTORY_LIMIT} records, newest first. Finished records
 * are dropped first: a submission whose outcome is still open is never
 * evicted by newer finished ones.
 */
const bounded = (records: readonly TransactionFlowRecord[]): readonly TransactionFlowRecord[] => {
  if (records.length <= HISTORY_LIMIT) return records;
  let excess = records.length - HISTORY_LIMIT;
  const drop = new Set<TransactionFlowRecord>();
  for (let i = records.length - 1; i >= 0 && excess > 0; i--) {
    if (!unresolved(records[i])) { drop.add(records[i]); excess--; }
  }
  const kept = records.filter(record => !drop.has(record));
  return kept.length > HISTORY_LIMIT ? kept.slice(0, HISTORY_LIMIT) : kept;
};
const getEmpty = () => EMPTY;
interface TransactionHistoryStore {
  getSnapshot(): readonly TransactionFlowRecord[];
  subscribe(listener: () => void): () => void;
  write(record: TransactionFlowRecord, epoch?: number): void;
  getEpoch(): number;
  restore(): void;
  clear(options?: ClearRecentTransactionsOptions): void;
  /** Follow the journal's changes from outside this page; returns the unsubscribe. */
  watchJournal(): () => void;
}

export interface ClearRecentTransactionsOptions {
  /**
   * Also drop submissions whose outcome is still open (`awaitingApproval`,
   * `submitted`, `unknown`). Default false: those may still commit, and
   * forgetting them would let the app send the same payment again.
   */
  includeUnresolved?: boolean;
}
const Context = createContext<{ store: TransactionHistoryStore; session: Session | null } | null>(null);
export const useTransactionHistoryStore = () => useContext(Context)?.store ?? null;

/** Per-client history; optional pending-only journal. Never sent to telemetry. */
export function TransactionHistoryProvider({ children, client, session, journal }: { children: React.ReactNode; client: object; session: Session | null; journal?: TransactionJournal }) {
  const store = useMemo<TransactionHistoryStore>(() => {
    let records: readonly TransactionFlowRecord[] = EMPTY;
    const listeners = new Set<() => void>();
    const persistence = journal;
    let restored = false;
    let epoch = 0;
    const restore = () => {
      if (restored) return;
      restored = true;
      merge();
    };
    /** Add the journal's records this store does not hold (a reload, another tab). */
    const merge = () => {
      let loaded: TransactionFlowRecord[] = [];
      try { loaded = persistence?.load() ?? []; } catch { /* Persistence cannot break wallet activity. */ }
      const added = loaded.filter(r => !records.some(item => item.id === r.id));
      if (!added.length && records !== EMPTY) return;
      records = bounded([...records, ...added]);
      listeners.forEach(listener => listener());
    };
    return {
      getSnapshot: () => records,
      getEpoch: () => epoch,
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      write: (record, expectedEpoch) => {
        if (expectedEpoch !== undefined && expectedEpoch !== epoch) return;
        restore();
        records = records.some(item => item.id === record.id)
          ? records.map(item => item.id === record.id ? record : item)
          : bounded([record, ...records]);
        try { persistence?.save(records); } catch { /* A quota/backend failure must never repeat a wallet write. */ }
        listeners.forEach(listener => listener());
      },
      restore,
      clear: (options) => {
        if (options?.includeUnresolved) {
          epoch++;
          records = EMPTY;
          try { persistence?.clear(); } catch { /* Best-effort persistence cleanup. */ }
        } else {
          // Open outcomes stay, in memory and in the journal, and their late
          // answers still apply.
          records = records.filter(unresolved);
          try { persistence?.save(records); } catch { /* Best-effort persistence cleanup. */ }
        }
        listeners.forEach(listener => listener());
      },
      watchJournal: () => persistence?.subscribe?.(() => merge()) ?? (() => {}),
    };
  }, [client, journal]);
  useEffect(() => { store.restore(); }, [store]);
  useEffect(() => store.watchJournal(), [store]);
  const value = useMemo(() => ({ store, session }), [store, session]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * Clear the activity in this provider and its optional journal (for example
 * at app sign-out). Submissions whose outcome is still open are kept unless
 * `{ includeUnresolved: true }` is passed.
 */
export function useClearRecentTransactions(): (options?: ClearRecentTransactionsOptions) => void {
  return useTransactionHistoryStore()?.clear ?? (() => {});
}

/** Current wallet/party/network only. A command id or local id is never treated as confirmation. */
export function useRecentTransactions(): readonly TransactionFlowRecord[] {
  const context = useContext(Context);
  const store = context?.store;
  const session = context?.session;
  const records = useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? getEmpty, getEmpty);
  return useMemo(() => session ? records.filter(record => record.walletId === String(session.walletId) &&
    record.partyId === String(session.partyId) && !detectNetworkMismatch(record.networkId, session.network)).slice(0, 20) : EMPTY,
  [records, session]);
}

/** Shorten a long ledger id (an update id is 68 characters) to its first 8 and last 6; short command ids stay whole. */
const shortId = (id: string) => id.length <= 24 ? id : `${id.slice(0, 8)}\u2026${id.slice(-6)}`;

/** "now", "5 min ago", "2 hr ago", "3 days ago" in the UI language; '' when unknown. */
function relativeTime(at: number | undefined, locale: string): string {
  if (typeof at !== 'number' || !Number.isFinite(at)) return '';
  const seconds = (at - Date.now()) / 1000;
  const abs = Math.abs(seconds);
  try {
    const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
    if (abs < 45) return format.format(0, 'second');
    if (abs < 3600) return format.format(Math.round(seconds / 60), 'minute');
    if (abs < 86400) return format.format(Math.round(seconds / 3600), 'hour');
    return format.format(Math.round(seconds / 86400), 'day');
  } catch {
    return '';
  }
}

/** Presentational recent activity; pass only ledger-verified records as confirmed. */
export function RecentTransactions({ transactions, limit = 5 }: {
  transactions: readonly TransactionFlowRecord[];
  limit?: number;
}) {
  const { t, locale, direction } = useLocale();
  const theme = useTheme();
  useStyles(BASE_STYLE_ID, BASE_CSS);
  if (!transactions.length) return null;
  const c = theme.colors;
  return <section lang={locale} dir={direction} aria-label={t('recentTransactions')}
    style={{ padding: '12px 16px', color: c.text, fontFamily: theme.fontFamily, fontSize: '12px' }}>
    <div style={{ fontWeight: 600, marginBottom: '8px' }}><bdi dir="auto">{t('recentTransactions')}</bdi></div>
    <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {transactions.slice(0, Math.max(1, Math.min(20, Math.floor(limit) || 5))).map(record => {
        const text = record.status === 'confirmed' ? t('txConfirmed') : record.status === 'awaitingApproval' ? t('awaitingApproval')
          : record.status === 'submitted' ? t('submitted') : record.status === 'rejected' ? t('txRejected')
          : record.status === 'failed' ? t('txFailed', { reason: record.error?.message ?? t('unknownError') }) : t('txUnknown');
        const identifier = record.updateId ?? record.receipt?.updateId ?? record.receipt?.commandId ?? record.receipt?.transactionHash;
        // A status dot: green confirmed, red rejected/failed, amber unknown, a
        // small spinner while the wallet or the ledger has not answered yet.
        const open = record.status === 'awaitingApproval' || record.status === 'submitted';
        const at = (record as { updatedAt?: number; createdAt?: number }).updatedAt ?? (record as { createdAt?: number }).createdAt;
        const when = relativeTime(at, locale);
        const dot = record.status === 'confirmed' ? c.success : record.status === 'unknown' ? c.warning
          : record.status === 'rejected' || record.status === 'failed' ? c.error : c.textSecondary;
        return <li key={record.id} data-status={record.status} style={{ display: 'flex', gap: '8px', padding: '6px 0', overflowWrap: 'anywhere' }}>
          {open
            ? <span className="pl-spin" aria-hidden="true" style={{ width: '8px', height: '8px', borderWidth: '1.5px', marginTop: '4px', color: dot }} />
            : <span aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', marginTop: '4px', flexShrink: 0, background: dot }} />}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div><bdi dir="auto">{text}</bdi></div>
            {identifier && <div dir="ltr" title={String(identifier)} style={{ marginTop: '3px', color: c.textSecondary,
              fontFamily: theme.fontFamilyMono ?? 'ui-monospace, monospace', fontSize: '11px' }}>{shortId(String(identifier))}</div>}
          </div>
          {when && <time className="pl-tx-time" dateTime={new Date(at as number).toISOString()}
            style={{ flexShrink: 0, color: c.textSecondary, fontSize: '11px', whiteSpace: 'nowrap', marginTop: '1px' }}>{when}</time>}
        </li>;
      })}
    </ol>
  </section>;
}
