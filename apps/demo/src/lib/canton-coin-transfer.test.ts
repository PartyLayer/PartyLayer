import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CIP0103Provider, Session } from '@partylayer/core';
import type { TransactionFlowRecord } from '@partylayer/react';
import { cantonCoinNetworks, confirmCantonCoinTransfer, createReviewedTransferStore, holdingsRequest, parseHoldingsSnapshot, prepareCantonCoinTransfer, readCantonCoinInstrument, resolveAcknowledgedTransfer,
  transferUpdateId, verifyTransferWalletAccess, type ExpectedTransfer } from './canton-coin-transfer';

const sender = `alice::1220${'1'.repeat(64)}`;
const receiver = `bob::1220${'2'.repeat(64)}`;
const instrumentId = { admin: `DSO::1220${'3'.repeat(64)}`, id: 'Amulet' };
const updateId = `1220${'4'.repeat(64)}`;
const commandId = 'original-devnet-command';
const factoryId = 'devnet-factory-cid';
const session = { sessionId: 'current-session', walletId: 'vala', partyId: sender, network: 'canton:devnet',
  capabilitiesSnapshot: ['submitTransaction', 'ledgerApi'] } as Session;
const context = { walletId: 'vala', partyId: sender, networkId: 'canton:devnet', commandId, signal: new AbortController().signal };
const input = { receiver, amount: '0.01', instrumentId };
const expected: ExpectedTransfer = { ...input, sender, network: 'devnet', commandId, factoryId,
  requestedAt: '2026-12-11T10:00:00.100Z', executeBefore: '2026-12-11T10:04:00.100Z', inputHoldingCids: ['available'] };
const asProvider = () => { throw new Error('unexpected provider request'); };
const submitted: TransactionFlowRecord = {
  id: 'local-record', status: 'submitted', walletId: 'vala', partyId: sender, networkId: 'canton:devnet',
  commandId, receipt: { updateId, commandId, submittedAt: 1 }, createdAt: 1, updatedAt: 1,
};

function holding(contractId: string, amount: string, instrument = instrumentId, lock: unknown = null) {
  return { contractEntry: { JsActiveContract: { createdEvent: {
    contractId,
    interfaceViews: [{ interfaceId: 'package-id:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
      viewValue: { owner: sender, instrumentId: instrument, amount, lock } }],
  } } } };
}

test('reads the issuer from Devnet Scan and prepares the exact reviewed transfer without submitting', async t => {
  const request = t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.match(url, /^https:\/\/scan\.sv-1\.dev\.global\.canton\.network\.sync\.global\//);
    assert.equal(init?.credentials, 'omit');
    if (url.endsWith('/metadata/v1/info')) return Response.json({ adminId: instrumentId.admin });
    assert.match(url, /\/transfer-factory$/);
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.excludeDebugFields, true);
    assert.equal(body.choiceArguments.transfer.sender, sender);
    assert.equal(body.choiceArguments.transfer.receiver, receiver);
    assert.equal(body.choiceArguments.transfer.amount, '0.01');
    assert.equal(body.choiceArguments.extraArgs.meta.values['partylayer.xyz/transfer-reference'], commandId);
    assert.deepEqual(body.choiceArguments.transfer.inputHoldingCids, ['available']);
    return Response.json({ factoryId, choiceContext: {
      choiceContextData: { values: { rounds: 'context' } },
      disclosedContracts: [{ contractId: factoryId, templateId: 'factory:template:name', createdEventBlob: 'base64',
        synchronizerId: 'devnet-synchronizer', debugPayload: { omit: true } }],
    } });
  });
  const ledgerApi = t.mock.fn(async ({ resource, body, query }) => {
    if (resource === '/v2/state/ledger-end') return { response: '{"offset":"42"}' };
    assert.equal(resource, '/v2/state/active-contracts');
    assert.equal(body.activeAtOffset, 42);
    assert.deepEqual(query, { limit: 1000 });
    assert.deepEqual(Object.keys(body.eventFormat.filtersByParty), [sender]);
    return { response: JSON.stringify({ activeContracts: [
      holding('locked', '100', instrumentId, { holders: [sender] }),
      holding('other-issuer', '200', { ...instrumentId, admin: receiver }),
      holding('dust', '0.0000000001'),
      holding('available', '2'),
    ] }) };
  });
  const issuer = await readCantonCoinInstrument('devnet', context.signal);
  assert.deepEqual(issuer, instrumentId);
  const { prepared, expected: intent } = await prepareCantonCoinTransfer({ ledgerApi, asProvider, getActiveSession: async () => session }, 'devnet', input, context);
  assert.deepEqual(intent, { ...expected, requestedAt: intent.requestedAt, executeBefore: intent.executeBefore });
  assert.equal(Date.parse(intent.executeBefore) - Date.parse(intent.requestedAt), 240_000);
  const payload = prepared.parameters.signedTx as {
    commandId: string; actAs: string[]; commands: { ExerciseCommand: { choiceArgument: unknown; choice: string; contractId: string } }[];
    disclosedContracts: Record<string, unknown>[];
  };
  assert.equal(payload.commandId, commandId);
  assert.deepEqual(payload.actAs, [sender]);
  assert.equal(payload.commands[0].ExerciseCommand.choice, 'TransferFactory_Transfer');
  assert.equal(payload.commands[0].ExerciseCommand.contractId, factoryId);
  assert.match(JSON.stringify(payload.commands[0].ExerciseCommand.choiceArgument), /"rounds":"context"/);
  assert.equal(payload.disclosedContracts[0].debugPayload, undefined);
  // The ledger end read before submitting travels with the review.
  assert.equal(prepared.beginExclusive, 42);
  assert.equal(request.mock.callCount(), 3);
  assert.equal(ledgerApi.mock.callCount(), 2);
});

