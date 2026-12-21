/**
 * Error taxonomy for PartyLayer SDK
 * 
 * All errors extend PartyLayerError with stable error codes.
 * Error codes are string literals for telemetry and UI message mapping.
 * 
 * References:
 * - Wallet Integration Guide: https://docs.digitalasset.com/integrate/devnet/index.html
 */

/**
 * Error code union - stable string literals for telemetry and UI
 */
export type ErrorCode =
  | 'WALLET_NOT_FOUND'
  | 'ADAPTER_NOT_REGISTERED'
  | 'WALLET_NOT_INSTALLED'
  | 'USER_REJECTED'
  | 'ORIGIN_NOT_ALLOWED'
  | 'SESSION_EXPIRED'
  | 'CAPABILITY_NOT_SUPPORTED'
  | 'TRANSPORT_ERROR'
  | 'REGISTRY_FETCH_FAILED'
  | 'REGISTRY_VERIFICATION_FAILED'
  | 'REGISTRY_SIGNATURE_MISSING'
  | 'REGISTRY_SCHEMA_INVALID'
  | 'INTERNAL_ERROR'
  | 'NETWORK_MISMATCH'
  | 'TIMEOUT'
  | 'INSUFFICIENT_TRAFFIC'
  | 'SYNCHRONIZER_ERROR'
  /**
   * The WALLET refused the request for a reason of its own — not the user
   * declining a prompt. Nightly refusing because the tab is unfocused
   * ("Connect request rejected - tab is not active") is the canonical case:
   * no prompt was ever shown, so reporting USER_REJECTED told the dApp
   * something untrue. The wallet's own words are preserved in
   * `details.originalMessage` and repeated in `message`.
   */
  | 'WALLET_REFUSED'
  /**
   * The browser blocked the wallet's approval window. Nobody saw a prompt, so
   * this is not a cancellation: the dApp should offer a button that retries
   * the connect inside a fresh click.
   */
  | 'POPUP_BLOCKED'
  /**
   * A transaction was handed to the wallet but its outcome is unknown: the
   * wallet stopped answering, its window closed after approval, or it returned
   * no ledger update id and no definite failure. The command may still commit.
   * Never resubmit on this code; confirm on the ledger instead.
   */
  | 'SUBMISSION_OUTCOME_UNKNOWN'
  /**
   * The wallet or the ledger definitively rejected a transaction that reached
   * it (CIP-0103 -32003, or the wallet's explicit failed verdict). It did not
   * commit. PartyLayer never submits it again on its own; the user may fix the
   * cause and send a new transaction.
   */
  | 'TRANSACTION_REJECTED'
  /**
   * The caller's request was invalid and was refused before anything was sent
   * to a wallet (for example a transfer amount given as a number). Nothing can
   * commit; fix the request.
   */
  | 'INVALID_REQUEST'
  /**
   * The wallet's ledger proxy refused a read because too many requests reached
   * it (CIP-0103 -32005 "limit exceeded", or an HTTP 429 the wallet's SDK
   * reports in its message). Nothing was read and nothing was written. Wait and
   * read again later; PartyLayer never retries it on its own.
   */
  | 'RATE_LIMITED';

/** A JSON-RPC error object: the wallet's own code, message and data. */
export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

/**
 * The JSON-RPC error an error carries, wherever the standard puts it.
 *
 * An error with its own numeric `code` is read directly. Some JSON-RPC clients
 * keep the wire error object, `{ code, message, data }`, at `err.error` and set
 * no `code` of their own; that object is read when `err.code` is absent. An
 * error with a non-numeric `code` of its own (a PartyLayer code such as
 * `TIMEOUT`) is not a JSON-RPC error. This only reads a code the wallet itself
 * set: it never invents one.
 */
export function jsonRpcError(err: unknown): JsonRpcErrorObject | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: unknown; message?: unknown; data?: unknown; error?: unknown };
  if (typeof e.code === 'number') {
    return { code: e.code, message: typeof e.message === 'string' ? e.message : '', ...(e.data !== undefined ? { data: e.data } : {}) };
  }
  if (e.code !== undefined || !e.error || typeof e.error !== 'object') return undefined;
  const inner = e.error as { code?: unknown; message?: unknown; data?: unknown };
  if (typeof inner.code !== 'number') return undefined;
  const message = typeof inner.message === 'string' ? inner.message : typeof e.message === 'string' ? e.message : '';
  return { code: inner.code, message, ...(inner.data !== undefined ? { data: inner.data } : {}) };
}

