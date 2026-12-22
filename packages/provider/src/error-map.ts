/**
 * Bidirectional error mapping between PartyLayer ErrorCode and CIP-0103 numeric codes
 *
 * This module ensures no PartyLayer internals leak through the Provider surface,
 * and provides a reverse path for the bridge.
 */

import { jsonRpcError, PartyLayerError, RateLimitedError, rateLimitSignal, SubmissionOutcomeUnknownError, TransactionRejectedError, type ErrorCode } from '@partylayer/core';
import { ProviderRpcError, RPC_ERRORS, JSON_RPC_ERRORS } from './errors';

// ─── PartyLayer ErrorCode → CIP-0103 numeric code ──────────────────────────

// SYNCHRONIZER_ERROR is intentionally absent from this map. CIP-0103 defines no
// dedicated synchronizer code, so per the kit level, no wire mapping policy it is not
// mapped here and falls through to the INTERNAL_ERROR default in toProviderRpcError
// below. The map is Partial for that reason alone; no existing entry changes.
const ERROR_CODE_TO_RPC: Partial<Record<ErrorCode, number>> = {
  USER_REJECTED: RPC_ERRORS.USER_REJECTED,
  WALLET_NOT_FOUND: JSON_RPC_ERRORS.RESOURCE_NOT_FOUND,
  // Client-side config gap (the walletId refers to an unwired discovery adapter),
  // not a missing resource → INVALID_PARAMS, distinct from WALLET_NOT_FOUND.
  ADAPTER_NOT_REGISTERED: JSON_RPC_ERRORS.INVALID_PARAMS,
  WALLET_NOT_INSTALLED: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  ORIGIN_NOT_ALLOWED: RPC_ERRORS.UNAUTHORIZED,
  SESSION_EXPIRED: RPC_ERRORS.DISCONNECTED,
  CAPABILITY_NOT_SUPPORTED: RPC_ERRORS.UNSUPPORTED_METHOD,
  TRANSPORT_ERROR: JSON_RPC_ERRORS.INTERNAL_ERROR,
  REGISTRY_FETCH_FAILED: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  REGISTRY_VERIFICATION_FAILED: JSON_RPC_ERRORS.INTERNAL_ERROR,
  REGISTRY_SCHEMA_INVALID: JSON_RPC_ERRORS.INTERNAL_ERROR,
  INTERNAL_ERROR: JSON_RPC_ERRORS.INTERNAL_ERROR,
  NETWORK_MISMATCH: JSON_RPC_ERRORS.INVALID_INPUT,
  // A wait that ran out: the reference dApp SDK reports it as -32002
  // (`rpcErrors.resourceUnavailable`, @canton-network/dapp-sdk 1.12.0
  // dist/index.js:319-322). -32000 means invalid input. `data.originalCode`
  // keeps TIMEOUT apart from the other -32002 causes.
  TIMEOUT: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  // Traffic allowance exhausted maps to the spec's limit-exceeded code. CIP-0103's
  // own table lists -32005 as the limit exceeded semantic; it was defined but unused
  // until now, so no proprietary code is introduced. `data.originalCode` keeps it
  // apart from RATE_LIMITED below.
  INSUFFICIENT_TRAFFIC: JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED,
  // A wallet ledger proxy refusing reads for too many requests: exactly
  // EIP-1474's -32005 "Request limit exceeded", which the reference transport
  // (@canton-network/core-rpc-transport 1.22.0 dist/index.js:140) sends for an
  // HTTP 429.
  RATE_LIMITED: JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED,
  // The browser blocked the approval window: the wallet is unreachable for this
  // click, not refused. Not 4001, which would tell the dApp the user said no.
  POPUP_BLOCKED: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  // The command may still commit. Never collapse this into a rejection.
  // -32002, as CIP-0103 wallets (Loop's native provider among them) report an
  // unconfirmed outcome; `data.originalCode` keeps it apart from the other
  // -32002 causes (POPUP_BLOCKED, WALLET_NOT_INSTALLED), which sent nothing.
  SUBMISSION_OUTCOME_UNKNOWN: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  // A definite rejection by the wallet or the ledger: CIP-0103's own code.
  TRANSACTION_REJECTED: JSON_RPC_ERRORS.TRANSACTION_REJECTED,
  // The caller's request was refused before anything was sent.
  INVALID_REQUEST: JSON_RPC_ERRORS.INVALID_PARAMS,
};

/**
 * CIP-0103 code for a PartyLayerError. An unknown outcome is always -32002.
 * A transaction the wallet or ledger reported failed, or rejected for a reason
 * other than the user, is -32003 TRANSACTION_REJECTED: the code CIP-0103 adopts
 * "when the signing provider or the ledger rejected it"
 * (@canton-network/core-wallet-dapp-rpc-client 1.20.0, dist/index.d.ts:464).
 */
