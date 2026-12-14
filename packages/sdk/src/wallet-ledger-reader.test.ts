import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@partylayer/core';
import { createApplicationLedgerReader } from './application-ledger-reader';
import { createWalletLedgerReader, type WalletLedgerClient, type WalletLedgerReaderOptions } from './wallet-ledger-reader';

const interfaceId = 'abc123:Splice.Api.Token.HoldingV1:Holding';
const options = { networkId: 'canton:da-devnet', holdingInterfaceId: interfaceId };
let session: Session | null;
const request = vi.fn();
const client: WalletLedgerClient = {
  getActiveSession: async () => session,
  asProvider: () => ({ request }),
};
const row = () => ({ contractEntry: { JsActiveContract: { createdEvent: {
  contractId: 'holding-1', interfaceViews: [{ interfaceId, viewStatus: { code: 0 }, viewValue: {
    owner: 'alice', instrumentId: { admin: 'issuer', id: 'USD' }, amount: '999999999999999999.1234567890',
    lock: { holders: ['escrow'], expiresAt: null, expiresAfter: null, context: null }, meta: { values: { name: 'Dollar' } },
  } }],
} } } });
beforeEach(() => {
  session = { sessionId: 'session-1', walletId: 'vala', partyId: 'alice', network: 'devnet', capabilitiesSnapshot: ['ledgerApi'] } as Session;
  request.mockReset().mockImplementation(async ({ params }) => params.resource === '/v2/state/ledger-end' ? { offset: 123 } : [row()]);
});

