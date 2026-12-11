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
 * Whether a failure of the submit request leaves the outcome unknown.
 *
 * Dispatch happens inside `provider.request`: the payload is validated before
 * it, and a session owner refuses an inactive session synchronously (no code,
 * nothing sent). Once the wallet has the request, a timeout, a transport
 * failure, an internal or server JSON-RPC error, an abort, or an error marked
 * `delivered` says nothing about the ledger. Definite answers stay definite:
 * user rejection (4001), unauthorized (4100), method not found (4200/-32601),
 * invalid request/params (-32600/-32602), disconnected before sending
 * (4900/4901 without `delivered`), and typed refusals.
 */
function outcomeUnknownAfterDispatch(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const value = err as { code?: unknown; name?: unknown; data?: unknown; details?: unknown };
  const delivered = (value.data as { delivered?: unknown } | undefined)?.delivered === true ||
    (value.details as { delivered?: unknown } | undefined)?.delivered === true;
  if (delivered) return true;
  if (value.code === 'TIMEOUT' || value.code === 'TRANSPORT_ERROR') return true;
  if (value.name === 'TimeoutError' || value.name === 'AbortError') return true;
  if (typeof value.code === 'number') {
    return value.code === -32603 || (value.code <= -32000 && value.code >= -32099);
  }
  return false;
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
      if (!isUnsupportedMethod(err)) throw unknownIfDispatched(err, rpcParams, walletId);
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
    throw unknownIfDispatched(err, rpcParams, walletId);
  }
  return normalizeReceipt(result, rpcParams, walletId);
}

function unknownIfDispatched(err: unknown, request: Record<string, unknown>, walletId: string): unknown {
  if (err instanceof SubmissionOutcomeUnknownError || !outcomeUnknownAfterDispatch(err)) return err;
  const commandId = typeof request.commandId === 'string' && request.commandId ? request.commandId : undefined;
  return new SubmissionOutcomeUnknownError(
    'The wallet received this transaction but its outcome is unknown. Confirm it on the ledger; do not submit it again.',
    {
      walletId,
      ...(commandId ? { commandId } : {}),
      ...(typeof (err as { code?: unknown }).code !== 'undefined' ? { originalCode: (err as { code?: unknown }).code } : {}),
      originalMessage: err instanceof Error ? err.message : String(err),
    },
    err instanceof Error ? err : undefined,
  );
}