/**
 * Error mapping context
 */
export interface ErrorMappingContext {
  /** Wallet ID (if applicable) */
  walletId?: string;
  /** Operation phase */
  phase: 'connect' | 'restore' | 'signMessage' | 'signTransaction' | 'submitTransaction' | 'ledgerApi' | 'requestTransfer';
  /** Transport type */
  transport?: 'injected' | 'popup' | 'deeplink' | 'remote';
  /** Timeout in milliseconds (for timeout errors) */
  timeoutMs?: number;
  /** Additional context */
  details?: Record<string, unknown>;
}

/**
 * Base error class for all PartyLayer errors
 */
export class PartyLayerError extends Error {
  public readonly code: ErrorCode;
  public readonly cause?: unknown;
  public readonly details?: Record<string, unknown>;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    code: ErrorCode,
    options?: {
      cause?: unknown;
      details?: Record<string, unknown>;
      isOperational?: boolean;
    }
  ) {
    super(message);
    this.name = 'PartyLayerError';
    this.code = code;
    this.cause = options?.cause;
    this.details = options?.details;
    this.isOperational = options?.isOperational ?? true;

    // Maintains proper stack trace
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, PartyLayerError);
    }
  }

  /**
   * Serialize error to JSON for telemetry/logging
   */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      isOperational: this.isOperational,
      details: this.details,
      cause: this.cause instanceof Error
        ? {
            name: this.cause.name,
            message: this.cause.message,
            stack: this.cause.stack,
          }
        : this.cause,
    };
  }
}

/**
 * Wallet not found error
 */
export class WalletNotFoundError extends PartyLayerError {
  constructor(walletId: string) {
    super(`Wallet "${walletId}" not found`, 'WALLET_NOT_FOUND', {
      details: { walletId },
    });
    this.name = 'WalletNotFoundError';
  }
}

/**
 * A popup/remote (`transport: 'discovery-adapter'`) wallet was requested by
 * `walletId`, but its provider adapter — which the app supplies, not the SDK —
 * was never registered. Distinct from {@link WalletNotFoundError}: the wallet IS
 * a known registry entry, it's just not wired up. The message is actionable
 * (how to register it) and is built generically from the registry entry, so it
 * works for any discovery-adapter wallet. Higher-level UIs (e.g. PartyLayerKit)
 * can `catch (e instanceof AdapterNotRegisteredError)` to surface wiring help.
 */
export class AdapterNotRegisteredError extends PartyLayerError {
  constructor(
    walletId: string,
    info: { name?: string; providerId?: string; adapterPackage?: string } = {}
  ) {
    const providerId = info.providerId ?? walletId;
    const label = info.name ? `"${info.name}" (${walletId})` : `"${walletId}"`;
    const pkg = info.adapterPackage ? ` (provider from ${info.adapterPackage})` : '';
    super(
      `Wallet ${label} is a popup/remote (discovery-adapter) wallet: its provider is ` +
        `supplied by your app, not bundled${pkg}. Register it with createPartyLayer: ` +
        `adapters: [{ providerId: '${providerId}', create: (host) => /* new provider adapter */ }]. ` +
        `See https://partylayer.xyz/docs/wallets`,
      'ADAPTER_NOT_REGISTERED',
      { details: { walletId, providerId } }
    );
    this.name = 'AdapterNotRegisteredError';
  }
}

/**
 * Wallet not installed error
 */
export class WalletNotInstalledError extends PartyLayerError {
  /**
   * @param options.message Replaces the default message, for a failure that
   *   names no single wallet (a `connect()` without a walletId that found no
   *   installed wallet).
   * @param options.details Extra details, merged after `walletId` and `reason`.
   */
  constructor(walletId: string, reason?: string, options?: { message?: string; details?: Record<string, unknown> }) {
    super(
      options?.message ?? `Wallet "${walletId}" is not installed${reason ? `: ${reason}` : ''}`,
      'WALLET_NOT_INSTALLED',
      {
        details: { walletId, reason, ...options?.details },
      }
    );
    this.name = 'WalletNotInstalledError';
  }
}

/**
 * User rejected error
 */
export class UserRejectedError extends PartyLayerError {
  constructor(operation: string, details?: Record<string, unknown>) {
    super(`User rejected ${operation}`, 'USER_REJECTED', {
      details: { operation, ...details },
    });
    this.name = 'UserRejectedError';
  }
}

