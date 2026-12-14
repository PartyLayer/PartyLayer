/**
 * How a failed CIP-0103 submit request is reported, shared by every path that
 * hands a command to a wallet: the SDK's generic `prepareExecute` paths and
 * the adapters of wallets that speak CIP-0103 over their own transport
 * (WalletConnect, Send). One mapping, so -32003 means the same thing whichever
 * path carried it.
 */

import { jsonRpcError, InsufficientTrafficError, SubmissionOutcomeUnknownError, TransactionRejectedError } from './errors';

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
 * refusals. A JSON-RPC code kept at `err.error.code` counts as the error's
 * code (see {@link jsonRpcError}).
 */
function outcomeUnknownAfterDispatch(err: unknown): boolean {
  const e = err as { code?: unknown; name?: unknown; data?: { delivered?: unknown }; details?: { delivered?: unknown; submitted?: unknown } } | null;
  const code = e?.code !== undefined ? e.code : jsonRpcError(err)?.code;
  // A wallet or transport that states nothing was submitted has proven it.
  if (e?.details?.submitted === false && e.details.delivered !== true) return false;
  // -32003 is the wallet's own definite answer that the transaction did not
  // commit (see TRANSACTION_REJECTED above), not a lost reply.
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

function commandIdOf(request: unknown): string | undefined {
  const value = request && typeof request === 'object' && !Array.isArray(request)
    ? (request as { commandId?: unknown }).commandId : undefined;
  return typeof value === 'string' && value ? value : undefined;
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
  return jsonRpcError(err)?.code === TRANSACTION_REJECTED;
}

/**
 * The error a failed submit request (`prepareExecute`,
 * `prepareExecuteAndWait`) surfaces. -32003 becomes the receipt contract's
 * terminal failure: `TransactionRejectedError` (`TRANSACTION_REJECTED`, with
 * `details.transactionStatus: 'failed'`), so the client reports `tx:status
 * failed` and an app can return to review. A -32003 whose message names
 * exhausted traffic is the more specific `InsufficientTrafficError`, equally
 * definite. Anything else goes through {@link unknownIfDispatched}: an
 * ambiguous error after dispatch is SUBMISSION_OUTCOME_UNKNOWN, and a definite
 * wallet error is returned unchanged for the caller's own mapping. Never
 * retries.
 *
 * @param request The submitted payload; its `commandId` is carried on the result.
 */
export function mapSubmitError(err: unknown, request: unknown, walletId: string | undefined): unknown {
  if (!isTransactionRejected(err)) return unknownIfDispatched(err, request, walletId);
  const commandId = commandIdOf(request);
  return transactionRejected(err, { ...(walletId ? { walletId } : {}), ...(commandId ? { commandId } : {}) });
}

/**
 * The typed error for a wallet's definite -32003 answer: `TransactionRejectedError`,
 * or `InsufficientTrafficError` when the wallet's words name exhausted traffic.
 * Both carry `details.transactionStatus: 'failed'` and `rpcCode: -32003`.
 */
export function transactionRejected(err: unknown, details: Record<string, unknown> = {}): TransactionRejectedError | InsufficientTrafficError {
  const message = jsonRpcError(err)?.message || (err instanceof Error && err.message) || 'Transaction rejected';
  const all = { ...details, transactionStatus: 'failed', rpcCode: TRANSACTION_REJECTED };
  return /insufficient traffic|abovetrafficlimit/i.test(message)
    ? new InsufficientTrafficError(message, err, all)
    : new TransactionRejectedError(`Wallet reported transaction failed: ${message}`, err, all);
}

/** What a failed transaction request proves: see {@link submissionErrorOutcome}. */
export type SubmissionErrorOutcome = 'rejected' | 'failed' | 'unknown';

/**
 * Errors raised before anything reaches a wallet: nothing can commit.
 */
const NOT_SENT_CODES = new Set([
  'POPUP_BLOCKED', 'CAPABILITY_NOT_SUPPORTED', 'NETWORK_MISMATCH', 'WALLET_NOT_FOUND', 'WALLET_NOT_INSTALLED',
  'ADAPTER_NOT_REGISTERED', 'ORIGIN_NOT_ALLOWED', 'UNRESOLVED_TRANSACTION', 'INVALID_REQUEST',
]);

/**
 * What a failed transaction request (`submitTransaction`, `requestTransfer`,
 * `prepareExecute`) proves, for a UI that must not invite a resend of a
 * command that may commit:
 *
 * - `rejected`: the user declined before anything was submitted;
 * - `failed`: proven not committed (the wallet's failed or rejected verdict,
 *   or an error proving nothing was sent);
 * - `unknown`: anything else, including SUBMISSION_OUTCOME_UNKNOWN, a timeout,
 *   a transport, session or internal error. It may still commit: check its
 *   status, never resend it under a new command id.
 */
export function submissionErrorOutcome(error: unknown): SubmissionErrorOutcome {
  const e = error as { code?: unknown; details?: { transactionStatus?: unknown; submitted?: unknown } } | null;
  const code = e?.code;
  if (code === 'SUBMISSION_OUTCOME_UNKNOWN' || code === -32002) return 'unknown';
  if ((code === 4001 || code === 'USER_REJECTED') && e?.details?.submitted !== true) return 'rejected';
  const status = typeof e?.details?.transactionStatus === 'string' ? e.details.transactionStatus.toLowerCase() : undefined;
  if (status === 'failed' || status === 'rejected' || code === TRANSACTION_REJECTED) return 'failed';
  if (e?.details?.submitted === false || (typeof code === 'string' && NOT_SENT_CODES.has(code))) return 'failed';
  return 'unknown';
}
