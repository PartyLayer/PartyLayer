import { detectNetworkMismatch, parseTokenHoldingV1, type Session, type TokenInstrumentId, type TransferIntent } from '@partylayer/core';
import type { OperationOutcome, OperationPreparationContext, PreparedOperation } from '@partylayer/react/operations';
import type { TransactionFlowRecord } from '@partylayer/react';
import { parseLedgerApiResponse, readLedgerOffset as ledgerEndOffset } from '@partylayer/sdk';
import type { CommandResolution, PartyLayerClient, WalletLedgerReader } from '@partylayer/sdk';

export const cantonCoinNetworks = {
  devnet: { label: 'Devnet', networkId: 'canton:da-devnet', scan: 'https://scan.sv-1.dev.global.canton.network.sync.global' },
  testnet: { label: 'Testnet', networkId: 'canton:da-testnet', scan: 'https://scan.sv-1.test.global.canton.network.sync.global' },
  mainnet: { label: 'Mainnet', networkId: 'canton:da-mainnet', scan: 'https://scan.sv-1.global.canton.network.sync.global' },
} as const;

export type CantonCoinNetwork = keyof typeof cantonCoinNetworks;
export type CantonCoinDeployment = typeof cantonCoinNetworks[CantonCoinNetwork];
const holdingInterface = '#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding';
const factoryInterface = '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory';
const transferReference = 'partylayer.xyz/transfer-reference';
const holdingLimit = 1000;
const expiryMs = 4 * 60_000;
const unitsPerCoin = 10_000_000_000n;

type Wallet = Pick<PartyLayerClient, 'asProvider' | 'getActiveSession' | 'ledgerApi'>;
type Json = Record<string, unknown>;
type Transfer = { sender: string; receiver: string; amount: string; instrumentId: TokenInstrumentId };

export interface ExpectedTransfer extends Transfer {
  network: CantonCoinNetwork;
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

export function supportsCantonCoinTransfer(session: Session | null, deployment: CantonCoinDeployment): boolean {
  return Boolean(session && !session.networkMismatch && !detectNetworkMismatch(deployment.networkId, session.network) &&
    session.capabilitiesSnapshot.includes('submitTransaction'));
}

async function activeWallet(wallet: Wallet, deployment: CantonCoinDeployment, partyId: string, walletId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const session = await wallet.getActiveSession();
  signal.throwIfAborted();
  if (!session || !supportsCantonCoinTransfer(session, deployment) || session.partyId !== partyId || session.walletId !== walletId) {
    throw new Error(`Connect the same ${deployment.label} wallet with transaction and ledger access.`);
  }
  return session;
}

async function nativeLedgerProvider(wallet: Wallet, networkId: string, partyId: string) {
  const provider = wallet.asProvider();
  const status = record(await provider.request({ method: 'status' }));
  const providerId = record(status?.provider)?.id;
  const reported = record(status?.network)?.networkId;
  if (!identifier(providerId) || providerId === 'partylayer' || record(status?.connection)?.isConnected !== true) {
    throw new Error('The wallet did not expose an authorized ledger connection.');
  }
  if (status?.network != null && (typeof reported !== 'string' || detectNetworkMismatch(networkId, reported))) {
    throw new Error('The wallet reports a different network for the ledger read.');
  }
  const account = record(await provider.request({ method: 'getPrimaryAccount' }));
  if (account?.partyId !== partyId) throw new Error('The wallet reports a different account for the ledger read.');
  return provider;
}

function ledgerReader(wallet: Wallet, deployment: CantonCoinDeployment, session: Session, signal: AbortSignal) {
  return async (resource: string, body?: Json, limit = holdingLimit) => {
    const checkSession = async () => {
      const current = await activeWallet(wallet, deployment, session.partyId, session.walletId, signal);
      if (current.sessionId !== session.sessionId) throw new Error('Wallet session changed during the ledger read.');
    };
    signal.throwIfAborted();
    const request = async (): Promise<unknown> => {
      await checkSession();
      const query = resource === '/v2/state/active-contracts' ? { limit } : undefined;
      // Catalog flags describe integration knowledge. An announced wallet can
      // expose the standard read method even when it has no catalog entry.
      const value = session.capabilitiesSnapshot.includes('ledgerApi')
        ? await wallet.ledgerApi({ resource, requestMethod: body ? 'POST' : 'GET',
          ...(body ? { body } : {}), ...(query ? { query } : {}) })
        : await (await nativeLedgerProvider(wallet, deployment.networkId, session.partyId)).request({ method: 'ledgerApi', params: {
          resource, requestMethod: body ? 'post' : 'get',
          ...(body ? { body } : {}), ...(query ? { query } : {}),
        } });
      await checkSession();
      // The SDK's parser accepts every envelope the wallet ledger readers do,
      // including transport metadata beside the body, and fails on non-2xx.
      return parseLedgerApiResponse(value);
    };
    let stop: (() => void) | undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
    });
    try { return await Promise.race([request(), cancelled]); }
    finally { if (stop) signal.removeEventListener('abort', stop); }
  };
}