/**
 * The wallet refused the request for its own reason.
 *
 * Distinct from {@link UserRejectedError}: nobody was asked. Use this whenever
 * the wallet declined without a user-facing prompt — unfocused tab, locked
 * vault, unsupported network, origin not allowlisted. The wallet's message is
 * carried through verbatim so a dApp can show it instead of guessing.
 */
export class WalletRefusedError extends PartyLayerError {
  constructor(
    operation: string,
    details: { originalMessage: string } & Record<string, unknown>
  ) {
    super(`Wallet refused ${operation}: ${details.originalMessage}`, 'WALLET_REFUSED', {
      details: { operation, ...details },
    });
    this.name = 'WalletRefusedError';
  }
}

/**
 * The browser blocked the wallet's approval window.
 *
 * Distinct from {@link UserRejectedError}: the user never saw a prompt. Retry
 * `connect` from a new click; the wallet only accepts approval from the window
 * it opened itself, so do not open a captured URL in a separate tab.
 */
export class PopupBlockedError extends PartyLayerError {
  constructor(operation: string, details?: { walletId?: string } & Record<string, unknown>) {
    super(`The browser blocked the wallet window for ${operation}`, 'POPUP_BLOCKED', {
      details: { operation, ...details },
    });
    this.name = 'PopupBlockedError';
  }
}

/**
 * The wallet accepted a transaction for submission but PartyLayer cannot tell
 * whether it committed. Never resubmit on this error: the same command may
 * still land on the ledger. Confirm by update id or command id instead.
 */
export class SubmissionOutcomeUnknownError extends PartyLayerError {
  constructor(
    message: string,
    details?: { walletId?: string; commandId?: string; submissionId?: string } & Record<string, unknown>,
    cause?: unknown,
  ) {
    super(message, 'SUBMISSION_OUTCOME_UNKNOWN', { cause, details });
    this.name = 'SubmissionOutcomeUnknownError';
  }
}

/**
 * Origin not allowed error
 */
export class OriginNotAllowedError extends PartyLayerError {
  constructor(origin: string, allowedOrigins?: string[]) {
    super(
      `Origin "${origin}" is not allowed`,
      'ORIGIN_NOT_ALLOWED',
      {
        details: { origin, allowedOrigins },
      }
    );
    this.name = 'OriginNotAllowedError';
  }
}

/**
 * Session expired error
 */
export class SessionExpiredError extends PartyLayerError {
  /**
   * @param sessionId The expired session, when known.
   * @param options A wallet's own message, cause and details. Without a message
   *   the error reads `Session "<sessionId>" has expired`.
   */
  constructor(
    sessionId?: string,
    options?: { message?: string; cause?: unknown; details?: Record<string, unknown> },
  ) {
    super(options?.message ?? `Session "${sessionId ?? ''}" has expired`, 'SESSION_EXPIRED', {
      cause: options?.cause,
      details: { ...(sessionId !== undefined ? { sessionId } : {}), ...options?.details },
    });
    this.name = 'SessionExpiredError';
  }
}

/**
 * Network mismatch error — the connected wallet's effective network differs
 * from the dApp's configured network. Thrown to block wrong-network connects
 * (policy 'strict') and wrong-network transactions (policy 'guard' | 'strict').
 */
export class NetworkMismatchError extends PartyLayerError {
  /** The dApp's configured (expected) network, CAIP-2 normalized. */
  public readonly expected: string;
  /** The wallet's reported (actual) network, CAIP-2 normalized. */
  public readonly actual: string;

  constructor(expected: string, actual: string) {
    super(
      `Wallet is on network "${actual}" but this app requires "${expected}". Switch your wallet's network, then reconnect.`,
      'NETWORK_MISMATCH',
      { details: { expected, actual } }
    );
    this.name = 'NetworkMismatchError';
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Capability not supported error
 */
export class CapabilityNotSupportedError extends PartyLayerError {
  constructor(walletId: string, capability: string) {
    super(
      `Wallet "${walletId}" does not support capability "${capability}"`,
      'CAPABILITY_NOT_SUPPORTED',
      {
        details: { walletId, capability },
      }
    );
    this.name = 'CapabilityNotSupportedError';
  }
}

/**
 * Transport error
 */
export class TransportError extends PartyLayerError {
  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, 'TRANSPORT_ERROR', {
      cause,
      details,
    });
    this.name = 'TransportError';
  }
}

