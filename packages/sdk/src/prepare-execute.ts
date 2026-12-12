/**
 * Choosing the execute verb on the generic CIP-0103 paths.
 *
 * THE DEFECT THIS FIXES. CIP-0103 has two execute verbs, and the standard's own
 * published types (`@canton-network/core-wallet-dapp-rpc-client@1.4.0`,
 * `dist/index.d.ts:586-587`) say what each returns:
 *
 *     PrepareExecute        = (params) => Promise<Null>
 *     PrepareExecuteAndWait = (params) => Promise<PrepareExecuteAndWaitResult>
 *
 * Both generic adapters called the first and read its result as though it were
 * the second, casting a `Null` to a `TxReceipt`. Against a conformant wallet the
 * caller therefore received a receipt whose every field was `undefined`. That is
 * also why several adapters invented `transactionHash` values: the interface
 * asked for something the path could not produce.
 *
 * WHY THIS IS A NEGOTIATION AND NOT A SUBSTITUTION. `prepareExecuteAndWait` is
 * not universally implemented, and one wallet in the registry proves it.
 * OneSwap's provider dispatches `prepareExecute` and rejects everything else
 * with 4200 (`@oneswap/wallet-cip0103-adapter@0.2.0`, `dist/provider.js:93-103`);
 * it has no `prepareExecuteAndWait` at all. It is also the one wallet whose
 * `prepareExecute` returns something usable rather than null, so a straight
 * substitution would have fixed four wallets and broken the fifth.
 *
 * PartyLayer's own conformance model agrees that the awaited verb is optional:
 * `CIP0103_MANDATORY_METHODS` lists ten methods and does not include it
 * (`@partylayer/core`, `cip0103-types.ts:174-190`).
 *
 * So: prefer the awaited verb, fall back to the plain one when — and only when —
 * the wallet says it does not have it, and remember the answer per provider.
 */

import type {
  CIP0103Provider,
  LoggerAdapter,
  SubmitTransactionParams,
  TxReceipt,
} from '@partylayer/core';
import {
  assertReceiptCorrelation,
  normalizeWalletReceipt,
  SubmissionOutcomeUnknownError,
  TransportError,
} from '@partylayer/core';

/**
 * The two codes that mean "this wallet does not have that method": CIP-0103's
 * `UNSUPPORTED_METHOD` and JSON-RPC's `METHOD_NOT_FOUND`. Mirrors
 * `@partylayer/provider`'s `PROVIDER_ERRORS` (`src/errors.ts:46,61`); duplicated
 * as two literals rather than imported to avoid an SDK→provider value dependency
 * for two numbers.
 *
 * The detection is deliberately code-only. A fallback fires a SECOND submit, so
 * it must run only when the first verb provably never reached the ledger. A user
 * rejection (4001), a timeout, or any uncoded failure re-throws instead — better
 * to surface an error than to put a transaction in front of someone twice.
 */
const UNSUPPORTED_METHOD = 4200;
const METHOD_NOT_FOUND = -32601;

/**
 * CIP-0103 `TRANSACTION_REJECTED`: the wallet's definite answer that the
 * transaction did not commit. The CIP-0103 error table names it "Transaction
 * rejected." (`@canton-network/core-rpc-errors@1.19.0`, via
 * `@metamask/rpc-errors` dist/error-constants.cjs:9,60-63). Wallets raise it
 * only once the outcome is known to be a failure:
 *
 * - the official dApp SDK, when the wallet's `txChanged` reports `failed` for
 *   this command id (`@canton-network/dapp-sdk@1.8.0` dist/index.js:381-385);
 * - Loop, when the ledger rejects the command
 *   (`@fivenorth/loop-sdk@0.18.0` dist/cip103/transactions.js:98-99), while it
 *   reports a lost or unconfirmed outcome as -32002 (same file, :109,119).
 *
 * So it is reported as a terminal failure, never as an unknown outcome.
 */
const TRANSACTION_REJECTED = -32003;

