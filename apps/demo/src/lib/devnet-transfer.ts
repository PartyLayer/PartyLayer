import { detectNetworkMismatch, parseTokenHoldingV1, type Session, type TokenInstrumentId, type TransferIntent } from '@partylayer/core';
import type { OperationOutcome, OperationPreparationContext, PreparedOperation } from '@partylayer/react/operations';
import type { TransactionFlowRecord } from '@partylayer/react';
import type { PartyLayerClient } from '@partylayer/sdk';

export const DEVNET = 'canton:da-devnet';
const scan = 'https://scan.sv-1.dev.global.canton.network.sync.global';
const holdingInterface = '#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding';
const factoryInterface = '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory';
const expiryMs = 4 * 60_000;
const unitsPerCoin = 10_000_000_000n;

type Wallet = Pick<PartyLayerClient, 'getActiveSession' | 'ledgerApi'>;
type Json = Record<string, unknown>;
type Transfer = { sender: string; receiver: string; amount: string; instrumentId: TokenInstrumentId };

export interface ExpectedTransfer extends Transfer {
  commandId: string;
  factoryId: string;
  requestedAt: string;
  executeBefore: string;
  inputHoldingCids: readonly string[];
}

function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 2048 && !/\s|\p{Cc}/u.test(value);
}

function isParty(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.-]+::1220[\da-f]{64}$/i.test(value);
}

function units(value: unknown): bigint | undefined {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,27})(?:\.\d{1,10})?$/.test(value)) return undefined;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * unitsPerCoin + BigInt(fraction.padEnd(10, '0'));
}

export function supportsDevnetTransfer(session: Session | null): boolean {
  return Boolean(session && !session.networkMismatch && !detectNetworkMismatch(DEVNET, session.network) &&
    session.capabilitiesSnapshot.includes('submitTransaction') && session.capabilitiesSnapshot.includes('ledgerApi'));
}

async function activeWallet(wallet: Wallet, partyId: string, walletId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const session = await wallet.getActiveSession();
  signal.throwIfAborted();
  if (!session || !supportsDevnetTransfer(session) || session.partyId !== partyId || session.walletId !== walletId) {
    throw new Error('Connect the same Devnet wallet with transaction and ledger access.');
  }
  return session;
}

function ledgerReader(wallet: Wallet, session: Session, signal: AbortSignal) {
  return async (resource: string, body?: Json) => {
    const checkSession = async () => {
      const current = await activeWallet(wallet, session.partyId, session.walletId, signal);
      if (current.sessionId !== session.sessionId) throw new Error('Wallet session changed during the ledger read.');
    };
    await checkSession();
    const { response } = await wallet.ledgerApi({
      resource, requestMethod: body ? 'POST' : 'GET', ...(body ? { body } : {}),
    });
    await checkSession();
    let value: unknown = response;
    for (let depth = 0; depth < 4; depth++) {
      if (typeof value === 'string') value = JSON.parse(value);
      const wrapped = record(value);
      const keys = wrapped ? Object.keys(wrapped) : [];
      if (keys.length !== 1 || !['body', 'result', 'response'].includes(keys[0])) return value;
      value = wrapped?.[keys[0]];
    }
    throw new Error('Unsupported ledger response.');
  };
}