/**
 * Registry fetch failed error
 */
export class RegistryFetchFailedError extends PartyLayerError {
  constructor(url: string, cause?: unknown) {
    super(`Failed to fetch registry from "${url}"`, 'REGISTRY_FETCH_FAILED', {
      cause,
      details: { url },
    });
    this.name = 'RegistryFetchFailedError';
  }
}

/**
 * Registry verification failed error
 */
export class RegistryVerificationFailedError extends PartyLayerError {
  constructor(reason: string, details?: Record<string, unknown>) {
    super(`Registry verification failed: ${reason}`, 'REGISTRY_VERIFICATION_FAILED', {
      details: { reason, ...details },
    });
    this.name = 'RegistryVerificationFailedError';
  }
}

/**
 * The registry signature a verifying client requires was definitively absent
 * (the endpoint answered, and said it is not there).
 *
 * Deliberately NOT the same error as a failed verification. A missing signature
 * is a deployment state: signing has not been published for this channel yet,
 * or was not published for this release. A failed verification means bytes were
 * served that do not match the key, which is the case signature checking exists
 * to catch. Collapsing the two would make an outage indistinguishable from an
 * attack, and the reflex when that fires in production is to switch verification
 * off, which is how the control dies.
 */
export class RegistrySignatureMissingError extends PartyLayerError {
  constructor(url: string, details?: Record<string, unknown>) {
    super(`No registry signature at "${url}"`, 'REGISTRY_SIGNATURE_MISSING', {
      details: { url, ...details },
    });
    this.name = 'RegistrySignatureMissingError';
  }
}

/**
 * Registry schema invalid error
 */
export class RegistrySchemaInvalidError extends PartyLayerError {
  constructor(reason: string, details?: Record<string, unknown>) {
    super(`Registry schema invalid: ${reason}`, 'REGISTRY_SCHEMA_INVALID', {
      details: { reason, ...details },
    });
    this.name = 'RegistrySchemaInvalidError';
  }
}

/**
 * Internal error (non-operational)
 */
export class InternalError extends PartyLayerError {
  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, 'INTERNAL_ERROR', {
      cause,
      details,
      isOperational: false,
    });
    this.name = 'InternalError';
  }
}

/**
 * Timeout error
 */
export class TimeoutError extends PartyLayerError {
  /**
   * `timeoutMs` is OPTIONAL on purpose. Previously an unknown deadline was
   * coerced to `0`, so the message read "timed out after 0ms" — a number that
   * described nothing. When the deadline is genuinely unknown we now say so
   * rather than inventing a figure.
   */
  constructor(operation: string, timeoutMs?: number) {
    super(
      typeof timeoutMs === 'number'
        ? `Operation "${operation}" timed out after ${timeoutMs}ms`
        : `Operation "${operation}" timed out`,
      'TIMEOUT',
      {
        details: { operation, ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}) },
      }
    );
    this.name = 'TimeoutError';
  }
}

/**
 * Insufficient traffic error: the submission was rejected because the member's
 * traffic allowance (base rate plus any purchased extra) is exhausted. Canton's
 * sequencer surfaces this as a submission rejection; the operator or user tops up
 * traffic to proceed.
 */
export class InsufficientTrafficError extends PartyLayerError {
  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, 'INSUFFICIENT_TRAFFIC', {
      cause,
      details,
    });
    this.name = 'InsufficientTrafficError';
  }
}

/**
 * The wallet or the ledger definitively rejected a transaction that reached
 * it: CIP-0103 -32003, or the wallet's explicit failed or rejected verdict. It
 * did not commit, and PartyLayer does not submit it again automatically. Not a
 * communication failure: tell the user it was rejected (the wallet's words are
 * in `message` and the cause), never "please try again" with the same command.
 *
 * `details.transactionStatus` keeps the verdict (`'failed'` or `'rejected'`)
 * and `details.rpcCode` the wallet's code when it sent one.
 */
export class TransactionRejectedError extends PartyLayerError {
  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, 'TRANSACTION_REJECTED', {
      cause,
      details: { transactionStatus: 'failed', ...details },
    });
    this.name = 'TransactionRejectedError';
  }
}

/**
 * The caller's request was invalid, refused before anything reached a wallet
 * (for example a transfer amount given as a JS number). Nothing was sent, so
 * nothing can commit: fix the request. `details.submitted` is `false`.
 */
