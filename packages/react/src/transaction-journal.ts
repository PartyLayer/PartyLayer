import { isCantonUpdateId } from '@partylayer/core';
import type { TransactionFlowRecord } from './use-transaction-flow';

export interface TransactionJournalOptions {
  /** Explicit app/environment namespace; never share it between unrelated apps. */
  namespace: string;
  /** Opt-in storage. For example localStorage, supplied by the app after hydration. */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Storage failure must not repeat or reject an already submitted wallet write. */
  onError?(error: Error): void;
}

const LIMIT = 100;
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const identifier = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 2048 && !/\p{Cc}/u.test(v);
const offset = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const pending = (r: TransactionFlowRecord) => ['awaitingApproval', 'submitted', 'unknown'].includes(r.status);

/** Versioned minimal metadata only: no transaction payload, signature, error text or credentials. */
export function createTransactionJournal(options: TransactionJournalOptions): TransactionJournal {
  if (!/^[a-zA-Z0-9._:-]{1,100}$/.test(options.namespace)) throw new Error('Invalid transaction journal namespace');
  const key = `partylayer:pending:v1:${options.namespace}`;
  const report = (reason: unknown) => {
    try { options.onError?.(reason instanceof Error ? reason : new Error(String(reason))); } catch { /* Observers cannot change a ledger write outcome. */ }
  };
  /** The records stored now, each checked on its own; `invalid` counts the rest. */
  const read = (strict: boolean): { records: Record<string, unknown>[]; invalid: number } => {
    const raw = options.storage.getItem(key);
    if (!raw) return { records: [], invalid: 0 };
    if (strict && raw.length > 512_000) throw new Error('Transaction journal is too large');
    const data = JSON.parse(raw);
    if (!data || data.version !== 1 || !Array.isArray(data.records) || (strict && data.records.length > LIMIT)) {
      throw new Error('Invalid transaction journal');
    }
    const seen = new Set<string>();
    const records: Record<string, unknown>[] = [];
    let invalid = 0;
    for (const r of data.records as Record<string, unknown>[]) {
      if (!r || typeof r !== 'object' || !['id', 'walletId', 'partyId', 'networkId'].every(k => identifier(r[k])) ||
        !/^canton:[a-zA-Z0-9_-]+$/.test(String(r.networkId)) || !Number.isSafeInteger(r.createdAt) ||
        seen.has(r.id as string) || (r.commandId !== undefined && !identifier(r.commandId))) { invalid++; continue; }
      // Only a Canton update id (1220 multihash) is ever kept as one; anything
      // else is dropped, never the pending record that carries it.
      if (r.updateId !== undefined && !isCantonUpdateId(r.updateId)) {
        const rest = { ...r };
        delete rest.updateId;
        records.push(rest);
        seen.add(r.id as string);
        continue;
      }
      seen.add(r.id as string);
      records.push(r);
    }
    return { records, invalid };
  };
  return {
    load(): TransactionFlowRecord[] {
      try {
        const { records, invalid } = read(true);
        const now = Date.now();
        const restored: TransactionFlowRecord[] = [];
        // Each record stands alone: one expired, skewed or damaged record must
        // never drop the others, which may still be pending (possibly
        // committed) submissions that block a resend.
        for (const r of records) {
          // Expiry is the journal's normal lifecycle, not a storage error.
          if ((r.createdAt as number) < now - MAX_AGE) continue;
          // A date in the future means the device clock moved back since the
          // write. The submission may still be pending: keep it, dated now.
          const createdAt = Math.min(r.createdAt as number, now);
          restored.push({
            id: r.id as string, walletId: r.walletId as string, partyId: r.partyId as string, networkId: r.networkId as string,
            createdAt, updatedAt: now, status: 'unknown', restored: true,
            ...(r.commandId ? { commandId: r.commandId as string } : {}),
            // An unreadable offset only loses the search floor, never the record.
            ...(offset(r.beginExclusive) ? { beginExclusive: r.beginExclusive } : {}),
            ...(isCantonUpdateId(r.updateId) ? { receipt: { submittedAt: createdAt, updateId: r.updateId } } : {}),
          });
        }
        if (invalid) report(new Error(`Skipped ${invalid} invalid transaction journal record(s)`));
        return restored;
      } catch (reason) { report(reason); return []; }
    },
    save(records: readonly TransactionFlowRecord[]): void {
      try {
        const now = Date.now();
        const minimal: Record<string, unknown>[] = records.filter(r => pending(r) && r.createdAt >= now - MAX_AGE).map(r => ({
          id: r.id, walletId: r.walletId, partyId: r.partyId, networkId: r.networkId, createdAt: r.createdAt,
          ...(r.commandId ? { commandId: r.commandId } : {}),
          ...(offset(r.beginExclusive) ? { beginExclusive: r.beginExclusive } : {}),
          ...(isCantonUpdateId(r.receipt?.updateId) ? { updateId: r.receipt.updateId } : {}),
        }));
        // Another tab, or a load that failed here, may have stored pending
        // records this list does not hold. Keep every one this list does not
        // know: an unknown outcome is never erased by a save that never saw it.
        const known = new Set(records.map(r => r.id));
        let stored: Record<string, unknown>[] = [];
        try { stored = read(false).records; } catch { /* Unreadable: nothing to keep. */ }
        for (const r of stored) {
          if (!known.has(r.id as string) && (r.createdAt as number) >= now - MAX_AGE) minimal.push(r);
        }
        const kept = minimal.slice(0, LIMIT);
        if (minimal.length > LIMIT) report(new Error(`Transaction journal kept the newest ${LIMIT} of ${minimal.length} pending records`));
        if (kept.length) options.storage.setItem(key, JSON.stringify({ version: 1, records: kept }));
        else options.storage.removeItem(key);
      } catch (reason) { report(reason); }
    },
    subscribe(onChange: () => void): () => void {
      // Another tab's save. Only the browser's own storage raises the event.
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
      const listener = (event: StorageEvent) => { if (event.key === key || event.key === null) onChange(); };
      window.addEventListener('storage', listener);
      return () => window.removeEventListener('storage', listener);
    },
    clear(): void { try { options.storage.removeItem(key); } catch (reason) { report(reason); } },
  };
}

/** Optional persistence backend consumed by PartyLayerKit/PartyLayerProvider. */
export interface TransactionJournal {
  load(): TransactionFlowRecord[];
  save(records: readonly TransactionFlowRecord[]): void;
  clear(): void;
  /**
   * Optional: call `onChange` when the stored records change outside this
   * page (another tab). The provider then merges the records it does not hold.
   */
  subscribe?(onChange: () => void): () => void;
}