export async function readDevnetInstrument(signal: AbortSignal): Promise<TokenInstrumentId> {
  const response = await fetch(`${scan}/registry/metadata/v1/info`, {
    signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw new Error(`Devnet Scan could not load the Canton Coin issuer (HTTP ${response.status}).`);
  const admin = record(await response.json())?.adminId;
  if (!isParty(admin)) throw new Error('Devnet Scan returned an invalid Canton Coin issuer.');
  return { admin, id: 'Amulet' };
}

function selectHoldings(value: unknown, intent: Transfer, amount: bigint) {
  const wrapped = record(value);
  const rows = Array.isArray(value) ? value : wrapped?.activeContracts;
  if (!Array.isArray(rows) || rows.length >= 1000 || wrapped?.nextPageToken) {
    throw new Error('The wallet did not return a complete holdings snapshot.');
  }

  const seen = new Set<string>();
  const spendable: { cid: string; balance: bigint }[] = [];
  for (const row of rows) {
    const entry = record(record(row)?.contractEntry);
    const created = record(record(entry?.JsActiveContract)?.createdEvent);
    const cid = created?.contractId;
    const views = created?.interfaceViews ?? created?.interface_views;
    if (!identifier(cid) || seen.has(cid) || !Array.isArray(views)) throw new Error('Invalid holding contract in the wallet snapshot.');
    seen.add(cid);
    const matched = views.map(record).filter(view =>
      typeof view?.interfaceId === 'string' && view.interfaceId.endsWith(':Splice.Api.Token.HoldingV1:Holding'));
    if (matched.length !== 1 || record(matched[0]?.viewStatus)?.code !== 0) {
      throw new Error('The wallet did not return a valid Canton Coin holding view.');
    }
    const holding = parseTokenHoldingV1(matched[0]?.viewValue);
    if (holding.owner !== intent.sender) throw new Error('The wallet returned a holding for another party.');
    if (!holding.lock && holding.instrumentId.admin === intent.instrumentId.admin && holding.instrumentId.id === intent.instrumentId.id) {
      const balance = units(holding.amount);
      if (balance && balance > 0n) spendable.push({ cid, balance });
    }
  }

  const inputs: string[] = [];
  let available = 0n;
  // Largest first limits the number of inputs needed for the test amount.
  for (const { cid, balance } of spendable.sort((a, b) => a.balance === b.balance ? 0 : a.balance > b.balance ? -1 : 1)) {
    inputs.push(cid);
    available += balance;
    if (available >= amount) return inputs;
  }
  throw new Error('Insufficient unlocked Devnet Canton Coin. Fund this test wallet and try again.');
}

export async function prepareDevnetTransfer(
  wallet: Wallet, instrument: TokenInstrumentId, input: TransferIntent, context: OperationPreparationContext,
): Promise<{ prepared: PreparedOperation; expected: ExpectedTransfer }> {
  const amount = units(input.amount);
  if (detectNetworkMismatch(DEVNET, context.networkId) || instrument.id !== 'Amulet' || !isParty(instrument.admin) ||
      input.instrumentId.admin !== instrument.admin || input.instrumentId.id !== instrument.id) {
    throw new Error('This test only prepares Devnet Canton Coin transfers.');
  }
  if (!isParty(input.receiver) || !isParty(context.partyId) || input.receiver === context.partyId) {
    throw new Error('Enter the full party ID of a second Devnet wallet you control.');
  }
  if (!amount || amount > unitsPerCoin) throw new Error('Enter a test amount greater than zero and at most 1 CC.');

  const { signal, partyId, walletId, commandId } = context;
  const session = await activeWallet(wallet, partyId, walletId, signal);
  const read = ledgerReader(wallet, session, signal);
  const rawOffset = record(await read('/v2/state/ledger-end'))?.offset;
  const offset = typeof rawOffset === 'string' && /^\d+$/.test(rawOffset) ? Number(rawOffset) : rawOffset;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('Devnet ledger returned an unsupported offset.');
  }
  const transfer = { sender: partyId, receiver: input.receiver, amount: input.amount, instrumentId: instrument };
  const holdings = await read('/v2/state/active-contracts', {
    activeAtOffset: offset,
    eventFormat: {
      filtersByParty: { [partyId]: { cumulative: [{ identifierFilter: {
        InterfaceFilter: { value: { interfaceId: holdingInterface, includeInterfaceView: true } },
      } }] } },
      verbose: false,
    },
  });
  const inputHoldingCids = selectHoldings(holdings, transfer, amount);
  const now = Date.now();
  const expiresAt = now + expiryMs;
  const requestedAt = new Date(now).toISOString();
  const executeBefore = new Date(expiresAt).toISOString();
  const choiceArguments = {
    expectedAdmin: instrument.admin,
    transfer: { ...transfer, inputHoldingCids, lock: null, requestedAt, executeBefore, meta: { values: {} } },
    extraArgs: { context: { values: {} }, meta: { values: {} } },
  };
  const response = await fetch(`${scan}/registry/transfer-instruction/v1/transfer-factory`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ choiceArguments, excludeDebugFields: true }),
    signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw new Error(`Devnet Scan could not prepare the transfer (HTTP ${response.status}). Check the recipient and available balance.`);
  const factory = record(await response.json());
  const factoryId = factory?.factoryId;
  const choiceContext = record(factory?.choiceContext);
  const contextData = record(choiceContext?.choiceContextData);
  const disclosures = choiceContext?.disclosedContracts;
  if (!identifier(factoryId) || !contextData || !Array.isArray(disclosures)) throw new Error('Devnet Scan returned an incomplete transfer context.');
  const disclosedContracts = disclosures.map(raw => {
    const item = record(raw);
    if (!identifier(item?.templateId) || !identifier(item?.contractId) ||
        typeof item?.createdEventBlob !== 'string' || !item.createdEventBlob || !identifier(item?.synchronizerId)) {
      throw new Error('Devnet Scan returned an invalid disclosed contract.');
    }
    return { templateId: item.templateId, contractId: item.contractId, createdEventBlob: item.createdEventBlob, synchronizerId: item.synchronizerId };
  });
  return {
    expected: { ...transfer, commandId, factoryId, requestedAt, executeBefore, inputHoldingCids },
    prepared: { expiresAt, parameters: { signedTx: {
      commandId, actAs: [partyId], readAs: [], disclosedContracts,
      commands: [{ ExerciseCommand: {
        templateId: factoryInterface, contractId: factoryId, choice: 'TransferFactory_Transfer',
        choiceArgument: { ...choiceArguments, extraArgs: { ...choiceArguments.extraArgs, context: contextData } },
      } }],
    } } },
  };
}