test('refuses a Mainnet wallet, self-transfer and an amount over the Devnet test limit before any ledger read', async t => {
  const ledgerApi = t.mock.fn(async () => { throw new Error('unexpected ledger request'); });
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => ({ ...session, network: 'mainnet' as const }) };
  await assert.rejects(prepareCantonCoinTransfer(wallet, 'devnet', input, context), /same Devnet wallet/);
  await assert.rejects(prepareCantonCoinTransfer(wallet, 'devnet', { ...input, receiver: sender }, context), /second Devnet wallet/);
  await assert.rejects(prepareCantonCoinTransfer(wallet, 'devnet', { ...input, amount: '1.0000000001' }, context), /at most 1 CC/);
  assert.equal(ledgerApi.mock.callCount(), 0);
});

function ledgerUpdate(tag: string, resultReceiver = receiver, resultCommand: string | null = commandId,
  requestedAt = '2026-12-11T10:00:00.100000Z', inputHoldingCids = ['available'],
  value: unknown = { receiverHoldingCids: ['recipient-holding'], transferInstructionCid: 'pending-instruction' },
  reference = commandId) {
  return { response: JSON.stringify({ update: { Transaction: { value: {
    updateId, ...(resultCommand === null ? {} : { commandId: resultCommand }), events: [{ ExercisedEvent: {
      contractId: factoryId, choice: 'TransferFactory_Transfer',
      choiceArgument: { expectedAdmin: instrumentId.admin, transfer: { sender, receiver: resultReceiver, amount: '0.0100', instrumentId,
        requestedAt, executeBefore: expected.executeBefore, inputHoldingCids },
        extraArgs: { meta: { values: { 'partylayer.xyz/transfer-reference': reference } } } },
      exerciseResult: { output: { tag, value } },
    } }],
  } } } }) };
}

test('verifies the exact ledger transfer and distinguishes settlement from pending and failure', async () => {
  for (const [tag, status] of [['Completed', 'completed'], ['Pending', 'pendingWorkflow'], ['Failed', 'failed']] as const) {
    const wallet = { asProvider, getActiveSession: async () => session, ledgerApi: async ({ resource, body }: { resource: string; body?: unknown }) => {
      assert.equal(resource, '/v2/updates/update-by-id');
      assert.deepEqual(body, {
        updateId, updateFormat: { includeTransactions: {
          eventFormat: { filtersByParty: { [sender]: { cumulative: [{ identifierFilter: {
            InterfaceFilter: { value: {
              interfaceId: '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory',
              includeInterfaceView: false,
            } },
          } }] } }, verbose: false },
          transactionShape: 'TRANSACTION_SHAPE_LEDGER_EFFECTS',
        } },
      });
      return ledgerUpdate(`TransferInstructionResult_${tag}`);
    } };
    const confirmed = await confirmCantonCoinTransfer(wallet, submitted, expected, context.signal);
    assert.equal(confirmed.updateId, updateId);
    assert.equal(confirmed.status, status);
  }
});