export async function verifyMainnetTransferWallet(wallet: Wallet, partyId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const provider = wallet.asProvider();
  const [statusResult, networkResult, account] = await Promise.all([
    provider.request({ method: 'status' }),
    provider.request({ method: 'getActiveNetwork' }),
    provider.request({ method: 'getPrimaryAccount' }),
  ]);
  const status = record(statusResult);
  const observed = record(networkResult)?.networkId;
  const reported = record(status?.network)?.networkId;
  const providerId = record(status?.provider)?.id;
  const expected = cantonCoinNetworks.mainnet.networkId;
  if (record(status?.connection)?.isConnected !== true || !identifier(providerId) || providerId === 'partylayer' ||
      typeof reported !== 'string' || typeof observed !== 'string' ||
      detectNetworkMismatch(expected, reported) || detectNetworkMismatch(expected, observed)) {
    throw new Error('The connected wallet must report Mainnet to approve this transfer.');
  }
  if (record(account)?.partyId !== partyId) {
    throw new Error('The Mainnet wallet account changed. Reconnect and review the transfer again.');
  }
  signal.throwIfAborted();
}

export async function readCantonCoinInstrument(network: CantonCoinNetwork, signal: AbortSignal): Promise<TokenInstrumentId> {
  const { label, scan } = cantonCoinNetworks[network];
  const response = await fetch(`${scan}/registry/metadata/v1/info`, {
    signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw new Error(`${label} Scan could not load the Canton Coin issuer (HTTP ${response.status}).`);
  const admin = record(await response.json())?.adminId;
  if (!isParty(admin)) throw new Error(`${label} Scan returned an invalid Canton Coin issuer.`);
  return { admin, id: 'Amulet' };
}

async function readLedgerOffset(read: ReturnType<typeof ledgerReader>): Promise<number> {
  const end = await read('/v2/state/ledger-end');
  try {
    // `offset`, `Offset` or `ledgerEnd.offset`, as a number or digit string.
    return ledgerEndOffset(end);
  } catch {
    throw new Error('The wallet ledger returned an unsupported offset.');
  }
}

export async function verifyTransferWalletAccess(
  wallet: Wallet, network: CantonCoinNetwork, walletId: string, partyId: string, signal: AbortSignal,
): Promise<void> {
  const deployment = cantonCoinNetworks[network];
  const session = await activeWallet(wallet, deployment, partyId, walletId, signal);
  const read = ledgerReader(wallet, deployment, session, signal);
  const offset = await readLedgerOffset(read);
  const snapshot = await read('/v2/state/active-contracts', holdingReadBody(partyId, offset), 1);
  const rows = Array.isArray(snapshot) ? snapshot : record(snapshot)?.activeContracts;
  if (!Array.isArray(rows)) throw new Error('The wallet did not return an active holdings response.');
  if (rows.length > 0) readHolding(rows[0], partyId);
}

/**
 * The read-only request for a party's token standard holdings at a ledger
 * offset, for `useLedgerApi()`: the HoldingV1 interface by its package-name
 * selector, at most `holdingLimit` rows.
 */
export function holdingsRequest(partyId: string, offset: number) {
  return {
    requestMethod: 'POST' as const,
    resource: '/v2/state/active-contracts',
    query: { limit: holdingLimit },
    body: holdingReadBody(partyId, offset),
  };
}

/**
 * The holdings in a `holdingsRequest` answer, each checked to belong to the
 * party. Throws on an unknown shape or an answer that may be incomplete, so a
 * partial list is never shown as the balance.
 */
export function parseHoldingsSnapshot(result: unknown, partyId: string): { cid: string; holding: ReturnType<typeof parseTokenHoldingV1> }[] {
  const snapshot = parseLedgerApiResponse(result);
  const wrapped = record(snapshot);
  const rows = Array.isArray(snapshot) ? snapshot : wrapped?.activeContracts;
  if (!Array.isArray(rows)) throw new Error('The wallet did not return an active holdings response.');
  if (rows.length >= holdingLimit || wrapped?.nextPageToken || wrapped?.truncated === true || wrapped?.hasMore === true || wrapped?.complete === false) {
    throw new Error('The wallet returned more holdings than one read covers.');
  }
  return rows.map(row => readHolding(row, partyId));
}

function holdingReadBody(partyId: string, offset: number): Json {
  return {
    activeAtOffset: offset,
    eventFormat: {
      filtersByParty: { [partyId]: { cumulative: [{ identifierFilter: {
        InterfaceFilter: { value: { interfaceId: holdingInterface, includeInterfaceView: true } },
      } }] } },
      verbose: false,
    },
  };
}

/** The created event of an active-contracts row, in the shapes the SDK's wallet reader accepts. */
function createdEventOf(row: unknown): Json | undefined {
  const value = record(row);
  if (value && !('contractEntry' in value) && ('createdEvent' in value || 'created_event' in value)) {
    // Some wallet proxies return flat rows. Two spellings at once is ambiguous.
    if ('createdEvent' in value && 'created_event' in value) return undefined;
    return record(value.createdEvent ?? value.created_event);
  }
  const entry = record(value?.contractEntry);
  return record(record(entry?.JsActiveContract)?.createdEvent);
}

function readHolding(row: unknown, partyId: string) {
  const created = createdEventOf(row);
  const cid = created?.contractId;
  const views = created?.interfaceViews ?? created?.interface_views;
  if (!identifier(cid) || !Array.isArray(views)) throw new Error('Invalid holding contract in the wallet snapshot.');
  const matched = views.map(record).filter(view =>
    typeof view?.interfaceId === 'string' && view.interfaceId.endsWith(':Splice.Api.Token.HoldingV1:Holding'));
  if (matched.length !== 1 || record(matched[0]?.viewStatus)?.code !== 0) {
    throw new Error('The wallet did not return a valid Canton Coin holding view.');
  }
  const holding = parseTokenHoldingV1(matched[0]?.viewValue);
  if (holding.owner !== partyId) throw new Error('The wallet returned a holding for another party.');
  return { cid, holding };
}

function selectHoldings(value: unknown, intent: Transfer, amount: bigint) {
  const wrapped = record(value);
  const rows = Array.isArray(value) ? value : wrapped?.activeContracts;
  if (!Array.isArray(rows) || rows.length >= holdingLimit || wrapped?.nextPageToken ||
      wrapped?.truncated === true || wrapped?.hasMore === true || wrapped?.complete === false) {
    throw new Error('The wallet did not return a complete holdings snapshot.');
  }

  const seen = new Set<string>();
  const spendable: { cid: string; balance: bigint }[] = [];
  for (const row of rows) {
    const { cid, holding } = readHolding(row, intent.sender);
    if (seen.has(cid)) throw new Error('The wallet returned a duplicate holding.');
    seen.add(cid);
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
  throw new Error('Insufficient unlocked Canton Coin for the requested transfer.');
}

export async function prepareCantonCoinTransfer(
  wallet: Wallet, network: CantonCoinNetwork, input: TransferIntent, context: OperationPreparationContext,
): Promise<{ prepared: PreparedOperation; expected: ExpectedTransfer }> {
  const deployment = cantonCoinNetworks[network];
  const { label, scan } = deployment;
  const amount = units(input.amount);
  if (detectNetworkMismatch(deployment.networkId, context.networkId) || input.instrumentId.id !== 'Amulet' || !isParty(input.instrumentId.admin)) {
    throw new Error(`This page only prepares Canton Coin transfers on ${label}.`);
  }
  if (!isParty(input.receiver) || !isParty(context.partyId) || input.receiver === context.partyId) {
    throw new Error(`Enter the full party ID of a second ${label} wallet you control.`);
  }
  if (!amount || amount > unitsPerCoin) throw new Error('Enter an amount greater than zero and at most 1 CC.');

  const { signal, partyId, walletId, commandId } = context;
  const session = await activeWallet(wallet, deployment, partyId, walletId, signal);
  if (network === 'mainnet') await verifyMainnetTransferWallet(wallet, partyId, signal);
  const instrument = await readCantonCoinInstrument(network, signal);
  if (input.instrumentId.admin !== instrument.admin) throw new Error(`The Canton Coin issuer changed on ${label}. Refresh the page before reviewing.`);
  const read = ledgerReader(wallet, deployment, session, signal);
  const offset = await readLedgerOffset(read);
  const transfer = { sender: partyId, receiver: input.receiver, amount: input.amount, instrumentId: instrument };
  const holdings = await read('/v2/state/active-contracts', holdingReadBody(partyId, offset));
  const inputHoldingCids = selectHoldings(holdings, transfer, amount);
  const now = Date.now();
  const expiresAt = now + expiryMs;
  const requestedAt = new Date(now).toISOString();
  const executeBefore = new Date(expiresAt).toISOString();
  const choiceArguments = {
    expectedAdmin: instrument.admin,
    transfer: { ...transfer, inputHoldingCids, lock: null, requestedAt, executeBefore, meta: { values: {} } },
    // Bind the review ID into the exercised CIP-0056 choice, independently of
    // the submitting wallet or participant's command ID.
    extraArgs: { context: { values: {} }, meta: { values: { [transferReference]: commandId } } },
  };
  const response = await fetch(`${scan}/registry/transfer-instruction/v1/transfer-factory`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ choiceArguments, excludeDebugFields: true }),
    signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw new Error(`${label} Scan could not prepare the transfer (HTTP ${response.status}). Check the recipient and available balance.`);
  const factory = record(await response.json());
  const factoryId = factory?.factoryId;
  const choiceContext = record(factory?.choiceContext);
  const contextData = record(choiceContext?.choiceContextData);
  const disclosures = choiceContext?.disclosedContracts;
  if (!identifier(factoryId) || !contextData || !Array.isArray(disclosures)) throw new Error(`${label} Scan returned an incomplete transfer context.`);
  const disclosedContracts = disclosures.map(raw => {
    const item = record(raw);
    if (!identifier(item?.templateId) || !identifier(item?.contractId) ||
        typeof item?.createdEventBlob !== 'string' || !item.createdEventBlob || !identifier(item?.synchronizerId)) {
      throw new Error(`${label} Scan returned an invalid disclosed contract.`);
    }
    return { templateId: item.templateId, contractId: item.contractId, createdEventBlob: item.createdEventBlob, synchronizerId: item.synchronizerId };
  });
  return {
    expected: { ...transfer, network, commandId, factoryId, requestedAt, executeBefore, inputHoldingCids },
    // The ledger end read before anything is submitted: a later completions
    // lookup, including one after a reload, searches only after it.
    prepared: { expiresAt, beginExclusive: offset, parameters: { signedTx: {
      commandId, actAs: [partyId], readAs: [], disclosedContracts,
      commands: [{ ExerciseCommand: {
        templateId: factoryInterface, contractId: factoryId, choice: 'TransferFactory_Transfer',
        choiceArgument: { ...choiceArguments, extraArgs: { ...choiceArguments.extraArgs, context: contextData } },
      } }],
    } } },
  };
}

const isUpdateId = (value: unknown): value is string => typeof value === 'string' && /^1220[\da-f]{64}$/i.test(value);

/**
 * The Canton update id to verify for a submitted transfer: the receipt's (the
 * transaction flow also adds one the wallet pushed later for the same command),
 * or one a completions lookup found. Undefined means the outcome is still
 * unknown; the caller must not send again.
 */
export function transferUpdateId(transaction: TransactionFlowRecord, reportedUpdateId?: string): string | undefined {
  const fromReceipt = transaction.receipt?.updateId;
  if (isUpdateId(fromReceipt)) return fromReceipt;
  return isUpdateId(reportedUpdateId) ? reportedUpdateId : undefined;
}

/**
 * Read-only: look up the ledger completion of a transfer the wallet only
 * acknowledged (no update id on the receipt, as with Loop), searching
 * completions after the ledger end read before submission. Never submits.
 */
export function resolveAcknowledgedTransfer(
  reader: Pick<WalletLedgerReader, 'resolveCommand'>, expected: ExpectedTransfer, beginExclusive: number, signal: AbortSignal,
): Promise<CommandResolution> {
  return reader.resolveCommand({ commandId: expected.commandId, beginExclusive, signal });
}

export async function confirmCantonCoinTransfer(
  wallet: Wallet, transaction: TransactionFlowRecord, expected: ExpectedTransfer, signal: AbortSignal, reportedUpdateId?: string,
): Promise<OperationOutcome> {
  const deployment = cantonCoinNetworks[expected.network];
  const updateId = transferUpdateId(transaction, reportedUpdateId);
  if (!updateId) throw new Error('The wallet has not supplied a Canton ledger update ID. Check the wallet activity before sending again.');
  if (transaction.updateId !== undefined && transaction.updateId !== updateId) {
    throw new Error('The transaction contains conflicting ledger update IDs.');
  }
  if (detectNetworkMismatch(deployment.networkId, transaction.networkId) || transaction.partyId !== expected.sender || transaction.commandId !== expected.commandId ||
      (transaction.receipt?.commandId && transaction.receipt.commandId !== expected.commandId)) {
    throw new Error('The wallet receipt does not match the reviewed transfer.');
  }
  const session = await activeWallet(wallet, deployment, transaction.partyId, transaction.walletId, signal);
  const read = ledgerReader(wallet, deployment, session, signal);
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
  const metadata = record(record(record(choice?.extraArgs)?.meta)?.values);
  if (metadata?.[transferReference] !== expected.commandId || !matchesReviewedInputs(transfer, expected)) {
    throw new Error('The ledger did not return the exact reviewed transfer inputs and reference.');
  }
  const output = record(record(exercise?.exerciseResult)?.output);
  const value = record(output?.value);
  const holdings = value?.receiverHoldingCids;
  const status = output?.tag === 'TransferInstructionResult_Completed' &&
      Array.isArray(holdings) && holdings.length > 0 && holdings.every(identifier) ? 'completed'
    : output?.tag === 'TransferInstructionResult_Pending' && identifier(value?.transferInstructionCid) ? 'pendingWorkflow'
    : output?.tag === 'TransferInstructionResult_Failed' ? 'failed' : undefined;
  if (!status) throw new Error('The ledger did not expose the transfer outcome.');
  return { sourceId: 'wallet-ledger', walletId: transaction.walletId, partyId: transaction.partyId,
    networkId: deployment.networkId, commandId: expected.commandId, updateId, status };
}

/**
 * The reviewed lock and time window must match exactly. Input holdings are
 * advisory: a wallet may re-select unlocked inputs of the same instrument (the
 * ledger checks they belong to the sender and cover the amount), so only their
 * presence is required. Sender, receiver, amount, instrument and the review
 * reference are checked by the caller.
 */
function matchesReviewedInputs(transfer: Json, expected: ExpectedTransfer): boolean {
  const sameTime = (actual: unknown, reviewed: string) => {
    const normalize = (value: string) => value.replace(/(\.\d*?)0+Z$/, '$1Z').replace(/\.Z$/, 'Z');
    return typeof actual === 'string' && normalize(actual) === normalize(reviewed);
  };
  const inputs = transfer.inputHoldingCids;
  return (transfer.lock === undefined || transfer.lock === null) && sameTime(transfer.requestedAt, expected.requestedAt) && sameTime(transfer.executeBefore, expected.executeBefore) &&
    Array.isArray(inputs) && inputs.length > 0 && inputs.every(identifier);
}

const reviewLimit = 50;
const reviewMaxAgeMs = 7 * 24 * 60 * 60_000;

function expectedTransfer(value: unknown, network: CantonCoinNetwork): ExpectedTransfer | undefined {
  const item = record(value);
  const instrument = record(item?.instrumentId);
  const inputs = item?.inputHoldingCids;
  const time = (entry: unknown) => typeof entry === 'string' && Number.isFinite(Date.parse(entry));
  if (!item || item.network !== network || !isParty(item.sender) || !isParty(item.receiver) || units(item.amount) === undefined ||
      !isParty(instrument?.admin) || instrument.id !== 'Amulet' || !identifier(item.commandId) || !identifier(item.factoryId) ||
      !time(item.requestedAt) || !time(item.executeBefore) || !Array.isArray(inputs) || !inputs.every(identifier)) {
    return undefined;
  }
  return {
    sender: item.sender, receiver: item.receiver, amount: item.amount as string,
    instrumentId: { admin: instrument.admin as string, id: 'Amulet' }, network,
    commandId: item.commandId, factoryId: item.factoryId,
    requestedAt: item.requestedAt as string, executeBefore: item.executeBefore as string, inputHoldingCids: inputs as string[],
  };
}

/**
 * Reviewed transfers kept in browser storage, so a transfer whose outcome is
 * unknown can still be checked against its review after a reload. Only the
 * review is stored, never the command or a signature. Storage is untrusted:
 * entries are validated on read, and an entry only narrows what a ledger
 * update must match; it can never make a transfer confirm on its own.
 */
export function createReviewedTransferStore(
  storage: Pick<Storage, 'getItem' | 'setItem'>, network: CantonCoinNetwork,
) {
  const key = `partylayer-transfer-lab:${network}:reviews`;
  const read = (): ExpectedTransfer[] => {
    try {
      const raw = storage.getItem(key);
      const list = raw && raw.length <= 1_000_000 ? JSON.parse(raw) : [];
      const now = Date.now();
      return Array.isArray(list) ? list.map(entry => expectedTransfer(entry, network))
        .filter((entry): entry is ExpectedTransfer => !!entry && Date.parse(entry.executeBefore) > now - reviewMaxAgeMs) : [];
    } catch { return []; }
  };
  return {
    save(transfer: ExpectedTransfer): void {
      try {
        const kept = read().filter(entry => entry.commandId !== transfer.commandId);
        storage.setItem(key, JSON.stringify([transfer, ...kept].slice(0, reviewLimit)));
      } catch { /* Storage is best effort; it never affects a wallet write. */ }
    },
    load(commandId: string): ExpectedTransfer | undefined {
      return read().find(entry => entry.commandId === commandId);
    },
  };
}