export async function confirmDevnetTransfer(
  wallet: Wallet, transaction: TransactionFlowRecord, expected: ExpectedTransfer, signal: AbortSignal,
): Promise<OperationOutcome> {
  const updateId = transaction.receipt?.updateId;
  if (!updateId || !/^1220[\da-f]{64}$/i.test(updateId)) throw new Error('The wallet has not supplied a Canton ledger update ID. Check the wallet activity before sending again.');
  if (detectNetworkMismatch(DEVNET, transaction.networkId) || transaction.partyId !== expected.sender || transaction.commandId !== expected.commandId ||
      (transaction.receipt?.commandId && transaction.receipt.commandId !== expected.commandId)) {
    throw new Error('The wallet receipt does not match the reviewed transfer.');
  }
  const session = await activeWallet(wallet, transaction.partyId, transaction.walletId, signal);
  const read = ledgerReader(wallet, session, signal);
  const result = record(await read('/v2/updates/update-by-id', {
    updateId,
    updateFormat: { includeTransactions: {
      eventFormat: { filtersByParty: { [session.partyId]: { cumulative: [
        { identifierFilter: { InterfaceFilter: { value: { interfaceId: factoryInterface, includeInterfaceView: false } } } },
      ] } }, verbose: false },
      transactionShape: 'TRANSACTION_SHAPE_LEDGER_EFFECTS',
    } },
  }));
  const tx = record(record(record(result?.update)?.Transaction)?.value);
  if (!tx || !Array.isArray(tx.events)) throw new Error('The wallet did not return a ledger transaction with events.');
  if (tx.updateId !== updateId) throw new Error('The ledger returned a different update ID.');
  // The JSON Ledger API can omit commandId for a party other than the submitter.
  const commandIdHidden = tx.commandId === undefined || tx.commandId === '';
  if (!commandIdHidden && tx.commandId !== expected.commandId) {
    throw new Error('The ledger update does not match the original command.');
  }
  const exercises = tx.events.map(event => {
    const exercise = record(record(event)?.ExercisedEvent);
    return typeof exercise?.choice === 'string' ? exercise : record(exercise?.value);
  }).filter(exercise => exercise?.contractId === expected.factoryId && exercise.choice === 'TransferFactory_Transfer');
  const exercise = exercises[0];
  const choice = record(exercise?.choiceArgument);
  const transfer = record(choice?.transfer);
  const instrument = record(transfer?.instrumentId);
  if (exercises.length !== 1 || choice?.expectedAdmin !== expected.instrumentId.admin ||
      transfer?.sender !== expected.sender || transfer.receiver !== expected.receiver ||
      units(transfer.amount) !== units(expected.amount) || instrument?.admin !== expected.instrumentId.admin || instrument.id !== expected.instrumentId.id) {
    throw new Error('The ledger transfer does not match the reviewed sender, recipient, instrument and amount.');
  }
  if (commandIdHidden && !matchesReviewedInputs(transfer, expected)) {
    throw new Error('The ledger did not expose the command ID or the exact reviewed transfer inputs.');
  }
  const output = record(record(exercise?.exerciseResult)?.output);
  const status = output?.tag === 'TransferInstructionResult_Completed' ? 'completed'
    : output?.tag === 'TransferInstructionResult_Pending' ? 'pendingWorkflow'
    : output?.tag === 'TransferInstructionResult_Failed' ? 'failed' : undefined;
  if (!status) throw new Error('The ledger did not expose the transfer outcome.');
  return { sourceId: 'devnet-wallet-ledger', walletId: transaction.walletId, partyId: transaction.partyId,
    networkId: DEVNET, commandId: expected.commandId, updateId, status };
}

function matchesReviewedInputs(transfer: Json, expected: ExpectedTransfer): boolean {
  const sameTime = (actual: unknown, reviewed: string) => {
    const normalize = (value: string) => value.replace(/(\.\d*?)0+Z$/, '$1Z').replace(/\.Z$/, 'Z');
    return typeof actual === 'string' && normalize(actual) === normalize(reviewed);
  };
  const inputs = transfer.inputHoldingCids;
  return sameTime(transfer.requestedAt, expected.requestedAt) && sameTime(transfer.executeBefore, expected.executeBefore) &&
    Array.isArray(inputs) && inputs.length === expected.inputHoldingCids.length &&
    expected.inputHoldingCids.every((cid, index) => cid === inputs[index]);
}