test('does not confirm a command acknowledgement, an unrelated ledger command, or a different recipient', async t => {
  const ledgerApi = t.mock.fn(async () => ledgerUpdate('TransferInstructionResult_Completed', sender));
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => session };
  await assert.rejects(confirmCantonCoinTransfer(wallet, { ...submitted, receipt: { submittedAt: 1, updateId: commandId } }, expected, context.signal), /not supplied/);
  assert.equal(ledgerApi.mock.callCount(), 0);
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /does not match the reviewed sender/);
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate('TransferInstructionResult_Completed', receiver, 'unrelated-command',
    expected.requestedAt, ['available'], { receiverHoldingCids: ['holding'] }, 'unrelated-review'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs and reference/);
});

test('verifies an update with a hidden command ID only when its reviewed time window matches, whatever inputs the wallet chose', async t => {
  const completed = 'TransferInstructionResult_Completed';
  const ledgerApi = t.mock.fn(async () => ledgerUpdate(completed, receiver, null));
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => session };
  assert.equal((await confirmCantonCoinTransfer(wallet, submitted, expected, context.signal)).status, 'completed');
  // A wallet may re-select unlocked inputs of the same instrument.
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, '', expected.requestedAt, ['other-input', 'second-input']));
  assert.equal((await confirmCantonCoinTransfer(wallet, submitted, expected, context.signal)).status, 'completed');
  for (const inputs of [[], [''], 'other-input']) {
    ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, null, expected.requestedAt, inputs as string[]));
    await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs/);
  }
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, null, '2026-12-11T10:00:00.100001Z'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs/);
});

test('verifies an acknowledged transfer (no receipt update ID) with an update ID the wallet pushed later', async t => {
  const acknowledged: TransactionFlowRecord = { ...submitted, receipt: { submittedAt: 1, commandId } };
  assert.equal(transferUpdateId(acknowledged), undefined);
  const ledgerApi = t.mock.fn(async () => ledgerUpdate('TransferInstructionResult_Completed', receiver));
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => session };
  await assert.rejects(confirmCantonCoinTransfer(wallet, acknowledged, expected, context.signal), /not supplied/);
  assert.equal(ledgerApi.mock.callCount(), 0);
  const confirmed = await confirmCantonCoinTransfer(wallet, acknowledged, expected, context.signal, updateId);
  assert.equal(confirmed.updateId, updateId);
  assert.equal(confirmed.status, 'completed');
  // A receipt's own update ID always wins over a pushed one.
  assert.equal(transferUpdateId(submitted, `1220${'9'.repeat(64)}`), updateId);
});

test('resolves an acknowledged transfer through a read-only completions lookup after the pre-submit ledger end', async t => {
  const resolveCommand = t.mock.fn(async (_options: unknown) => ({ status: 'committed' as const, updateId }));
  const resolution = await resolveAcknowledgedTransfer({ resolveCommand }, expected, 42, context.signal);
  assert.deepEqual(resolution, { status: 'committed', updateId });
  assert.equal(resolveCommand.mock.callCount(), 1);
  assert.deepEqual(resolveCommand.mock.calls[0].arguments[0], { commandId, beginExclusive: 42, signal: context.signal });
  // The resolved id is only a lookup key; the ledger read still verifies the reviewed transfer.
  const acknowledged: TransactionFlowRecord = { ...submitted, receipt: { submittedAt: 1, commandId } };
  const ledgerApi = t.mock.fn(async () => ledgerUpdate('TransferInstructionResult_Completed', `carol::1220${'5'.repeat(64)}`));
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => session };
  await assert.rejects(confirmCantonCoinTransfer(wallet, acknowledged, expected, context.signal, resolution.status === 'committed' ? resolution.updateId : undefined),
    /does not match the reviewed sender/);
});