describe('authorized wallet Ledger API v2 reads', () => {
  it('reads explicitly configured V2 owned accounts and excludes provider-only/admin visibility', async () => {
    const v2Id = 'v2pkg:Splice.Api.Token.HoldingV2:Holding';
    const v2Query = '#splice-token-v2:Splice.Api.Token.HoldingV2:Holding';
    const accounts = [{ owner: 'alice', provider: 'custodian', id: 'managed-1' },
      { owner: 'bob', provider: 'alice', id: 'provider-only' }, { owner: null, provider: 'alice', id: 'mint' }];
    request.mockImplementation(async ({ params }) => params.resource.endsWith('ledger-end') ? { offset: 123 } : accounts.map((account, i) => {
      const r = row(); const created = r.contractEntry.JsActiveContract.createdEvent;
      return { contractEntry: { JsActiveContract: { createdEvent: { ...created, contractId: `v2-${i}`,
        interfaceViews: [{ interfaceId: v2Id, viewStatus: { code: 0 }, viewValue: { ...created.interfaceViews[0].viewValue, owner: undefined, account } }] } } } };
    }));
    const result = await createWalletLedgerReader(client, {
      ...options, holdingV2InterfaceId: v2Id, holdingV2QueryInterfaceId: v2Query,
    }).readHoldingsV2();
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0].holding.account).toEqual(accounts[0]);
    expect(request.mock.calls[1][0].params.body.eventFormat.filtersByParty.alice.cumulative[0].identifierFilter)
      .toEqual({ InterfaceFilter: { value: { interfaceId: v2Query, includeInterfaceView: true } } });
  });
  it('reads wallet envelopes that carry transport metadata beside the body', async () => {
    request.mockImplementation(async ({ params }) => params.resource === '/v2/state/ledger-end'
      ? { response: JSON.stringify({ offset: '123' }), status: 200 }
      : { response: JSON.stringify([row()]), status: 200, headers: {} });
    const result = await createWalletLedgerReader(client, options).readHoldings();
    expect(result).toMatchObject({ offset: 123 });
    expect(result.holdings).toHaveLength(1);
  });
  it('never falls back from a missing V2 interface to the configured V1 interface', async () => {
    await expect(createWalletLedgerReader(client, options).readHoldingsV2()).rejects.toThrow(/version-specific/);
    expect(request).not.toHaveBeenCalled();
  });
  it('uses exact party/interface filters and retains decimal precision and locks', async () => {
    const result = await createWalletLedgerReader(client, options).readHoldings();
    expect(result).toMatchObject({ partyId: 'alice', networkId: options.networkId, offset: 123 });
    expect(result.holdings[0].holding).toMatchObject({ amount: '999999999999999999.1234567890', lock: { holders: ['escrow'] }, meta: { name: 'Dollar' } });
    expect(request.mock.calls[1][0]).toEqual({ method: 'ledgerApi', params: { requestMethod: 'post', resource: '/v2/state/active-contracts', query: { limit: 1000 }, body: {
      activeAtOffset: 123, eventFormat: { filtersByParty: { alice: { cumulative: [{ identifierFilter: { InterfaceFilter: { value: { interfaceId, includeInterfaceView: true } } } }] } }, verbose: false },
    } } });
    expect(request.mock.calls.every(([args]) => !/commands|prepare|execute/.test(args.params.resource))).toBe(true);
    expect(request.mock.calls[0][0].params.query).toBeUndefined();
  });

  it('queries a V1 #package selector and validates only the exact holding interface response', async () => {
    const queryId = '#splice-token-v1:Splice.Api.Token.HoldingV1:Holding';
    const reader = createWalletLedgerReader(client, { ...options, holdingQueryInterfaceId: queryId });
    expect((await reader.readHoldings()).holdings).toHaveLength(1);
    expect(request.mock.calls[1][0].params.body.eventFormat.filtersByParty.alice.cumulative[0].identifierFilter)
      .toEqual({ InterfaceFilter: { value: { interfaceId: queryId, includeInterfaceView: true } } });

    const unpinned = row();
    unpinned.contractEntry.JsActiveContract.createdEvent.interfaceViews[0].interfaceId = queryId;
    request.mockResolvedValueOnce({ offset: 123 }).mockResolvedValueOnce([unpinned]);
    await expect(reader.readHoldings()).rejects.toThrow(/missing or ambiguous holding interface view/i);
    unpinned.contractEntry.JsActiveContract.createdEvent.interfaceViews[0].interfaceId =
      'unapproved-package:Splice.Api.Token.HoldingV1:Holding';
    request.mockResolvedValueOnce({ offset: 123 }).mockResolvedValueOnce([unpinned]);
    await expect(reader.readHoldings()).rejects.toThrow(/missing or ambiguous holding interface view/i);
  });

  it.each([
    { holdingQueryInterfaceId: '#splice-token:Splice.Api.Token.HoldingV1:Holding', holdingInterfaceId: undefined },
    { holdingQueryInterfaceId: 'abc123:Splice.Api.Token.HoldingV1:Holding' },
    { holdingQueryInterfaceId: '#splice-token:Splice.Api.Token.HoldingV2:Holding' },
    { holdingV2QueryInterfaceId: '#splice-token:Splice.Api.Token.HoldingV2:Holding' },
  ])('rejects a holding query selector without its exact version-specific pin %j', overrides => {
    expect(() => createWalletLedgerReader(client, { ...options, ...overrides })).toThrow(/selector/i);
    expect(request).not.toHaveBeenCalled();
  });

  it('does not change the exact interface request contract for application ledger reads', () => {
    expect(() => createApplicationLedgerReader(client, {
      ...options, endpoint: '/api/ledger', sourceId: 'app-ledger',
      holdingQueryInterfaceId: '#splice-token:Splice.Api.Token.HoldingV1:Holding',
    })).toThrow(/only supported for wallet reads/i);
  });

  it('supports the existing compatibility response envelope', async () => {
    request.mockImplementation(async ({ params }) => ({ response: JSON.stringify(params.resource.endsWith('ledger-end') ? { offset: 0 } : []) }));
    expect((await createWalletLedgerReader(client, options).readHoldings()).holdings).toEqual([]);
  });

  it('reads common wallet response shapes while preserving the modern ACS request', async () => {
    session!.network = 'canton:devnet' as Session['network'];
    const { interfaceViews, ...created } = row().contractEntry.JsActiveContract.createdEvent;
    request.mockResolvedValueOnce({ response: JSON.stringify({ result: { ledgerEnd: { offset: '123' } } }) });
    request.mockResolvedValueOnce({ body: { response: JSON.stringify([
      { created_event: { ...created, interface_views: interfaceViews } },
    ]) } });
    const result = await createWalletLedgerReader(client, options).readHoldings();
    expect(result.offset).toBe(123);
    expect(result.holdings).toHaveLength(1);
    expect(request.mock.calls[1][0].params.body).toMatchObject({
      activeAtOffset: 123,
      eventFormat: { verbose: false },
    });
    expect(request.mock.calls[1][0].params.body).not.toHaveProperty('filter');
  });

  it('accepts ordinary ACS stream cursor tokens and a complete wallet envelope', async () => {
    request.mockResolvedValueOnce({ offset: 123 });
    request.mockResolvedValueOnce({ activeContracts: [{ ...row(), streamContinuationToken: 'cursor-position' }], nextPageToken: '' });
    const result = await createWalletLedgerReader(client, { ...options, maxContracts: 5 }).readHoldings();
    expect(result.holdings.map(holding => holding.cid)).toEqual(['holding-1']);
    expect(request.mock.calls[1][0].params.query).toEqual({ limit: 5 });
  });

  it.each([{ nextPageToken: 'next-page' }, { complete: false }, { truncated: true }, { hasMore: true }])(
    'rejects an explicitly incomplete wallet holding snapshot %j', async marker => {
      request.mockResolvedValueOnce({ offset: 123 });
      request.mockResolvedValueOnce({ activeContracts: [row()], ...marker });
      await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/incomplete/i);
      expect(request).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    { Offset: '9007199254740993' },
    { offset: 123, ledgerEnd: { offset: '124' } },
  ])('rejects invalid or conflicting wallet offsets %j', async offset => {
    request.mockResolvedValueOnce(offset);
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/offset/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not let an alternate created event hide an incomplete reassignment', async () => {
    request.mockResolvedValueOnce({ Offset: '123' });
    request.mockResolvedValueOnce([{
      createdEvent: row().contractEntry.JsActiveContract.createdEvent,
      contractEntry: { JsIncompleteAssigned: {} },
    }]);
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/reassignment/);
  });

  it.each(['disconnected', 'wrong-network', 'mismatch'])('blocks %s before calling the wallet ledger', async kind => {
    if (kind === 'disconnected') session = null;
    else if (kind === 'wrong-network') session!.network = 'mainnet' as Session['network'];
    else session!.networkMismatch = true;
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('uses the observed native provider for an unlisted wallet without inventing a ledger capability', async () => {
    session!.capabilitiesSnapshot = [];
    request.mockResolvedValueOnce({ provider: { id: 'new-cip0103-wallet' }, connection: { isConnected: true } });
    request.mockResolvedValueOnce({ partyId: 'alice' });
    expect((await createWalletLedgerReader(client, options).readHoldings()).holdings).toHaveLength(1);
    expect(request.mock.calls[0][0]).toEqual({ method: 'status' });
    expect(session!.capabilitiesSnapshot).toEqual([]);
  });

  it('rejects an unlisted native provider reporting a different network before querying its ledger', async () => {
    session!.capabilitiesSnapshot = [];
    request.mockResolvedValueOnce({
      provider: { id: 'new-cip0103-wallet' }, connection: { isConnected: true }, network: { networkId: 'canton:mainnet' },
    });
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/different network/);
    expect(request.mock.calls.map(([call]) => call.method)).toEqual(['status']);
  });

  it('re-checks a session whose network was assumed, and refuses a read the wallet now places elsewhere', async () => {
    session!.networkReported = false;
    request.mockResolvedValueOnce({ connection: { isConnected: true }, network: { networkId: 'canton:mainnet' } });
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/different network/);
    expect(request.mock.calls.map(([call]) => call.method)).toEqual(['status']);
  });

  it('still reads a session whose network was assumed when the wallet still names none', async () => {
    session!.networkReported = false;
    request.mockResolvedValueOnce({ connection: { isConnected: true }, network: { networkId: 'canton:unknown' } });
    expect((await createWalletLedgerReader(client, options).readHoldings()).holdings).toHaveLength(1);
  });

  it('rejects a changed primary account before reading through an unlisted provider', async () => {
    session!.capabilitiesSnapshot = [];
    request.mockResolvedValueOnce({ provider: { id: 'new-cip0103-wallet' }, connection: { isConnected: true } });
    request.mockResolvedValueOnce({ partyId: 'bob' });
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/different account/);
    expect(request.mock.calls.map(([call]) => call.method)).toEqual(['status', 'getPrimaryAccount']);
  });

  it('does not probe ledger endpoints through the compatibility status projection', async () => {
    session!.capabilitiesSnapshot = [];
    request.mockResolvedValueOnce({ provider: { id: 'partylayer' }, connection: { isConnected: true } });
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/does not expose ledgerApi/);
    expect(request.mock.calls.map(([call]) => call.method)).toEqual(['status']);
  });

  it.each(['owner', 'interface', 'status', 'amount', 'duplicate', 'reassignment', 'limit'])('rejects an unsafe %s snapshot instead of returning zero', async kind => {
    const r = row(); const v = r.contractEntry.JsActiveContract.createdEvent.interfaceViews[0];
    if (kind === 'owner') v.viewValue.owner = 'bob';
    if (kind === 'interface') v.interfaceId = 'unrequested-interface';
    if (kind === 'status') v.viewStatus.code = 13;
    if (kind === 'amount') v.viewValue.amount = '1e9';
    const rows = kind === 'duplicate' ? [r, r] : kind === 'reassignment' ? [{ contractEntry: { JsIncompleteAssigned: {} } }] : [r];
    request.mockImplementation(async ({ params }) => params.resource.endsWith('ledger-end') ? { offset: 123 } : rows);
    await expect(createWalletLedgerReader(client, { ...options, maxContracts: kind === 'limit' ? 1 : 1000 }).readHoldings()).rejects.toThrow();
  });

  it('rejects unsafe int64 offsets without querying a rounded snapshot', async () => {
    request.mockResolvedValue({ offset: Number.MAX_SAFE_INTEGER + 1 });
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/offset/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('discards reads after a disconnect/reconnect even with the same account', async () => {
    request.mockImplementation(async () => { session = { ...session!, sessionId: 'session-2' as Session['sessionId'] }; return { offset: 123 }; });
    await expect(createWalletLedgerReader(client, options).readHoldings()).rejects.toThrow(/changed/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('honors cancellation and a timeout even if the provider never responds', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(createWalletLedgerReader(client, options).readHoldings(controller.signal)).rejects.toThrow(/cancelled/);
    expect(request).not.toHaveBeenCalled();
    request.mockImplementation(() => new Promise(() => {}));
    await expect(createWalletLedgerReader(client, { ...options, timeoutMs: 10 }).readHoldings()).rejects.toThrow(/timed out/);
  });

  const transaction = () => ({ walletId: 'vala', partyId: 'alice', networkId: options.networkId, commandId: 'original-command', receipt: { submittedAt: 1, updateId: 'update-1' } });
  it('confirms only a ledger transaction correlated with the original app command', async () => {
    request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', commandId: 'original-command', events: [] } } } });
    const result = await createWalletLedgerReader(client, options).confirmTransaction({ transaction: transaction() });
    expect(result).toEqual({ status: 'confirmed', updateId: 'update-1' });
    expect(request.mock.calls[0][0].params).toMatchObject({
      resource: '/v2/updates/update-by-id', body: { updateId: 'update-1', updateFormat: { includeTransactions: {
        eventFormat: { filtersByParty: { alice: {} }, verbose: false }, transactionShape: 'TRANSACTION_SHAPE_ACS_DELTA',
      } } },
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([
    [{ interfaceId: '#asset-package:Token.V1:TransferFactory' }, {
      InterfaceFilter: { value: { interfaceId: '#asset-package:Token.V1:TransferFactory', includeInterfaceView: false } },
    }],
    [{ templateId: 'abc123:Token.V1:Transfer' }, {
      TemplateFilter: { value: { templateId: 'abc123:Token.V1:Transfer', includeCreatedEventBlob: false } },
    }],
  ] as const)('requests scoped ledger effects for the named filter %j', async (transactionFilter, identifierFilter) => {
    request.mockResolvedValue({ update: { Transaction: { value: {
      updateId: 'update-1', commandId: 'original-command', events: [{ ExercisedEvent: { contractId: 'transfer' } }],
    } } } });
    const reader = createWalletLedgerReader(client, { ...options, transactionFilter });
    await expect(reader.confirmTransaction({ transaction: transaction() })).resolves.toEqual({ status: 'confirmed', updateId: 'update-1' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ method: 'ledgerApi', params: { requestMethod: 'post',
      resource: '/v2/updates/update-by-id', body: { updateId: 'update-1', updateFormat: { includeTransactions: {
        eventFormat: { filtersByParty: { alice: { cumulative: [{ identifierFilter }] } }, verbose: false },
        transactionShape: 'TRANSACTION_SHAPE_LEDGER_EFFECTS',
      } } },
    } });
  });

  it.each([
    { commandId: 'original-command', events: [] },
    { commandId: 'rewritten-command', events: [{ ExercisedEvent: { contractId: 'transfer' } }] },
    { events: [{ ExercisedEvent: { contractId: 'transfer' } }] },
  ])('does not treat scoped effects as proof without events and matching command %j', async result => {
    request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', ...result } } } });
    const reader = createWalletLedgerReader(client, { ...options, transactionFilter: { templateId: 'abc123:Token.V1:Transfer' } });
    expect((await reader.confirmTransaction({ transaction: transaction() })).status).toBe('unknown');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    {},
    { templateId: 'abc123:Foo:Bar', interfaceId: 'abc123:Foo:Bar' },
    { interfaceId: 'Foo:Bar' },
    { templateId: '#demo:Foo:*' },
  ])('rejects an invalid or ambiguous named filter %j before reading', transactionFilter => {
    expect(() => createWalletLedgerReader(client, {
      ...options, transactionFilter: transactionFilter as WalletLedgerReaderOptions['transactionFilter'],
    })).toThrow(/filter/i);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['different-command', 'missing-command', 'different-update'])('does not confirm %s', async kind => {
    request.mockResolvedValue({ update: { Transaction: { value: { updateId: kind === 'different-update' ? 'other-update' : 'update-1', commandId: kind === 'missing-command' ? '' : 'unrelated', events: [] } } } });
    expect((await createWalletLedgerReader(client, options).confirmTransaction({ transaction: transaction() })).status).toBe('unknown');
  });
  it('does not treat an uncorrelated receipt as confirmation', async () => {
    expect((await createWalletLedgerReader(client, options).confirmTransaction({ transaction: { ...transaction(), commandId: undefined } })).status).toBe('unknown');
    expect(request).not.toHaveBeenCalled();
  });
  it('never reads another account or network to confirm an update', async () => {
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: { ...transaction(), partyId: 'bob' } })).rejects.toThrow(/belong/);
    expect(request).not.toHaveBeenCalled();
  });

  describe('wallets that commit under their own command id', () => {
    const transfer = { ExercisedEvent: { contractId: 'transfer', choice: 'TransferFactory_Transfer', choiceArgument: { receiver: 'bob', amount: '5.0' } } };
    const reviewed = (tx: { events: unknown[] }) => tx.events.some((event) => {
      const exercised = (event as { ExercisedEvent?: { choiceArgument?: { receiver?: string; amount?: string } } }).ExercisedEvent;
      return exercised?.choiceArgument?.receiver === 'bob' && exercised.choiceArgument.amount === '5.0';
    });

    it.each([
      ['a rewritten command id', { commandId: 'walley-command' }],
      ['a hidden command id', {}],
    ])('confirms %s only when the app event check matches the reviewed inputs', async (_name, command) => {
      request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', offset: 50, ...command, events: [transfer] } } } });
      const reader = createWalletLedgerReader(client, options);
      const rewritten = { ...transaction(), beginExclusive: 40, receipt: { submittedAt: 1, updateId: 'update-1', commandId: 'walley-command' } };
      await expect(reader.confirmTransaction({ transaction: rewritten, verifyEvents: reviewed }))
        .resolves.toEqual({ status: 'confirmed', updateId: 'update-1', correlatedBy: 'events' });
      await expect(reader.confirmTransaction({ transaction: rewritten, verifyEvents: () => false }))
        .resolves.toMatchObject({ status: 'unknown' });
      await expect(reader.confirmTransaction({ transaction: rewritten, verifyEvents: () => { throw new Error('x'); } }))
        .resolves.toMatchObject({ status: 'unknown' });
      await expect(reader.confirmTransaction({ transaction: rewritten })).resolves.toMatchObject({ status: 'unknown' });
    });

    it('hands the check a copy, and never needs it when the command ids agree', async () => {
      request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', offset: 50, commandId: 'other', events: [transfer] } } } });
      const verifyEvents = vi.fn((tx: { events: unknown[] }) => { tx.events.length = 0; return true; });
      await createWalletLedgerReader(client, options).confirmTransaction({ transaction: { ...transaction(), beginExclusive: 40 }, verifyEvents });
      expect(verifyEvents).toHaveBeenCalledWith(expect.objectContaining({ updateId: 'update-1', commandId: 'other' }));
      request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', commandId: 'original-command', events: [transfer] } } } });
      const unused = vi.fn(() => false);
      await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: transaction(), verifyEvents: unused }))
        .resolves.toEqual({ status: 'confirmed', updateId: 'update-1' });
      expect(unused).not.toHaveBeenCalled();
    });

    it('never confirms by events a transaction committed before the submission, or without the pre-submit offset', async () => {
      // An earlier identical transfer: its events match the review exactly.
      request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', offset: 30, commandId: 'walley-command', events: [transfer] } } } });
      const reader = createWalletLedgerReader(client, options);
      const rewritten = { ...transaction(), receipt: { submittedAt: 1, updateId: 'update-1', commandId: 'walley-command' } };
      await expect(reader.confirmTransaction({ transaction: { ...rewritten, beginExclusive: 40 }, verifyEvents: reviewed }))
        .resolves.toMatchObject({ status: 'unknown', reason: expect.stringMatching(/not newer/) });
      await expect(reader.confirmTransaction({ transaction: { ...rewritten, beginExclusive: 30 }, verifyEvents: reviewed }))
        .resolves.toMatchObject({ status: 'unknown' });
      await expect(reader.confirmTransaction({ transaction: rewritten, verifyEvents: reviewed }))
        .resolves.toMatchObject({ status: 'unknown', reason: expect.stringMatching(/beginExclusive/) });
    });

    it('checks the pre-submit offset on a command-id match too when one is given', async () => {
      request.mockResolvedValue({ update: { Transaction: { value: { updateId: 'update-1', offset: 30, commandId: 'original-command', events: [transfer] } } } });
      await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: { ...transaction(), beginExclusive: 40 } }))
        .resolves.toMatchObject({ status: 'unknown' });
    });
  });
});