export class InvalidRequestError extends PartyLayerError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'INVALID_REQUEST', {
      details: { ...details, submitted: false },
    });
    this.name = 'InvalidRequestError';
  }
}

/**
 * The wallet's ledger proxy refused a read because it received too many
 * requests: CIP-0103 -32005 ("limit exceeded", EIP-1474), or an HTTP 429 that
 * a wallet SDK reports in its error message. Nothing was read and nothing was
 * written, so it is safe to read again after a pause; PartyLayer never retries
 * it on its own, which would only add to the limit. `details.rpcCode` keeps the
 * wallet's JSON-RPC code and `details.httpStatus` the HTTP status, when known.
 */
export class RateLimitedError extends PartyLayerError {
  /** Reading again after a pause is safe: the refused read changed nothing. */
  public readonly retryable = true;

  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, 'RATE_LIMITED', { cause, details });
    this.name = 'RateLimitedError';
  }
}

/** What identifies a wallet rate limit, read by {@link rateLimitSignal}. */
export interface RateLimitSignal {
  /** The wallet's JSON-RPC code, when it sent one. */
  rpcCode?: number;
  /** The HTTP status, when the wallet or its SDK reported one. */
  httpStatus?: number;
}

/**
 * CIP-0103's "limit exceeded" code (EIP-1474 -32005, `rpcErrors.limitExceeded`
 * in the @metamask/rpc-errors table CIP-0103 adopts).
 */
const LIMIT_EXCEEDED = -32005;

/**
 * An HTTP 429 named in a wallet SDK's error message. Each phrase is one a
 * shipped wallet SDK writes for a non-2xx answer: Walley's ledger proxy
 * (`ledger proxy 429 Too Many Requests`), Cauri's gateway (`failed with HTTP
 * 429`, `(HTTP 429)`), Supanova's gateway (`Unexpected gateway response (429)`)
 * and PartyLayer's remote wallet (`failed with HTTP 429`).
 */
const HTTP_429_MESSAGE = /\bHTTP 429\b|\bledger proxy 429\b|\bgateway response \(429\)|\btoo many requests\b/i;

/**
 * Whether an error is a wallet rate limit, and what it carried. Reads the error
 * and its `cause` chain (a wallet error wrapped by an adapter keeps it there):
 *
 * - a JSON-RPC -32005 (not one PartyLayer classified otherwise in
 *   `data.originalCode`), the code the reference CIP-0103 transport
 *   (@canton-network/core-rpc-transport) and 5N Loop's SDK send for an HTTP
 *   429. The reference transport also sends -32005 for an HTTP 413 (request too
 *   large) with `data.status: 413`; that is not a rate limit and is not read as
 *   one;
 * - an error PartyLayer already classified as `RATE_LIMITED`, also after a
 *   round trip through `asProvider()` (`data.originalCode`);
 * - an HTTP 429 named in the message, as listed above.
 *
 * Returns undefined for anything else. It only reads what the wallet said; it
 * never infers a rate limit from a timeout or a generic failure.
 */
export function rateLimitSignal(err: unknown): RateLimitSignal | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const e = current as { code?: unknown; message?: unknown; data?: unknown; cause?: unknown };
    const data = e.data && typeof e.data === 'object' ? e.data as { originalCode?: unknown } : undefined;
    if (current instanceof PartyLayerError && current.code === 'RATE_LIMITED') {
      const rpcCode = current.details?.rpcCode;
      const httpStatus = current.details?.httpStatus;
      return {
        ...(typeof rpcCode === 'number' ? { rpcCode } : {}),
        ...(typeof httpStatus === 'number' ? { httpStatus } : {}),
      };
    }
    const rpc = current instanceof PartyLayerError ? undefined : jsonRpcError(current);
    if (data?.originalCode === 'RATE_LIMITED') {
      return rpc ? { rpcCode: rpc.code } : {};
    }
    // A -32005 PartyLayer itself gave another meaning (INSUFFICIENT_TRAFFIC on
    // asProvider()) names it in `data.originalCode`.
    const classified = typeof data?.originalCode === 'string';
    if (rpc?.code === LIMIT_EXCEEDED && !classified) {
      const status = (rpc.data && typeof rpc.data === 'object' ? (rpc.data as { status?: unknown }).status : undefined);
      if (status === 413) return undefined;
      const httpStatus = typeof status === 'number' ? status
        : typeof e.message === 'string' && HTTP_429_MESSAGE.test(e.message) ? 429 : undefined;
      return { rpcCode: LIMIT_EXCEEDED, ...(httpStatus !== undefined ? { httpStatus } : {}) };
    }
    if (typeof e.message === 'string' && HTTP_429_MESSAGE.test(e.message)) {
      return { ...(rpc ? { rpcCode: rpc.code } : {}), httpStatus: 429 };
    }
    current = e.cause;
  }
  return undefined;
}