const alternateDeployments = [
  ['testnet', 'https://scan.sv-1.test.global.canton.network.sync.global'],
  ['mainnet', 'https://scan.sv-1.global.canton.network.sync.global'],
] as const;

for (const [network, expectedScan] of alternateDeployments) {
  test(`resolves the ${network} issuer and factory without querying another network`, async t => {
    const deployment = cantonCoinNetworks[network];
    const networkSession = { ...session, network: deployment.networkId } as Session;
    const request = t.mock.method(globalThis, 'fetch', async (url: string) => {
      assert.equal(new URL(url).origin, expectedScan);
      if (url.endsWith('/metadata/v1/info')) return Response.json({ adminId: instrumentId.admin });
      assert.match(url, /\/transfer-factory$/);
      return Response.json({ factoryId, choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [] } });
    });
    const ledgerApi = t.mock.fn(async ({ resource }) => {
      if (resource === '/v2/state/ledger-end') return { response: '{"offset":42}' };
      assert.equal(resource, '/v2/state/active-contracts');
      return { response: JSON.stringify([holding('available', '2')]) };
    });
    const probe = t.mock.fn(async ({ method }) => method === 'status'
      ? { connection: { isConnected: true }, provider: { id: 'cip0103-wallet' }, network: { networkId: deployment.networkId } }
      : method === 'getPrimaryAccount' ? { partyId: sender } : { networkId: deployment.networkId });
    const wallet = {
      getActiveSession: async () => networkSession, ledgerApi,
      asProvider: () => ({ request: probe } as unknown as CIP0103Provider),
    };
    const contextForNetwork = { ...context, networkId: deployment.networkId };
    const review = await prepareCantonCoinTransfer(wallet, network, input, contextForNetwork);
    assert.equal(review.expected.network, network);
    assert.equal(request.mock.callCount(), 2);
    assert.equal(ledgerApi.mock.callCount(), 2);
    assert.equal(probe.mock.callCount(), network === 'mainnet' ? 3 : 0);
    await assert.rejects(prepareCantonCoinTransfer(wallet, network, { ...input,
      instrumentId: { ...instrumentId, admin: receiver } }, contextForNetwork), /issuer changed/);
    assert.equal(ledgerApi.mock.callCount(), 2);
    await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, review.expected, context.signal), /does not match/);
    assert.equal(ledgerApi.mock.callCount(), 2);
  });
}

test('blocks a Mainnet review when the wallet does not independently report Mainnet', async t => {
  const networkId = cantonCoinNetworks.mainnet.networkId;
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected registry request'); });
  const ledgerApi = t.mock.fn(async () => { throw new Error('unexpected ledger request'); });
  for (const [providerId, actual, partyId, error] of [
    ['partylayer', networkId, sender, /report Mainnet/],
    ['native-wallet', 'canton:da-devnet', sender, /report Mainnet/],
    ['native-wallet', networkId, receiver, /account changed/],
  ] as const) {
    const provider = { request: async ({ method }: { method: string }) => method === 'status'
      ? { connection: { isConnected: true }, provider: { id: providerId }, network: { networkId } }
      : method === 'getPrimaryAccount' ? { partyId } : { networkId: actual } };
    const wallet = { ledgerApi, asProvider: () => provider as unknown as CIP0103Provider,
      getActiveSession: async () => ({ ...session, network: networkId }) as Session };
    await assert.rejects(prepareCantonCoinTransfer(wallet, 'mainnet', input, { ...context, networkId }), error);
  }
  assert.equal(request.mock.callCount(), 0);
  assert.equal(ledgerApi.mock.callCount(), 0);
});

test('does not treat a completed or pending tag without its on-ledger contract as proof', async () => {
  for (const [tag, result] of [
    ['Completed', { receiverHoldingCids: [] }], ['Pending', { transferInstructionCid: '' }],
  ] as const) {
    const wallet = { asProvider, getActiveSession: async () => session,
      ledgerApi: async () => ledgerUpdate(`TransferInstructionResult_${tag}`, receiver, commandId,
        expected.requestedAt, ['available'], result) };
    await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /did not expose the transfer outcome/);
  }
});