function rpcCodeFor(err: PartyLayerError): number {
  if (err.code === 'SUBMISSION_OUTCOME_UNKNOWN') return JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE;
  // A wallet's own code, kept by the client for a Ledger API refusal.
  const walletRpcCode = err.details?.walletRpcCode;
  if (typeof walletRpcCode === 'number' && Number.isInteger(walletRpcCode)) return walletRpcCode;
  const status = err.details?.transactionStatus;
  if (status === 'failed' || (status === 'rejected' && err.code !== 'USER_REJECTED')) {
    return JSON_RPC_ERRORS.TRANSACTION_REJECTED;
  }
  return ERROR_CODE_TO_RPC[err.code] ?? JSON_RPC_ERRORS.INTERNAL_ERROR;
}

// ─── CIP-0103 numeric code → PartyLayer ErrorCode (best-effort reverse) ────

const RPC_TO_ERROR_CODE: Partial<Record<number, ErrorCode>> = {
  [RPC_ERRORS.USER_REJECTED]: 'USER_REJECTED',
  [RPC_ERRORS.UNAUTHORIZED]: 'ORIGIN_NOT_ALLOWED',
  [RPC_ERRORS.UNSUPPORTED_METHOD]: 'CAPABILITY_NOT_SUPPORTED',
  [RPC_ERRORS.DISCONNECTED]: 'SESSION_EXPIRED',
  [RPC_ERRORS.CHAIN_DISCONNECTED]: 'TRANSPORT_ERROR',
  [JSON_RPC_ERRORS.INTERNAL_ERROR]: 'INTERNAL_ERROR',
  [JSON_RPC_ERRORS.METHOD_NOT_FOUND]: 'CAPABILITY_NOT_SUPPORTED',
  [JSON_RPC_ERRORS.RESOURCE_NOT_FOUND]: 'WALLET_NOT_FOUND',
  // -32002 is "resource unavailable": the reference dApp SDK sends it when the
  // wallet, or a proxy in front of it, is unavailable or a request timed out
  // (@canton-network/dapp-sdk 1.12.0 dist/index.js:321 and :901), and so does
  // PartyLayer's own forward map for TIMEOUT and REGISTRY_FETCH_FAILED. A bare
  // -32002 therefore says the wallet could not be reached, not that it is
  // missing; WALLET_NOT_INSTALLED comes back only through `data.originalCode`.
  [JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE]: 'TRANSPORT_ERROR',
  // -32003 is "rejected by the signing provider or the ledger", for any
  // method. A user's refusal is 4001, never -32003.
  [JSON_RPC_ERRORS.TRANSACTION_REJECTED]: 'TRANSACTION_REJECTED',
  [JSON_RPC_ERRORS.METHOD_NOT_SUPPORTED]: 'CAPABILITY_NOT_SUPPORTED',
  // Malformed or invalid requests: the caller must change the request.
  [JSON_RPC_ERRORS.INVALID_INPUT]: 'INVALID_REQUEST',
  [JSON_RPC_ERRORS.INVALID_PARAMS]: 'INVALID_REQUEST',
  [JSON_RPC_ERRORS.INVALID_REQUEST]: 'INVALID_REQUEST',
  [JSON_RPC_ERRORS.PARSE_ERROR]: 'INVALID_REQUEST',
  [JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED]: 'INSUFFICIENT_TRAFFIC',
};

/**
 * Convert any error into a ProviderRpcError for the CIP-0103 surface.
 *
 * This is the single normalization point — every error that escapes
 * the Provider MUST pass through this function.
 */
export function toProviderRpcError(err: unknown): ProviderRpcError {
  // Already a ProviderRpcError — pass through
  if (err instanceof ProviderRpcError) {
    return err;
  }

  // PartyLayerError — map code
  if (err instanceof PartyLayerError) {
    return new ProviderRpcError(err.message, rpcCodeFor(err), {
      originalCode: err.code,
      details: err.details,
    });
  }

  // RPC-shaped error from a wallet provider (has numeric code)
  if (isRpcShaped(err)) {
    return new ProviderRpcError(err.message, err.code, err.data);
  }

  // A JSON-RPC client that keeps the wallet's error object at `err.error`:
  // its code keeps its meaning (-32003, 4100, -32602 are not -32603).
  const nested = jsonRpcError(err);
  if (nested) {
    return new ProviderRpcError(nested.message, nested.code, nested.data);
  }

  // Standard Error
  if (err instanceof Error) {
    return new ProviderRpcError(err.message, JSON_RPC_ERRORS.INTERNAL_ERROR);
  }

  // Unknown
  return new ProviderRpcError(String(err), JSON_RPC_ERRORS.INTERNAL_ERROR);
}

/**
 * CIP-0103 methods that hand a command to the wallet. A -32002 answer to one of
 * them is how CIP-0103 wallets report an unconfirmed outcome (Loop's native
 * provider maps both a lost answer after signing and a closed window to it),
 * so it never proves the command was not dispatched.
 */