/**
 * Synchronizer error: a synchronizer level condition the kit surfaces directly,
 * for example a submission blocked because its disclosed contracts do not all
 * share one synchronizer, or a synchronizer the app routes to being unavailable.
 *
 * This code is additive and kit level: CIP-0103 defines no dedicated synchronizer
 * code, so it has no wire mapping on the Provider surface and never modifies
 * CIP-0103 semantics. Canton routing failures observed through a dApp's own Model 2
 * ledger and registry calls (for example NO_COMMON_DOMAIN) stay the dApp's to
 * classify and are not raised here. See docs/errors.md.
 */
export class SynchronizerError extends PartyLayerError {
  constructor(message: string, cause?: unknown, details?: Record<string, unknown>) {
    super(message, 'SYNCHRONIZER_ERROR', {
      cause,
      details,
    });
    this.name = 'SynchronizerError';
  }
}

/**
 * Map unknown errors to PartyLayerError
 *
 * This is the single error mapping strategy used by all adapters.
 * It normalizes errors from various sources (wallet SDKs, network, etc.)
 * into typed PartyLayerError instances.
 */
export function mapUnknownErrorToPartyLayerError(
  err: unknown,
  context: ErrorMappingContext
): PartyLayerError {
  // Already a PartyLayerError
  if (err instanceof PartyLayerError) {
    return err;
  }

  // A wallet that rejects with a plain JSON-RPC error object (`{ code,
  // message, data }`, the CIP-0103 / EIP-1193 shape), or keeps one at
  // `err.error`, is read exactly as an Error carrying that code: a plain 4001
  // is the user's refusal, not an unknown internal error. The cause is an
  // Error carrying the wallet's code, message and data.
  if (!(err instanceof Error)) {
    const rpc = jsonRpcError(err);
    if (rpc) {
      return mapUnknownErrorToPartyLayerError(
        Object.assign(new Error(rpc.message || `Wallet error ${rpc.code}`), { code: rpc.code, data: rpc.data }), context);
    }
  }

  // Standard Error
  if (err instanceof Error) {
    const message = err.message.toLowerCase();

    // Traffic exhaustion patterns. Checked BEFORE the rejection branch because
    // Canton's real rejection string ("Submission was rejected because not traffic
    // is available: AboveTrafficLimit") contains "rejected". Matches only the
    // strings Canton actually produces.
    if (
      message.includes('insufficient traffic') ||
      message.includes('abovetrafficlimit')
    ) {
      return new InsufficientTrafficError(err.message, err, {
        walletId: context.walletId,
        phase: context.phase,
        transport: context.transport,
      });
    }

    // A wallet ledger proxy refusing a read for too many requests. Only for
    // `ledgerApi`, where nothing is dispatched: on a submission the same code
    // keeps the submit paths' own reading (an outcome they cannot prove stays
    // unknown). Checked before the refusals, whose patterns a proxy's
    // "Too Many Requests" body could otherwise match.
    if (context.phase === 'ledgerApi') {
      const signal = rateLimitSignal(err);
      if (signal) {
        return new RateLimitedError(`The wallet's ledger proxy is rate limiting reads: ${err.message}`, err, {
          walletId: context.walletId,
          phase: context.phase,
          transport: context.transport,
          ...signal,
          originalMessage: err.message,
        });
      }
    }

    // ── Refusals ────────────────────────────────────────────────────────
    // STRUCTURED SIGNALS FIRST. A bare substring scan for "rejected" used to
    // collapse every wallet-side refusal into USER_REJECTED — Nightly's
    // "Connect request rejected - tab is not active" reported a cancellation
    // the user never made. Only an explicit signal counts as the user saying no.
    // `err.name` and EIP-1193 4001 are the only unambiguous "the user said no"
    // signals. Failing those, the phrasing must actually NAME the user — either
    // side of the verb — so "rejected by the wallet because X" does not match.
    const isUserRejection =
      err.name === 'UserRejectedError' ||
      jsonRpcError(err)?.code === 4001 ||
      /\buser\b.{0,24}(reject|den|declin|cancel|abort)|\b(reject|den|declin|cancel|abort)\w{0,32}.{0,24}\bby (?:the )?user\b/.test(
        message,
      );

    const detail = {
      walletId: context.walletId,
      transport: context.transport,
      originalMessage: err.message,
    };

    if (isUserRejection) return new UserRejectedError(context.phase, detail);

    // CIP-0103 4100 (unauthorized): the wallet no longer holds this dApp's
    // session, for example after the user removed it in the wallet. That is a
    // session state, not a network failure, so the app can ask to reconnect.
    // Not at connect: no session exists yet, and a hosted channel that never
    // became ready also says 4100 there, so it keeps the mapping below.
    if (context.phase !== 'connect' && jsonRpcError(err)?.code === 4100) {
      return new SessionExpiredError(undefined, {
        message: err.message,
        cause: err,
        details: { ...detail, phase: context.phase, rpcCode: 4100 },
      });
    }

    // Codes whose meaning does not depend on the phase. -32003 is CIP-0103's
    // definite "the signing provider or the ledger rejected it": it did not
    // commit. 4200 / -32601: the wallet does not offer this method. (-32602,
    // -32002, -32603 and 4900 stay transport errors: a -32602 can answer a
    // reused command id whose earlier attempt may have committed, and after a
    // dispatch the submit paths report the others as an unknown outcome.)
    const rpcCode = jsonRpcError(err)?.code;
    if (rpcCode === -32003) {
      return new TransactionRejectedError(`Transaction rejected: ${err.message}`, err, {
        rpcCode, ...(context.walletId ? { walletId: context.walletId } : {}), phase: context.phase,
      });
    }
    if (rpcCode === 4200 || rpcCode === -32601) {
      return Object.assign(new CapabilityNotSupportedError(context.walletId ?? 'unknown', context.phase), { cause: err });
    }

    // A refusal that is NOT the user's: keep the wallet's own words.
    if (/reject|denied|declin|refus/.test(message)) {
      return new WalletRefusedError(context.phase, detail);
    }

    // Timeout patterns
    if (
      message.includes('timeout') ||
      message.includes('timed out') ||
      err.name === 'TimeoutError'
    ) {
      // THE NUMBER IN THE MESSAGE WINS. The timeout that actually fired put its
      // own deadline in the string; `context.timeoutMs` is whatever the calling
      // layer happened to hold and was previously allowed to overwrite it — that
      // is how a 120 000 ms race came to be reported as "30000ms". Context is a
      // FALLBACK now, used only when the message carries no figure, and an
      // unknown deadline stays unknown instead of becoming 0.
      const msMatch = err.message.match(/(?:^|\D)(\d{1,10})\s{0,32}ms\b/i);
      const secMatch = err.message.match(/(?:^|\D)(\d{1,10})\s{0,32}(?:s\b|sec|second)/i);
      const fromMessage = msMatch
        ? parseInt(msMatch[1], 10)
        : secMatch
          ? parseInt(secMatch[1], 10) * 1000
          : undefined;

      const timeoutMs =
        fromMessage ??
        (typeof context.timeoutMs === 'number' && context.timeoutMs > 0
          ? context.timeoutMs
          : undefined);

      return new TimeoutError(context.phase, timeoutMs);
    }

    // Network/transport errors
    if (
      message.includes('network') ||
      message.includes('fetch') ||
      message.includes('connection') ||
      err.name === 'NetworkError' ||
      err.name === 'TypeError'
    ) {
      return new TransportError(err.message, err, {
        walletId: context.walletId,
        phase: context.phase,
        transport: context.transport,
      });
    }

    // Generic transport error
    return new TransportError(err.message, err, {
      walletId: context.walletId,
      phase: context.phase,
      transport: context.transport,
      originalError: err.name,
    });
  }

  // String errors
  if (typeof err === 'string') {
    return new TransportError(err, undefined, {
      walletId: context.walletId,
      phase: context.phase,
      transport: context.transport,
    });
  }

  // Unknown error type
  return new InternalError(
    `Unknown error in ${context.phase}`,
    err,
    {
      walletId: context.walletId,
      transport: context.transport,
      errorType: typeof err,
    }
  );
}