describe('resolveCommand: command id to update id through completions', () => {
  const completion = (commandId: string, offset: number, extra: Record<string, unknown> = {}) =>
    ({ completionResponse: { Completion: { value: { commandId, offset, updateId: `1220${String(offset).padStart(64, '0')}`, status: { code: 0, message: '' }, ...extra } } } });
  const checkpoint = (offset: number) => ({ completionResponse: { OffsetCheckpoint: { value: { offset, synchronizerTimes: [] } } } });

  it('posts a read-only completions query with query values in `query`, not in the resource', async () => {
    request.mockResolvedValue([completion('other', 11), completion('cmd-1', 12)]);
    const reader = createWalletLedgerReader(client, options);
    await expect(reader.resolveCommand({ commandId: 'cmd-1', beginExclusive: 10, limit: 50, streamIdleTimeoutMs: 300 }))
      .resolves.toEqual({ status: 'committed', updateId: `1220${'12'.padStart(64, '0')}`, offset: 12 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toEqual({ method: 'ledgerApi', params: {
      requestMethod: 'post', resource: '/v2/commands/completions',
      body: { parties: ['alice'], beginExclusive: 10 }, query: { limit: 50, stream_idle_timeout_ms: 300 },
    } });
  });

  it('follows offset checkpoints across bounded pages and unwraps wallet envelopes', async () => {
    request
      .mockResolvedValueOnce({ response: JSON.stringify([completion('other', 21), checkpoint(25)]) })
      .mockResolvedValueOnce({ response: JSON.stringify([checkpoint(30), completion('cmd-1', 31, { submissionId: 'sub-1' })]), status: 200 });
    const result = await createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 'sub-1', beginExclusive: 20, limit: 2 });
    expect(result).toMatchObject({ status: 'committed', offset: 31 });
    expect(request.mock.calls.map(([args]) => args.params.body.beginExclusive)).toEqual([20, 25]);
  });

  it('reports a ledger rejection as failed only for a matching submission id, once the stream has caught up', async () => {
    request.mockResolvedValue([completion('cmd-1', 5, { updateId: undefined, submissionId: 'sub-1', status: { code: 9, message: 'INSUFFICIENT_FUNDS' } })]);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', submissionId: 'sub-1', limit: 10 }))
      .resolves.toEqual({ status: 'failed', reason: 'INSUFFICIENT_FUNDS', code: 9 });
  });

  it('keeps a rejection matched by command id alone unknown: it may belong to an earlier attempt', async () => {
    request.mockResolvedValue([completion('cmd-1', 5, { updateId: undefined, submissionId: 'sub-0', status: { code: 9, message: 'INSUFFICIENT_FUNDS' } })]);
    const result = await createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 10 });
    expect(result.status).toBe('unknown');
    expect((result as { reason: string }).reason).toMatch(/INSUFFICIENT_FUNDS/);
  });

  it.each([
    [6, 'ALREADY_EXISTS: duplicate command'],
    [10, 'ABORTED: SUBMISSION_ALREADY_IN_FLIGHT'],
    [4, 'DEADLINE_EXCEEDED'],
  ])('never reads a code-%i rejection as proof the command failed', async (code, message) => {
    request.mockResolvedValue([completion('cmd-1', 5, { updateId: undefined, status: { code, message } })]);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 10 }))
      .resolves.toMatchObject({ status: 'unknown' });
  });

  it('stays unknown when a retry was refused as a duplicate even if another rejection proves failure', async () => {
    request.mockResolvedValue([
      completion('cmd-1', 5, { updateId: undefined, status: { code: 9, message: 'CONTRACT_NOT_ACTIVE' } }),
      completion('cmd-1', 6, { updateId: undefined, status: { code: 6, message: 'DUPLICATE_COMMAND' } }),
    ]);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 10 }))
      .resolves.toMatchObject({ status: 'unknown' });
  });

  it('still finds the committed submission after a refused retry', async () => {
    request.mockResolvedValue([
      completion('cmd-1', 5, { updateId: undefined, status: { code: 10, message: 'SUBMISSION_ALREADY_IN_FLIGHT' } }),
      completion('cmd-1', 6),
    ]);
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1', limit: 10 }))
      .resolves.toMatchObject({ status: 'committed', offset: 6 });
  });

  it('stays unknown when nothing matches, when pages run out, or when the submission id differs', async () => {
    request.mockResolvedValue([completion('other', 5)]);
    const reader = createWalletLedgerReader(client, options);
    await expect(reader.resolveCommand({ commandId: 'cmd-1', limit: 10 })).resolves.toMatchObject({ status: 'unknown' });
    let offset = 0;
    request.mockReset().mockImplementation(async () => [completion('other', ++offset), checkpoint(++offset)]);
    await expect(reader.resolveCommand({ commandId: 'cmd-1', limit: 2, maxPages: 3 })).resolves.toMatchObject({ status: 'unknown' });
    expect(request).toHaveBeenCalledTimes(3);
    request.mockReset().mockResolvedValue([completion('cmd-1', 5, { submissionId: 'sub-2' })]);
    await expect(reader.resolveCommand({ commandId: 'cmd-1', submissionId: 'sub-1', limit: 10 })).resolves.toMatchObject({ status: 'unknown' });
  });

  it('never submits and refuses application transports and malformed answers', async () => {
    request.mockResolvedValue({ not: 'a page' });
    await expect(createWalletLedgerReader(client, options).resolveCommand({ commandId: 'cmd-1' })).rejects.toThrow(/Malformed/);
    expect(request.mock.calls.every(([args]) => args.params.resource === '/v2/commands/completions')).toBe(true);
    const app = createApplicationLedgerReader(client, { ...options, endpoint: '/api/read', sourceId: 'app', origin: 'https://app.example', fetch: vi.fn() });
    await expect(app.resolveCommand({ commandId: 'cmd-1' })).rejects.toThrow(/wallet ledgerApi/);
  });

  it('reads the ledger end to use as the begin offset', async () => {
    request.mockResolvedValue({ response: JSON.stringify({ offset: '77' }) });
    await expect(createWalletLedgerReader(client, options).readLedgerEnd()).resolves.toBe(77);
  });
});

