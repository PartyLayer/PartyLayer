import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@partylayer/core';
import { InflightLedgerReads, isLedgerRead, ledgerReadKey } from './ledger-read-coalescing';

const session = (over: Partial<Record<keyof Session, unknown>> = {}) =>
  ({ sessionId: 's1', walletId: 'loop', partyId: 'alice::ns', network: 'mainnet', ...over }) as unknown as Session;
const activeContracts = (offset: number) => ({ requestMethod: 'POST', resource: '/v2/state/active-contracts', body: { activeAtOffset: offset, eventFormat: { verbose: false, filtersByParty: {} } } });

describe('isLedgerRead', () => {
  it.each([
    ['GET', '/v2/state/ledger-end'], ['get', '/v2/version'], ['GET', '/v2/parties?party=x'],
    ['POST', '/v2/state/active-contracts'], ['post', '/v2/state/active-contracts/'], ['POST', '/v2/commands/completions'],
    ['POST', '/v2/updates/update-by-id'],
  ])('%s %s is a read', (requestMethod, resource) => {
    expect(isLedgerRead({ requestMethod, resource })).toBe(true);
  });

  it.each([
    ['POST', '/v2/commands/submit-and-wait'], ['POST', '/v2/commands/submit'], ['POST', '/v2/interactive-submission/prepare'],
    ['POST', '/v2/parties'], ['PUT', '/v2/users/u'], ['DELETE', '/v2/users/u'], ['PATCH', '/v2/users/u'],
    ['POST', '/v2/state/active-contracts-extra'],
  ])('%s %s is never shared', (requestMethod, resource) => {
    expect(isLedgerRead({ requestMethod, resource })).toBe(false);
  });

  it('refuses a request without a method or resource', () => {
    expect(isLedgerRead({ resource: '/v2/state/ledger-end' })).toBe(false);
    expect(isLedgerRead({ requestMethod: 'GET' })).toBe(false);
  });
});

describe('ledgerReadKey', () => {
  it('is the same for the same read, whatever the verb case or object key order', () => {
    const a = ledgerReadKey(session(), { requestMethod: 'POST', resource: '/v2/state/active-contracts', body: { b: 1, a: { y: 2, x: 1 } } });
    const b = ledgerReadKey(session(), { requestMethod: 'post', resource: '/v2/state/active-contracts', body: { a: { x: 1, y: 2 }, b: 1 } });
    expect(a).toBeDefined();
    expect(a).toBe(b);
  });

  it('differs for a different body, query, path or resource', () => {
    const keys = [
      ledgerReadKey(session(), activeContracts(1)),
      ledgerReadKey(session(), activeContracts(2)),
      ledgerReadKey(session(), { ...activeContracts(1), query: { limit: 10 } }),
      ledgerReadKey(session(), { ...activeContracts(1), path: { p: 1 } }),
      ledgerReadKey(session(), { requestMethod: 'GET', resource: '/v2/state/ledger-end' }),
      ledgerReadKey(session(), { requestMethod: 'GET', resource: '/v2/version' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('differs for another session, wallet, party or network', () => {
    const read = { requestMethod: 'GET', resource: '/v2/state/ledger-end' };
    const keys = [
      ledgerReadKey(session(), read),
      ledgerReadKey(session({ sessionId: 's2' }), read),
      ledgerReadKey(session({ walletId: 'console' }), read),
      ledgerReadKey(session({ partyId: 'bob::ns' }), read),
      ledgerReadKey(session({ network: 'devnet' }), read),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is the same for the same network named two ways', () => {
    const read = { requestMethod: 'GET', resource: '/v2/state/ledger-end' };
    expect(ledgerReadKey(session({ network: 'devnet' }), read)).toBe(ledgerReadKey(session({ network: 'canton:da-devnet' }), read));
  });

  it('is undefined for a write', () => {
    expect(ledgerReadKey(session(), { requestMethod: 'POST', resource: '/v2/commands/submit-and-wait', body: {} })).toBeUndefined();
  });
});

describe('InflightLedgerReads', () => {
  it('shares one in-flight call between identical keys and drops it once settled', async () => {
    const reads = new InflightLedgerReads();
    let resolve!: (value: { response: string }) => void;
    const send = vi.fn(() => new Promise<{ response: string }>((r) => { resolve = r; }));
    const all = [reads.run('k', send), reads.run('k', send), reads.run('k', send)];
    expect(send).toHaveBeenCalledTimes(1);
    expect(reads.size).toBe(1);
    resolve({ response: 'x' });
    const answers = await Promise.all(all);
    expect(answers).toEqual([{ response: 'x' }, { response: 'x' }, { response: 'x' }]);
    // Each caller has its own copy.
    answers[0].response = 'changed';
    expect(answers[1].response).toBe('x');
    expect(reads.size).toBe(0);
    // No caching: a later read sends again.
    const later = reads.run('k', async () => ({ response: 'y' }));
    await expect(later).resolves.toEqual({ response: 'y' });
  });

  it('never shares an undefined key', async () => {
    const reads = new InflightLedgerReads();
    const send = vi.fn(async () => 1);
    await Promise.all([reads.run(undefined, send), reads.run(undefined, send)]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('rejects every joined caller with the one failure, then forgets it', async () => {
    const reads = new InflightLedgerReads();
    const failure = new Error('limit');
    const send = vi.fn(async () => { throw failure; });
    const results = await Promise.allSettled([reads.run('k', send), reads.run('k', send)]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(results.every((r) => r.status === 'rejected' && r.reason === failure)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(reads.size).toBe(0);
  });

  it('turns a send that throws synchronously into a rejection, and keeps no entry', async () => {
    const reads = new InflightLedgerReads();
    await expect(reads.run('k', () => { throw new Error('sync'); })).rejects.toThrow('sync');
    expect(reads.size).toBe(0);
  });
});

describe('isLedgerRead on adversarial input', () => {
  it('reads a resource of many slashes in linear time', () => {
    const resource = `/v2/state/active-contracts${'/'.repeat(200_000)}x`;
    const started = Date.now();
    expect(isLedgerRead({ requestMethod: 'POST', resource })).toBe(false);
    expect(isLedgerRead({ requestMethod: 'POST', resource: `/v2/state/active-contracts${'/'.repeat(200_000)}` })).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
