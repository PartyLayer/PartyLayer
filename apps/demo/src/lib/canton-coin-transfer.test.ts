import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CIP0103Provider, Session } from '@partylayer/core';
import type { TransactionFlowRecord } from '@partylayer/react';
import { cantonCoinNetworks, confirmCantonCoinTransfer, prepareCantonCoinTransfer, readCantonCoinInstrument,
  type ExpectedTransfer } from './canton-coin-transfer';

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
    assert.deepEqual(body.choiceArguments.transfer.inputHoldingCids, ['available']);
    return Response.json({ factoryId, choiceContext: {
      choiceContextData: { values: { rounds: 'context' } },
      disclosedContracts: [{ contractId: factoryId, templateId: 'factory:template:name', createdEventBlob: 'base64',
        synchronizerId: 'devnet-synchronizer', debugPayload: { omit: true } }],
    } });
  });
  const ledgerApi = t.mock.fn(async ({ resource, body }) => {
    if (resource === '/v2/state/ledger-end') return { response: '{"offset":"42"}' };
    assert.equal(resource, '/v2/state/active-contracts');
    assert.equal(body.activeAtOffset, 42);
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
  value: unknown = { receiverHoldingCids: ['recipient-holding'], transferInstructionCid: 'pending-instruction' }) {
  return { response: JSON.stringify({ update: { Transaction: { value: {
    updateId, ...(resultCommand === null ? {} : { commandId: resultCommand }), events: [{ ExercisedEvent: {
      contractId: factoryId, choice: 'TransferFactory_Transfer',
      choiceArgument: { expectedAdmin: instrumentId.admin, transfer: { sender, receiver: resultReceiver, amount: '0.0100', instrumentId,
        requestedAt, executeBefore: expected.executeBefore, inputHoldingCids } },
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
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate('TransferInstructionResult_Completed', receiver, 'unrelated-command'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /does not match the original command/);
});

test('verifies an update with a hidden command ID only when its reviewed timestamps and input contracts match', async t => {
  const completed = 'TransferInstructionResult_Completed';
  const ledgerApi = t.mock.fn(async () => ledgerUpdate(completed, receiver, null));
  const wallet = { ledgerApi, asProvider, getActiveSession: async () => session };
  assert.equal((await confirmCantonCoinTransfer(wallet, submitted, expected, context.signal)).status, 'completed');
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, '', expected.requestedAt, ['other-input']));
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs/);
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, null, '2026-12-11T10:00:00.100001Z'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, submitted, expected, context.signal), /exact reviewed transfer inputs/);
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

test('reconciles a different Walley ledger command ID using the exact original transfer and receipt', async t => {
  const walleySession = { ...session, walletId: 'walley' } as Session;
  const walleyReceipt = { ...submitted, walletId: 'walley' };
  const completed = 'TransferInstructionResult_Completed';
  const ledgerCommandId = 'ledger-generated-command';
  const ledgerApi = t.mock.fn(async () => ledgerUpdate(completed, receiver, ledgerCommandId));
  const wallet = { asProvider, getActiveSession: async () => walleySession, ledgerApi };
  const result = await confirmCantonCoinTransfer(wallet, walleyReceipt, expected, context.signal);
  assert.equal(result.status, 'completed');
  assert.equal(result.commandId, commandId);

  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, ledgerCommandId, expected.requestedAt, ['other-input']));
  await assert.rejects(confirmCantonCoinTransfer(wallet, walleyReceipt, expected, context.signal), /exact reviewed transfer inputs/);
  ledgerApi.mock.mockImplementation(async () => ledgerUpdate(completed, receiver, ledgerCommandId, '2026-12-11T10:00:01Z'));
  await assert.rejects(confirmCantonCoinTransfer(wallet, walleyReceipt, expected, context.signal), /exact reviewed transfer inputs/);
  await assert.rejects(confirmCantonCoinTransfer(wallet, {
    ...walleyReceipt, receipt: { submittedAt: 1, updateId, commandId: ledgerCommandId },
  }, expected, context.signal), /wallet receipt does not match/);
});