describe('confirmTransaction for acknowledgement-only receipts (no update id)', () => {
  const UPDATE = `1220${'31'.padStart(64, '0')}`;
  const completion = (commandId: string, offset: number, extra: Record<string, unknown> = {}) =>
    ({ completionResponse: { Completion: { value: { commandId, offset, updateId: UPDATE, status: { code: 0, message: '' }, ...extra } } } });
  const acknowledged = (extra: Record<string, unknown> = {}) => ({
    walletId: 'vala', partyId: 'alice', networkId: options.networkId, commandId: 'original-command',
    receipt: { submittedAt: 1 }, ...extra,
  });
  const route = (completions: unknown[], tx: Record<string, unknown> = { updateId: UPDATE, offset: 31, commandId: 'original-command', events: [] }) =>
    request.mockReset().mockImplementation(async ({ params }) => params.resource === '/v2/commands/completions'
      ? completions : { update: { Transaction: { value: tx } } });

  it('finds the update id through the completions after beginExclusive and confirms it', async () => {
    route([completion('other', 30), completion('original-command', 31)]);
    const reader = createWalletLedgerReader(client, options);
    await expect(reader.confirmTransaction({ transaction: acknowledged({ beginExclusive: 29 }) }))
      .resolves.toEqual({ status: 'confirmed', updateId: UPDATE });
    expect(request.mock.calls.map(([args]) => args.params.resource)).toEqual(['/v2/commands/completions', '/v2/updates/update-by-id']);
    expect(request.mock.calls[0][0].params.body).toEqual({ parties: ['alice'], beginExclusive: 29 });
    expect(request.mock.calls[1][0].params.body.updateId).toBe(UPDATE);
  });

  it('works as a detached `confirm` callback, as the docs pass it', async () => {
    route([completion('original-command', 31)]);
    const { confirmTransaction } = createWalletLedgerReader(client, options);
    await expect(confirmTransaction({ transaction: acknowledged({ beginExclusive: 29 }) }))
      .resolves.toMatchObject({ status: 'confirmed' });
  });

  it('never reports a rejected completion as this attempt failing: it may be an earlier attempt of the same id', async () => {
    // An app that retried with the same command id and floor finds the first
    // attempt's rejection while the retry can still commit.
    route([completion('original-command', 31, { updateId: undefined, status: { code: 9, message: 'INSUFFICIENT_FUNDS' } })]);
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: acknowledged({ beginExclusive: 29 }) }))
      .resolves.toEqual({ status: 'unknown', reason: expect.stringContaining('INSUFFICIENT_FUNDS') });
    route([completion('original-command', 31, { updateId: undefined, status: { code: 6, message: 'DUPLICATE_COMMAND' } })]);
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: acknowledged({ beginExclusive: 29 }) }))
      .resolves.toMatchObject({ status: 'unknown' });
    route([]);
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: acknowledged({ beginExclusive: 29 }) }))
      .resolves.toMatchObject({ status: 'unknown' });
  });

  it('stays unknown without beginExclusive, and never searches from offset 0', async () => {
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: acknowledged() }))
      .resolves.toMatchObject({ status: 'unknown', reason: expect.stringMatching(/beginExclusive/) });
    expect(request).not.toHaveBeenCalled();
  });

  it('never searches another account\'s completions', async () => {
    route([completion('original-command', 31)]);
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: acknowledged({ beginExclusive: 29, partyId: 'bob' }) }))
      .rejects.toThrow(/belong/);
    expect(request).not.toHaveBeenCalled();
  });

  it('still requires the ledger transaction to match the command and be newer than beginExclusive', async () => {
    route([completion('original-command', 31)], { updateId: UPDATE, offset: 31, commandId: 'unrelated', events: [] });
    await expect(createWalletLedgerReader(client, options).confirmTransaction({ transaction: acknowledged({ beginExclusive: 29 }) }))
      .resolves.toMatchObject({ status: 'unknown' });
  });
});

