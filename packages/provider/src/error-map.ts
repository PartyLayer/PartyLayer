/**
 * Bidirectional error mapping between PartyLayer ErrorCode and CIP-0103 numeric codes
 *
 * This module ensures no PartyLayer internals leak through the Provider surface,
 * and provides a reverse path for the bridge.
 */

import { PartyLayerError, type ErrorCode } from '@partylayer/core';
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
  TIMEOUT: JSON_RPC_ERRORS.INVALID_INPUT,
  // Traffic allowance exhausted maps to the spec's limit-exceeded code. CIP-0103's
  // own table lists -32005 as the limit exceeded semantic; it was defined but unused
  // until now, so no proprietary code is introduced.
  INSUFFICIENT_TRAFFIC: JSON_RPC_ERRORS.RATE_LIMIT_EXCEEDED,
  // The browser blocked the approval window: the wallet is unreachable for this
  // click, not refused. Not 4001, which would tell the dApp the user said no.
  POPUP_BLOCKED: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
  // The command may still commit. Never collapse this into a rejection.
  // -32002, as CIP-0103 wallets (Loop's native provider among them) report an
  // unconfirmed outcome; `data.originalCode` keeps it apart from the other
  // -32002 causes (POPUP_BLOCKED, WALLET_NOT_INSTALLED), which sent nothing.
  SUBMISSION_OUTCOME_UNKNOWN: JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE,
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
  [JSON_RPC_ERRORS.RESOURCE_UNAVAILABLE]: 'WALLET_NOT_INSTALLED',
  [JSON_RPC_ERRORS.TRANSACTION_REJECTED]: 'USER_REJECTED',
  [JSON_RPC_ERRORS.INVALID_INPUT]: 'TIMEOUT',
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

  // Standard Error
  if (err instanceof Error) {
    return new ProviderRpcError(err.message, JSON_RPC_ERRORS.INTERNAL_ERROR);
  }

  // Unknown
  return new ProviderRpcError(String(err), JSON_RPC_ERRORS.INTERNAL_ERROR);
}

/**
 * Convert ProviderRpcError back to a PartyLayerError.
 *
 * Used by the bridge path when errors from the Provider surface
 * need to flow back into the PartyLayerClient world.
 */
export function toPartyLayerError(err: ProviderRpcError): PartyLayerError {
  // A round trip of an unknown outcome must stay unknown, never become the
  // definite WALLET_NOT_INSTALLED that -32002 otherwise reverses to.
  const original = (err.data as { originalCode?: unknown } | null | undefined)?.originalCode;
  const code = original === 'SUBMISSION_OUTCOME_UNKNOWN' ? original : RPC_TO_ERROR_CODE[err.code] ?? 'INTERNAL_ERROR';
  return new PartyLayerError(err.message, code, {
    details: { rpcCode: err.code, data: err.data },
  });
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function isRpcShaped(
  err: unknown,
): err is { message: string; code: number; data?: unknown } {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as Record<string, unknown>;
  return typeof e.message === 'string' && typeof e.code === 'number';
}
