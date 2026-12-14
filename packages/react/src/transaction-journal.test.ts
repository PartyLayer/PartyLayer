// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createTransactionJournal } from './transaction-journal';
import type { TransactionFlowRecord } from './use-transaction-flow';

const LEDGER_UPDATE = `1220${'ab'.repeat(32)}`;

const record = (id = 'local-ui-id'): TransactionFlowRecord => ({
  id, walletId: 'vala', partyId: 'alice', networkId: 'canton:da-devnet', status: 'submitted',
  createdAt: Date.now(), updatedAt: Date.now(), commandId: 'app-command', receipt: { submittedAt: 1, updateId: LEDGER_UPDATE },
  error: new Error('Do not store backend error details'),
});
function storage() {
  const values = new Map<string, string>();
  return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); }, removeItem: (k: string) => { values.delete(k); } };
}
describe('opt-in pending transaction journal', () => {
  it('persists only minimal pending metadata and restores every record as unknown', () => {
    const s = storage(); const journal = createTransactionJournal({ namespace: 'app:devnet', storage: s });
    journal.save([record(), { ...record('confirmed'), status: 'confirmed', updateId: 'verified-update' }]);
    const raw = [...s.values.values()][0];
    expect(raw).not.toMatch(/Do not store|signature|signedTx|confirmed|submittedAt|error/);
    expect(journal.load()).toEqual([{ id: 'local-ui-id', walletId: 'vala', partyId: 'alice', networkId: 'canton:da-devnet',
      createdAt: expect.any(Number), updatedAt: expect.any(Number), status: 'unknown', restored: true, commandId: 'app-command', receipt: { submittedAt: expect.any(Number), updateId: LEDGER_UPDATE } }]);
  });
  it('does not trust persisted terminal status, payloads or error messages', () => {
    const s = storage(); const j = createTransactionJournal({ namespace: 'a', storage: s }); j.save([record()]);
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    Object.assign(data.records[0], { status: 'confirmed', updateId: 'untrusted', signedTx: { commands: ['send'] }, error: 'secret' });
    s.setItem(key, JSON.stringify(data));
    expect(j.load()[0]).toMatchObject({ status: 'unknown', restored: true });
    expect(j.load()[0]).not.toHaveProperty('signedTx');
    expect(j.load()[0]).not.toHaveProperty('updateId');
    expect(j.load()[0]).not.toHaveProperty('error');
  });
  it.each(['bad-json', 'version', 'oversized'])('ignores %s storage without stopping the app', kind => {
    const s = storage(); const onError = vi.fn(); const j = createTransactionJournal({ namespace: 'a', storage: s, onError }); j.save([record()]);
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    if (kind === 'version') data.version = 2;
    s.setItem(key, kind === 'bad-json' ? '{' : kind === 'oversized' ? 'x'.repeat(512001) : JSON.stringify(data));
    expect(j.load()).toEqual([]); expect(onError).toHaveBeenCalledOnce();
  });
  it('drops only an expired record and keeps every pending record that is still valid', () => {
    const s = storage(); const onError = vi.fn(); const j = createTransactionJournal({ namespace: 'a', storage: s, onError });
    j.save([record('expired'), { ...record('recent'), commandId: 'recent-command', beginExclusive: 42 }]);
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    data.records[0].createdAt = Date.now() - 7 * 24 * 3600 * 1000 - 1000;
    s.setItem(key, JSON.stringify(data));
    expect(j.load()).toEqual([expect.objectContaining({ id: 'recent', status: 'unknown', restored: true, commandId: 'recent-command', beginExclusive: 42 })]);
    // Expiry is the journal's normal lifecycle, not a storage error.
    expect(onError).not.toHaveBeenCalled();
  });
  it('keeps a record dated in the future (the clock moved back), with its date clamped to now', () => {
    const s = storage(); const onError = vi.fn(); const j = createTransactionJournal({ namespace: 'a', storage: s, onError });
    j.save([record('skewed'), record('other')]);
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    data.records[0].createdAt = Date.now() + 100_000;
    s.setItem(key, JSON.stringify(data));
    const before = Date.now();
    const loaded = j.load();
    expect(loaded.map(r => r.id)).toEqual(['skewed', 'other']);
    expect(loaded[0].status).toBe('unknown');
    expect(loaded[0].createdAt).toBeGreaterThanOrEqual(before);
    expect(loaded[0].createdAt).toBeLessThanOrEqual(Date.now());
    expect(onError).not.toHaveBeenCalled();
  });
  it('skips an invalid or duplicate record, reports it, and keeps the valid ones', () => {
    const s = storage(); const onError = vi.fn(); const j = createTransactionJournal({ namespace: 'a', storage: s, onError });
    j.save([record('first'), record('second')]);
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    data.records.push({ ...data.records[0] });
    data.records.push({ ...data.records[1], id: 'bad', networkId: 'not-canton' });
    s.setItem(key, JSON.stringify(data));
    expect(j.load().map(r => r.id)).toEqual(['first', 'second']);
    expect(onError).toHaveBeenCalledOnce();
  });
  it('keeps the pre-submit ledger end, so a reload can still search after the submission', () => {
    const s = storage(); const j = createTransactionJournal({ namespace: 'a', storage: s });
    j.save([{ ...record(), beginExclusive: 4821 }]);
    expect(JSON.parse([...s.values.values()][0]).records[0].beginExclusive).toBe(4821);
    expect(j.load()[0]).toMatchObject({ status: 'unknown', restored: true, commandId: 'app-command', beginExclusive: 4821 });
  });
  it.each([-1, 1.5, '12', Number.MAX_SAFE_INTEGER + 1])('drops an unreadable beginExclusive (%s) but keeps the record', value => {
    const s = storage(); const onError = vi.fn(); const j = createTransactionJournal({ namespace: 'a', storage: s, onError }); j.save([record()]);
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    data.records[0].beginExclusive = value; s.setItem(key, JSON.stringify(data));
    const [restored] = j.load();
    expect(restored).toMatchObject({ id: 'local-ui-id', status: 'unknown' });
    expect(restored).not.toHaveProperty('beginExclusive');
    expect(onError).not.toHaveBeenCalled();
  });
  it('isolates application namespaces and supports deletion', () => {
    const s = storage(); const a = createTransactionJournal({ namespace: 'a', storage: s }); const b = createTransactionJournal({ namespace: 'b', storage: s });
    a.save([record()]); expect(b.load()).toEqual([]); a.clear(); expect(a.load()).toEqual([]);
    a.save([record()]); a.save([{ ...record(), status: 'confirmed' }]); expect(s.values.size).toBe(0);
  });
  it('does not let quota errors or observer failures change write outcomes', () => {
    const s = { getItem: () => { throw new Error('Denied'); }, setItem: () => { throw new Error('Quota'); }, removeItem: () => { throw new Error('Denied'); } };
    const j = createTransactionJournal({ namespace: 'a', storage: s, onError: () => { throw new Error('Observer failed'); } });
    expect(j.load()).toEqual([]); expect(() => j.save([record()])).not.toThrow(); expect(() => j.clear()).not.toThrow();
  });

  it('keeps another tab\'s pending record when this tab saves its own', () => {
    const s = storage();
    const tab1 = createTransactionJournal({ namespace: 'shared', storage: s });
    const tab2 = createTransactionJournal({ namespace: 'shared', storage: s });
    tab1.save([{ ...record('A'), status: 'unknown' }]);
    tab2.save([{ ...record('B'), status: 'unknown' }]);
    expect(tab1.load().map(r => r.id).sort()).toEqual(['A', 'B']);
    // A record this tab resolved is dropped; the other tab's stays.
    tab1.save([{ ...record('A'), status: 'confirmed' }]);
    expect(tab1.load().map(r => r.id)).toEqual(['B']);
  });
  it('keeps the records of a journal it could not load instead of overwriting them', () => {
    const s = storage(); const onError = vi.fn(); const j = createTransactionJournal({ namespace: 'a', storage: s, onError });
    const many = Array.from({ length: 101 }, (_, i) => ({ ...record(`old-${i}`), status: 'unknown' as const }));
    j.save(many.slice(0, 100));
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    data.records.push({ ...data.records[0], id: 'extra' });
    s.setItem(key, JSON.stringify(data));
    expect(j.load()).toEqual([]); // over the limit: refused as a whole
    j.save([{ ...record('new'), status: 'unknown' }]);
    expect(JSON.parse(s.values.get(key)!).records.map((r: { id: string }) => r.id)).toContain('old-0');
  });
  it('stores and restores only a Canton update id', () => {
    const s = storage(); const j = createTransactionJournal({ namespace: 'a', storage: s });
    j.save([{ ...record('uuid'), receipt: { submittedAt: 1, updateId: 'cmd-1' } }]);
    expect(j.load()[0].receipt).toBeUndefined();
    const [key, raw] = [...s.values][0]; const data = JSON.parse(raw);
    data.records[0].updateId = 'not-a-ledger-id';
    s.setItem(key, JSON.stringify(data));
    // The pending record stays; only the false update id is dropped.
    expect(j.load()).toHaveLength(1);
    expect(j.load()[0].receipt).toBeUndefined();
  });
  it('notifies a change made by another tab through the storage event', () => {
    const j = createTransactionJournal({ namespace: 'shared', storage: storage() });
    const onChange = vi.fn();
    const stop = j.subscribe!(onChange);
    window.dispatchEvent(new StorageEvent('storage', { key: 'partylayer:pending:v1:shared' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    expect(onChange).toHaveBeenCalledOnce();
    stop();
  });
});