/**
 * Whether a failure of the submit request leaves the outcome unknown.
 *
 * Dispatch happens inside `provider.request`: the payload is validated before
 * it, and a session owner refuses an inactive session synchronously (no code,
 * nothing sent). Once the wallet has the request, a timeout, a transport
 * failure, an internal or server JSON-RPC error, an abort, or an error marked
 * `delivered` says nothing about the ledger. Definite answers stay definite:
 * user rejection (4001), unauthorized (4100), method not found (4200/-32601),
 * invalid request/params (-32600/-32602), transaction rejected (-32003),
 * disconnected before sending (4900/4901 without `delivered`), and typed
 * refusals.
 */
function outcomeUnknownAfterDispatch(err: unknown): boolean {
  const e = err as { code?: unknown; name?: unknown; data?: { delivered?: unknown }; details?: { delivered?: unknown; submitted?: unknown } } | null;
  const code = e?.code;
  // A wallet or transport that states nothing was submitted has proven it.
  if (e?.details?.submitted === false && e.details.delivered !== true) return false;
  // -32003 is the wallet's own definite answer that the transaction did not
  // commit (see TRANSACTION_REJECTED below), not a lost reply.
  if (code === TRANSACTION_REJECTED) return false;
  // Every other code in the server-error range stays unknown. -32000 in
  // particular proves nothing: PartyLayer's own provider surface reports a
  // TIMEOUT as -32000 (`@partylayer/provider` src/error-map.ts:33), and a wallet
  // that timed out waiting for the ledger may still commit. -32603 also stays
  // unknown: Walley wraps every wallet answer in it, the user's refusal and a
  // ledger timeout alike (`@k2flabs/walley-dapp-sdk@1.2.0`
  // dist/walley-dapp-sdk.js:733-740), so the code alone cannot tell them apart.
  return !!e && (e.data?.delivered === true || e.details?.delivered === true ||
    code === 'TIMEOUT' || code === 'TRANSPORT_ERROR' || e.name === 'TimeoutError' || e.name === 'AbortError' ||
    (typeof code === 'number' && code <= -32000 && code >= -32603 && (code === -32603 || code >= -32099)));
}

function isUnsupportedMethod(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === UNSUPPORTED_METHOD || code === METHOD_NOT_FOUND;
}

/**
 * Which verb this provider turned out to support, plus whether we have already
 * said so. One instance per adapter, so the wallet is asked at most once and the
 * log appears at most once.
 */
export interface ExecuteVerbState {
  /** Resolved after the first submit; absent until then. */
  verb?: 'awaited' | 'plain';
  /** Set once a degradation has been reported, so it is reported only once. */
  logged?: boolean;
}

/** Reject contradictory wallet receipts; never retry an already accepted write. */
export function assertExecuteCorrelation(result: unknown, request: unknown, walletId?: string): void {
  const commandId = (request as { commandId?: unknown } | null)?.commandId;
  assertReceiptCorrelation(result, { commandId: typeof commandId === 'string' ? commandId : undefined, walletId });
}

/** Acknowledgement is not confirmation: missing identifiers remain absent. */
function normalizeReceipt(result: unknown, request: Record<string, unknown>, walletId: string): TxReceipt {
  return normalizeWalletReceipt(result, {
    commandId: typeof request.commandId === 'string' ? request.commandId : undefined,
    walletId,
  });
}

function reportOnce(
  state: ExecuteVerbState,
  walletId: string,
  detail: string,
  logger?: LoggerAdapter,
): void {
  if (state.logged) return;
  state.logged = true;
  logger?.warn(
    `[PartyLayer] ${walletId}: ${detail} Confirm ledger completion only when the receipt contains a real updateId.`,
  );
}

/**
 * Submit through the wallet's execute verb, preferring the one that returns a
 * result.
 *
 * Returns a populated receipt when the wallet supports `prepareExecuteAndWait`.
 * Every response is normalized to the public receipt contract. A plain null
 * acknowledgement carries no ledger identifier and must not be treated as a
 * confirmed commit. No accepted submission is retried to obtain a better receipt.
 */