const SUBMIT_METHODS = new Set(['prepareExecute', 'prepareExecuteAndWait']);

export interface ToPartyLayerErrorOptions {
  /**
   * The CIP-0103 method the error answered. Omitted means unknown, and an
   * unknown method is treated like a submission: -32002 stays an unknown
   * outcome rather than a definite error.
   */
  method?: string;
}

/**
 * Convert ProviderRpcError back to a PartyLayerError.
 *
 * Used by the bridge path when errors from the Provider surface
 * need to flow back into the PartyLayerClient world. Pass the request's
 * `method` when it is known: only a non-submitting method may turn -32002 into
 * a definite TRANSPORT_ERROR (the wallet could not be reached).
 */
export function toPartyLayerError(err: ProviderRpcError, options: ToPartyLayerErrorOptions = {}): PartyLayerError {
  const original = (err.data as { originalCode?: unknown } | null | undefined)?.originalCode;
  const details = { rpcCode: err.code, data: err.data, ...(options.method ? { method: options.method } : {}) };
  // A round trip of an unknown outcome stays unknown. So does a bare -32002 or
  // -32000 from a request that may have dispatched a command: it may still
  // commit, and a definite or retryable code (TIMEOUT) would invite sending it
  // again.
  const mayHaveDispatched = options.method === undefined || SUBMIT_METHODS.has(options.method);
  const bare = original === undefined && mayHaveDispatched;
  // A TIMEOUT answering a submission is retryable by its code, but the command
  // may still commit: it comes back unknown, as the forward path intends.
  // A bare internal error (-32603) or disconnect (4900) answering a named
  // submission also proves nothing about the ledger, as the SDK's own submit
  // paths read it.
  const submitted = original === undefined && options.method !== undefined && SUBMIT_METHODS.has(options.method);
  if (original === 'SUBMISSION_OUTCOME_UNKNOWN' || (mayHaveDispatched && original === 'TIMEOUT') || (bare &&
      (err.code === JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE || err.code === JSON_RPC_ERRORS.INVALID_INPUT)) ||
      (submitted && (err.code === JSON_RPC_ERRORS.INTERNAL_ERROR || err.code === RPC_ERRORS.DISCONNECTED))) {
    return new SubmissionOutcomeUnknownError(err.message, details, err);
  }
  // -32005 is EIP-1474's "Request limit exceeded". Every producer of a bare
  // -32005 in the CIP-0103 stack is a request limit: the reference transport
  // sends it for an HTTP 429 (and an HTTP 413, with `data.status: 413`), and 5N
  // Loop's SDK for an HTTP 429 from its ledger proxy (@fivenorth/loop-sdk 0.18.0
  // dist/index.js:2561). None of the wallet SDKs PartyLayer ships sends it for
  // exhausted traffic: Canton reports that as a -32003 rejection, and Loop's
  // payment-required error becomes -32002. So a bare -32005
  // answering a method that dispatches no command (a read, signMessage,
  // connect) is RATE_LIMITED, never INSUFFICIENT_TRAFFIC, and an HTTP 413 is an
  // invalid request. Answering a submission, or an unnamed method, it keeps the
  // mapping PartyLayer's own provider surface gives it there
  // (INSUFFICIENT_TRAFFIC), so a submission outcome class does not change here.
  if (err.code === JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED && original === undefined && !mayHaveDispatched) {
    if (rateLimitSignal(err)) return new RateLimitedError(err.message, err, details);
    return new PartyLayerError(err.message, 'INVALID_REQUEST', { details });
  }
  // -32003 is CIP-0103's "the signing provider or the ledger rejected it", for
  // any method: a definite failure, never a user rejection (that is 4001). The
  // reference SDK documents the same split for signMessage and
  // prepareExecuteAndWait (@canton-network/dapp-sdk 1.12.0 dist/index.js:1318-1332).
  if (err.code === JSON_RPC_ERRORS.TRANSACTION_REJECTED && original !== 'USER_REJECTED') {
    return new TransactionRejectedError(err.message, err, { ...details, transactionStatus: 'failed' });
  }
  // Otherwise a round trip keeps the PartyLayer code it started with.
  if (original === 'RATE_LIMITED') return new RateLimitedError(err.message, err, details);
  if (typeof original === 'string' && original in ERROR_CODE_TO_RPC) {
    return new PartyLayerError(err.message, original as ErrorCode, { details });
  }
  const code = RPC_TO_ERROR_CODE[err.code] ?? 'INTERNAL_ERROR';
  return new PartyLayerError(err.message, code, { details });
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function isRpcShaped(
  err: unknown,
): err is { message: string; code: number; data?: unknown } {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as Record<string, unknown>;
  return typeof e.message === 'string' && typeof e.code === 'number';
}