test('reconciles a different ledger command ID for any wallet when the review reference and inputs match', async t => {
  const walletSession = { ...session, walletId: 'console' } as Session;
  const walletReceipt = { ...submitted, walletId: 'console' };
  const completed = 'TransferInstructionResult_Completed';
  const ledgerCommandId = 'ledger-generated-command';
  const ledgerApi = t.mock.fn(async () => ledgerUpdate(completed, receiver, ledgerCommandId));
  const wallet = { asProvider, getActiveSession: async () => walletSession, ledgerApi };
  const result = await confirmCantonCoinTransfer(wallet, walletReceipt, expected, context.signal);
  assert.equal(result.status, 'completed');
  assert.equal(result.commandId, commandId);

  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, ledgerCommandId, expected.requestedAt, ['other-input']));
  assert.equal((await confirmCantonCoinTransfer(wallet, walletReceipt, expected, context.signal)).status, 'completed');
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, ledgerCommandId, '2026-12-11T10:00:01Z'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, walletReceipt, expected, context.signal), /exact reviewed transfer inputs/);
  await assert.rejects(confirmCantonCoinTransfer(wallet, {
    ...walletReceipt, receipt: { submittedAt: 1, updateId, commandId: ledgerCommandId },
  }, expected, context.signal), /wallet receipt does not match/);
});

test('requires matching review evidence even when the ledger command ID matches', async t => {
  const completed = 'TransferInstructionResult_Completed';
  const ledgerApi = t.mock.fn(async () => ledgerUpdate(completed, receiver, commandId, '2026-12-11T10:00:02Z'));
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => session };
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs/);
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, commandId, expected.requestedAt,
    ['available'], { receiverHoldingCids: ['received'] }, 'a-different-review'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs/);
  await assert.rejects(confirmCantonCoinTransfer(wallet, {
    ...submitted, updateId: `1220${'5'.repeat(64)}`,
  }, expected, context.signal), /conflicting ledger update IDs/);
  assert.equal(ledgerApi.mock.callCount(), 2);
});

test('checks advertised and unlisted CIP-0103 read paths before opening a transfer form', async t => {
  const ledgerApi = t.mock.fn(async () => { throw new Error('Declared proxy was not expected'); });
  type Request = { method: string; params?: { resource: string; query?: { limit: number } } };
  const status = { provider: { id: 'new-cip0103-wallet' }, connection: { isConnected: true } };
  const request = t.mock.fn(async ({ method, params }: Request): Promise<unknown> => {
    if (method === 'status') return status;
    if (method === 'getPrimaryAccount') return { partyId: sender };
    return params?.resource.endsWith('ledger-end') ? { offset: '32' } : [holding('available', '2')];
  });
  const unlisted = { ...session, walletId: 'unknown-cip0103-wallet', capabilitiesSnapshot: ['submitTransaction'] } as Session;
  const wallet = { ledgerApi, asProvider: () => ({ request } as unknown as CIP0103Provider), getActiveSession: async () => unlisted };
  await verifyTransferWalletAccess(wallet, 'devnet', unlisted.walletId, sender, context.signal);
  assert.deepEqual(request.mock.calls[2]?.arguments, [{ method: 'ledgerApi', params: { resource: '/v2/state/ledger-end', requestMethod: 'get' } }]);
  assert.deepEqual(request.mock.calls[5]?.arguments[0]?.params?.query, { limit: 1 });
  assert.equal(ledgerApi.mock.callCount(), 0);
  await assert.rejects(verifyTransferWalletAccess(wallet, 'mainnet', unlisted.walletId, sender, context.signal), /same Mainnet wallet/);
  assert.equal(request.mock.callCount(), 6);
  request.mock.mockImplementationOnce(async () => ({ ...status, network: { networkId: 'canton:mainnet' } }));
  await assert.rejects(verifyTransferWalletAccess(wallet, 'devnet', unlisted.walletId, sender, context.signal), /different network/);
  assert.equal(request.mock.callCount(), 7);
  request.mock.mockImplementation(async ({ method, params }) => {
    if (method === 'status') return status;
    if (method === 'getPrimaryAccount') return { partyId: sender };
    return params?.resource.endsWith('ledger-end') ? { offset: '32' } : [{ createdEvent: { contractId: 'limited-route' } }];
  });
  await assert.rejects(verifyTransferWalletAccess(wallet, 'devnet', unlisted.walletId, sender, context.signal), /Invalid holding/);

  const stop = new AbortController();
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  request.mock.mockImplementation(() => { entered(); return new Promise(() => {}); });
  const read = verifyTransferWalletAccess(wallet, 'devnet', unlisted.walletId, sender, stop.signal);
  await started;
  stop.abort(new Error('Wallet access check timed out'));
  await assert.rejects(read, /timed out/);
});

