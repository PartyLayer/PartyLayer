/**
 * The wallet ledger reader never confirms without a Canton update id, never
 * gives up early on a capped completions page, and never reads a ledger error
 * body as data.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimitedError, type Session } from '@partylayer/core';
import { createWalletLedgerReader, type WalletLedgerClient } from './wallet-ledger-reader';
import { parseLedgerApiResponse } from './ledger-response';

const interfaceId = 'abc123:Splice.Api.Token.HoldingV1:Holding';
const options = { networkId: 'canton:da-devnet', holdingInterfaceId: interfaceId };
const UPDATE = `1220${'c3'.repeat(32)}`;
let session: Session | null;
const request = vi.fn();
const client: WalletLedgerClient = { getActiveSession: async () => session, asProvider: () => ({ request }) };
beforeEach(() => {
  session = { sessionId: 'session-1', walletId: 'vala', partyId: 'alice', network: 'devnet', capabilitiesSnapshot: ['ledgerApi'] } as Session;
  request.mockReset();
});

const completion = (commandId: string, offset: number | undefined, extra: Record<string, unknown> = {}) =>
  ({ completionResponse: { Completion: { value: { commandId, ...(offset !== undefined ? { offset } : {}), updateId: UPDATE, status: { code: 0, message: '' }, ...extra } } } });
const reference = (extra: Record<string, unknown> = {}) => ({
  walletId: 'vala', partyId: 'alice', networkId: options.networkId, commandId: 'cmd-1', ...extra,
});
/** Completions from `pages`, a ledger end, and the update-by-id answer. */
function route(pages: unknown[][], ledgerEnd: number, tx: Record<string, unknown> = { updateId: UPDATE, offset: 131, commandId: 'cmd-1', events: [] }) {
  let page = 0;
  request.mockImplementation(async ({ params }) => {
    if (params.resource === '/v2/state/ledger-end') return { offset: ledgerEnd };
    if (params.resource === '/v2/commands/completions') return pages[page++] ?? [];
    return { update: { Transaction: { value: tx } } };
  });
}

describe('C2: only a Canton update id proves a commit', () => {
  it.each(['cmd-1', '6f1c2d6e-8b1c-4a55-9a3e-0e3c4f5a6b7c'])('keeps a completion naming %s as its update id unknown', async (updateId) => {
    route([[completion('cmd-1', 5, { updateId })]], 5);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 10 }))
      .resolves.toEqual({ status: 'unknown', reason: 'The completion has no Canton update id' });
  });
});

describe('C4: a non-Canton update id is treated as absent', () => {
  it('searches the completions instead of throwing on update-by-id', async () => {
    route([[completion('cmd-1', 131)]], 131);
    await expect(createWalletLedgerReader(client, options).confirmTransaction({
      transaction: reference({ updateId: '6f1c2d6e-uuid', beginExclusive: 100 }),
    })).resolves.toEqual({ status: 'confirmed', updateId: UPDATE });
    expect(request.mock.calls.some(([args]) => args.params.body?.updateId === '6f1c2d6e-uuid')).toBe(false);
  });

  it('stays unknown, without throwing or reading, when there is no beginExclusive', async () => {
    const result = await createWalletLedgerReader(client, options).confirmTransaction({ transaction: reference({ updateId: 'abc' }) });
    expect(result).toMatchObject({ status: 'unknown', reason: expect.stringMatching(/not a Canton update id/) });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('C3: paging until the ledger end', () => {
  it('keeps reading past a page a proxy capped below the requested limit', async () => {
    const others = (from: number) => Array.from({ length: 50 }, (_, i) => completion('other', from + i));
    route([others(1), others(51), [...others(101).slice(0, 20), completion('cmd-1', 121)]], 200);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 100 }))
      .resolves.toMatchObject({ status: 'committed', updateId: UPDATE, offset: 121 });
  });

  it('stops at the ledger end with nothing found', async () => {
    route([[completion('other', 10)]], 10);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 100 }))
      .resolves.toEqual({ status: 'unknown', reason: 'No completion for this command yet' });
  });

  it('says so when the wallet returns completions without offsets', async () => {
    route([Array.from({ length: 100 }, () => completion('other', undefined))], 500);
    const result = await createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 100 });
    expect(result).toMatchObject({ status: 'unknown', reason: expect.stringMatching(/without offsets/) });
  });
});