export async function submitViaPrepareExecute(
  provider: CIP0103Provider,
  params: SubmitTransactionParams,
  opts: { walletId: string; state: ExecuteVerbState; logger?: LoggerAdapter },
): Promise<TxReceipt> {
  // PartyLayer owns the outer signedTx envelope; CIP-0103 receives the inner
  // PrepareExecuteParams (commands, commandId, actAs, disclosedContracts, ...).
  // Accept a direct payload from legacy untyped callers as well.
  const payload = Object.prototype.hasOwnProperty.call(params, 'signedTx') ? params.signedTx : params;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TransportError('CIP-0103 submission requires a command payload object as signedTx');
  }
  const rpcParams = payload as Record<string, unknown>;
  const { walletId, state, logger } = opts;

  if (state.verb !== 'plain') {
    let result: unknown;
    let answered = false;
    try {
      result = await provider.request<unknown>({
        method: 'prepareExecuteAndWait',
        params: rpcParams,
      });
      answered = true;
    } catch (err) {
      if (!isUnsupportedMethod(err)) throw submitFailure(err, rpcParams, walletId);
      // The wallet rejected the METHOD, so nothing was submitted and falling
      // through to the other verb cannot double-submit.
      state.verb = 'plain';
      reportOnce(
        state,
        walletId,
        'has no prepareExecuteAndWait; using prepareExecute, which the CIP-0103 types return as null.',
        logger,
      );
    }
    if (answered) {
      state.verb = 'awaited';
      // Outside the request's try: an explicit failed/rejected receipt is the
      // wallet's definite answer, never an unknown dispatch outcome.
      const receipt = normalizeReceipt(result, rpcParams, walletId);
      if (receipt.updateId) return receipt;

      // The wallet accepted the awaited verb but did not return an update id.
      // Do NOT retry the other verb: the transaction has already been submitted,
      // and a second submit is far worse than a thin receipt.
      reportOnce(
        state,
        walletId,
        'prepareExecuteAndWait returned no updateId.',
        logger,
      );
      return receipt;
    }
  }

  // A wallet without the awaited verb still gets one submission, followed by
  // a truthful receipt; an acknowledgement never invents a ledger identifier.
  let result: unknown;
  try {
    result = await provider.request<unknown>({ method: 'prepareExecute', params: rpcParams });
  } catch (err) {
    throw submitFailure(err, rpcParams, walletId);
  }
  return normalizeReceipt(result, rpcParams, walletId);
}

/**
 * The error a failed submit request should surface: SUBMISSION_OUTCOME_UNKNOWN
 * when the request may have reached the wallet and its answer proves nothing,
 * otherwise the wallet's own error unchanged. Never retries.
 */
export function unknownIfDispatched(err: unknown, request: unknown, walletId: string | undefined): unknown {
  if (err instanceof SubmissionOutcomeUnknownError || !outcomeUnknownAfterDispatch(err)) return err;
  const commandId = commandIdOf(request);
  // The cause keeps the wallet's own error; do not submit again.
  return new SubmissionOutcomeUnknownError('Submission outcome unknown; confirm on the ledger before retrying.',
    { ...(walletId ? { walletId } : {}), ...(commandId ? { commandId } : {}) }, err instanceof Error ? err : undefined);
}

/** Whether a wallet error is CIP-0103 -32003, a definite "did not commit". */
export function isTransactionRejected(err: unknown): boolean {
  return (err as { code?: unknown } | null | undefined)?.code === TRANSACTION_REJECTED;
}

function commandIdOf(request: unknown): string | undefined {
  const value = request && typeof request === 'object' && !Array.isArray(request)
    ? (request as { commandId?: unknown }).commandId : undefined;
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * The error `submitViaPrepareExecute` throws: -32003 becomes the receipt
 * contract's terminal failure (`TransportError` with
 * `details.transactionStatus: 'failed'`, as `normalizeWalletReceipt` throws for
 * an explicit `failed` result), so the client reports `tx:status failed` and
 * an app can return to review. Anything else goes through
 * {@link unknownIfDispatched}.
 */
function submitFailure(err: unknown, request: Record<string, unknown>, walletId: string): unknown {
  if (!isTransactionRejected(err)) return unknownIfDispatched(err, request, walletId);
  const commandId = commandIdOf(request);
  const message = err instanceof Error && err.message ? err.message : 'Transaction rejected';
  return new TransportError(`Wallet reported transaction failed: ${message}`, err, {
    transactionStatus: 'failed', rpcCode: TRANSACTION_REJECTED, walletId, ...(commandId ? { commandId } : {}),
  });
}