test('accepts the ledger response shapes the SDK readers accept', async t => {
  const responses: Record<string, unknown>[] = [
    { status: 200, response: JSON.stringify({ ledgerEnd: { offset: '32' } }) },
    { result: { Offset: 32 } },
  ];
  for (const end of responses) {
    // Envelopes with transport metadata and flat rows, as some wallet proxies send them.
    const ledgerApi = t.mock.fn(async ({ resource }: { resource: string }) => (resource.endsWith('ledger-end') ? end
      : { status: 200, headers: {}, body: [{ createdEvent: { contractId: 'flat-row', interfaceViews: holding('x', '2').contractEntry.JsActiveContract.createdEvent.interfaceViews } }] }) as never);
    await verifyTransferWalletAccess({ ledgerApi, asProvider, getActiveSession: async () => session }, 'devnet', 'vala', sender, context.signal);
    assert.equal(ledgerApi.mock.callCount(), 2);
  }
  const failing = t.mock.fn(async () => ({ status: 503, response: '{}' }) as never);
  await assert.rejects(verifyTransferWalletAccess({ ledgerApi: failing, asProvider, getActiveSession: async () => session }, 'devnet', 'vala', sender, context.signal), /HTTP 503/);
});

test('keeps reviewed transfers across a reload and ignores tampered or foreign entries', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const reviews = createReviewedTransferStore(storage, 'devnet');
  const recent = { ...expected, requestedAt: new Date().toISOString(), executeBefore: new Date(Date.now() + 240_000).toISOString() };
  reviews.save(recent);
  assert.deepEqual(createReviewedTransferStore(storage, 'devnet').load(commandId), recent);
  assert.equal(createReviewedTransferStore(storage, 'mainnet').load(commandId), undefined);
  const [key, raw] = [...values][0];
  for (const change of [{ receiver: 'not-a-party' }, { amount: '1e3' }, { network: 'mainnet' }, { inputHoldingCids: 'x' },
    { executeBefore: new Date(Date.now() - 8 * 24 * 3600_000).toISOString() }]) {
    values.set(key, JSON.stringify([{ ...JSON.parse(raw)[0], ...change }]));
    assert.equal(reviews.load(commandId), undefined, JSON.stringify(change));
  }
  values.set(key, '{');
  assert.equal(reviews.load(commandId), undefined);
  reviews.save(recent);
  assert.equal(reviews.load(commandId)?.commandId, commandId);
});

test('builds the read-only holdings request and parses only a complete answer for the party', () => {
  const request = holdingsRequest(sender, 42);
  assert.equal(request.requestMethod, 'POST');
  assert.equal(request.resource, '/v2/state/active-contracts');
  assert.deepEqual(request.query, { limit: 1000 });
  assert.equal(request.body.activeAtOffset, 42);
  assert.deepEqual(Object.keys(request.body.eventFormat as object), ['filtersByParty', 'verbose']);
  const rows = parseHoldingsSnapshot({ response: JSON.stringify({ activeContracts: [holding('a', '1.5'), holding('b', '0.25')] }) }, sender);
  assert.deepEqual(rows.map(row => [row.cid, row.holding.amount]), [['a', '1.5'], ['b', '0.25']]);
  assert.throws(() => parseHoldingsSnapshot({ response: JSON.stringify({ activeContracts: [], nextPageToken: 'more' }) }, sender), /more holdings/);
  assert.throws(() => parseHoldingsSnapshot({ response: JSON.stringify({ unexpected: true }) }, sender), /active holdings response/);
  assert.throws(() => parseHoldingsSnapshot({ response: JSON.stringify({ activeContracts: [holding('c', '1')] }) }, receiver));
});