describe('C3b: a ledger end that could not be read', () => {
  const failedRow = completion('cmd-1', 5, { submissionId: 's1', updateId: undefined, status: { code: 9, message: 'CONTRACT_NOT_ACTIVE' } });
  /** One short completions page holding a proven failure, and a ledger end read that throws `endError`. */
  function routeEndFailure(endError: unknown) {
    request.mockImplementation(async ({ params }) => {
      if (params.resource === '/v2/state/ledger-end') throw endError;
      if (params.resource === '/v2/commands/completions') return [failedRow];
      throw new Error(`unexpected ${params.resource}`);
    });
  }

  it('is unknown, never failed, when the ledger end read is rate limited', async () => {
    routeEndFailure(new RateLimitedError('Too many requests', undefined, { httpStatus: 429 }));
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 's1', limit: 100 }))
      .resolves.toEqual({ status: 'unknown', reason: 'The ledger end could not be read (rate limited), so later completions may not have been read' });
  });

  it('is unknown, never failed, when the ledger end read answers a server error (HTTP 503)', async () => {
    routeEndFailure(new Error('Ledger API request failed with HTTP 503'));
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 's1', limit: 100 }))
      .resolves.toMatchObject({ status: 'unknown' });
  });

  it('is unknown, never failed, when the ledger end read fails for another reason', async () => {
    routeEndFailure(new TypeError('Failed to fetch'));
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 's1', limit: 100 }))
      .resolves.toEqual({ status: 'unknown', reason: 'The ledger end could not be read, so later completions may not have been read' });
  });

  it.each([
    ['an HTTP 404', new Error('Ledger API request failed with HTTP 404')],
    ['method not found (-32601)', Object.assign(new Error('Method not found'), { code: -32601 })],
    ['an unsupported method (4200)', Object.assign(new Error('Unsupported method'), { code: 4200 })],
    ['a refused scope (4100)', Object.assign(new Error('Unauthorized'), { code: 4100 })],
    ['an invalid request (-32600)', Object.assign(new Error('Invalid request'), { code: -32600 })],
    ['an HTTP 403', new Error('Wallet ledgerApi failed with HTTP 403')],
  ])('keeps the short-page rule when the wallet does not serve the ledger end (%s)', async (_name, endError) => {
    routeEndFailure(endError);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 's1', limit: 100 }))
      .resolves.toEqual({ status: 'failed', reason: 'CONTRACT_NOT_ACTIVE', code: 9 });
  });
});

describe('C8: a commit of any submission of the command id wins', () => {
  it('reports committed when a later submission committed, whatever submission id was asked for', async () => {
    route([[
      completion('cmd-1', 5, { submissionId: 's1', updateId: undefined, status: { code: 9, message: 'CONTRACT_NOT_ACTIVE' } }),
      completion('cmd-1', 6, { submissionId: 's2' }),
    ]], 6);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 's1', limit: 10 }))
      .resolves.toMatchObject({ status: 'committed', updateId: UPDATE });
  });
});

describe('C9: confirmTransaction completions budget', () => {
  it('uses the configured page size, idle time and page limit', async () => {
    route([[completion('cmd-1', 131)]], 131);
    await createWalletLedgerReader(client, options).confirmTransaction({
      transaction: reference({ beginExclusive: 100 }), completions: { limit: 250, streamIdleTimeoutMs: 100, maxPages: 3 },
    });
    const call = request.mock.calls.find(([args]) => args.params.resource === '/v2/commands/completions')!;
    expect(call[0].params.query).toEqual({ limit: 250, stream_idle_timeout_ms: 100 });
  });

  it('refuses an invalid budget before reading', async () => {
    await expect(createWalletLedgerReader(client, options).confirmTransaction({
      transaction: reference({ beginExclusive: 100 }), completions: { maxPages: 0 },
    })).rejects.toThrow(/page limit/);
    expect(request).not.toHaveBeenCalled();
  });
});

describe('C10: an NDJSON completions body', () => {
  it('reads one completion per line', async () => {
    request.mockImplementation(async ({ params }) => params.resource === '/v2/commands/completions'
      ? { response: `${JSON.stringify(completion('other', 4))}\n${JSON.stringify(completion('cmd-1', 5))}\n` }
      : { offset: 5 });
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 10 }))
      .resolves.toMatchObject({ status: 'committed', offset: 5 });
  });

  it('still refuses NDJSON for other resources', () => {
    expect(() => parseLedgerApiResponse({ response: '{"a":1}\n{"b":2}' })).toThrow(/not JSON/);
  });
});

describe('C11: holdings snapshot rows', () => {
  const holding = { contractEntry: { JsActiveContract: { createdEvent: {
    contractId: 'holding-1', interfaceViews: [{ interfaceId, viewStatus: { code: 0 }, viewValue: {
      owner: 'alice', instrumentId: { admin: 'issuer', id: 'USD' }, amount: '1.0',
      lock: null, meta: { values: {} },
    } }],
  } } } };
  const snapshot = (rows: unknown[]) => request.mockImplementation(async ({ params }) =>
    params.resource === '/v2/state/ledger-end' ? { offset: 9 } : rows);

  it('skips an empty element', async () => {
    snapshot([holding, { contractEntry: { JsEmpty: {} } }]);
    const result = await createWalletLedgerReader(client, options).readHoldings();
    expect(result.holdings).toHaveLength(1);
  });

  it('fails a snapshot with a holding in flight with a retryable reason, never a lower balance', async () => {
    snapshot([holding, { contractEntry: { JsIncompleteUnassigned: { value: {} } } }]);
    await expect(createWalletLedgerReader(client, options).readHoldings())
      .rejects.toMatchObject({ reason: 'reassignment_in_flight', message: expect.stringMatching(/again shortly/) });
  });
});
