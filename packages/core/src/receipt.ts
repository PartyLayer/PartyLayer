/**
 * One receipt contract for every wallet that returns a transaction result.
 *
 * Wallet results differ (`{ tx: { status, commandId, payload: { updateId } } }`,
 * flat `{ updateId }`, `{ transactionHash }`, `{ txId }`, `{ error }`), and each
 * adapter used to read them its own way. The rules here are the only ones:
 *
 * - An explicit `failed` / `rejected` status (any case) or a top-level `error`
 *   is a terminal failure (`details.transactionStatus`), never a receipt.
 * - `updateId` is set only from a Canton update id (`1220` + 64 hex). A UUID is a
 *   command or submission acknowledgement, never an update id. Any other
 *   explicit value is kept as an opaque `reportedUpdateId`.
 * - `transactionHash` is the wallet's own hash when it reported one that is
 *   not a command acknowledgement, otherwise the update id, otherwise absent.
 * - A command id or update id that contradicts the request is
 *   `SUBMISSION_OUTCOME_UNKNOWN`, with every identifier kept in `details`.
 * - Nothing is invented: absent identifiers stay absent.
 */
import { SubmissionOutcomeUnknownError, TransactionRejectedError } from './errors';
import { toTransactionHash, type TxReceipt } from './types';

export interface NormalizedTxReceipt extends TxReceipt {
  /** A wallet-reported identifier that is not a Canton update id; opaque, never used as one. */
  reportedUpdateId?: string;
}

export interface WalletReceiptOptions {
  /** The command id the application submitted, if any. */
  commandId?: string;
  walletId?: string;
}

const UPDATE_ID = /^1220[0-9a-f]{64}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canton update ids are SHA-256 multihashes: `1220` followed by 64 hex digits. */
export function isCantonUpdateId(value: unknown): value is string {
  return typeof value === 'string' && UPDATE_ID.test(value);
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** A value that could name a ledger update: not empty, not a UUID, not the command id. */
function ledgerIdentifier(value: unknown, commandId: string | undefined): value is string {
  return nonEmpty(value) && value !== commandId && !UUID.test(value);
}

function validOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function hasError(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'object') return Object.keys(value as object).length > 0;
  return true;
}

/**
 * Throw when a wallet result contradicts the submitted command: a different
 * command id, or two different update ids. The outcome is then unknown, never
 * failed, and the identifiers stay available for reconciliation.
 */
export function assertReceiptCorrelation(result: unknown, options: WalletReceiptOptions = {}): void {
  const value = record(result);
  const tx = record(value.tx);
  const payload = record(tx.payload);
  const expected = nonEmpty(options.commandId) ? options.commandId : undefined;
  const reported = [value.commandId, tx.commandId].filter(nonEmpty);
  const commandId = expected ?? reported[0];
  const explicit = [payload.updateId, value.updateId, tx.updateId].filter((id) => ledgerIdentifier(id, commandId)) as string[];
  const updateId = explicit.find(isCantonUpdateId) ?? explicit[0];
  const walletId = options.walletId;
  const mismatch = expected ? reported.find((id) => id !== expected) : undefined;
  if (mismatch) {
    throw new SubmissionOutcomeUnknownError(
      'Wallet returned a different commandId; transaction outcome is unknown. Reconcile before retrying.',
      { ...(walletId ? { walletId } : {}), commandId: expected, reportedCommandId: mismatch, ...(updateId ? { updateId } : {}) },
    );
  }
  if (new Set(explicit).size > 1) {
    throw new SubmissionOutcomeUnknownError(
      'Wallet returned conflicting update IDs; transaction outcome is unknown. Reconcile before retrying.',
      { ...(walletId ? { walletId } : {}), ...(commandId ? { commandId } : {}), updateIds: [...new Set(explicit)] },
    );
  }
}

/**
 * Turn any wallet transaction result into a {@link TxReceipt}, or throw a
 * terminal failure (`TransactionRejectedError` with `details.transactionStatus`) or an
 * unknown outcome (`SubmissionOutcomeUnknownError`). See the module rules.
 */
export function normalizeWalletReceipt(result: unknown, options: WalletReceiptOptions = {}): NormalizedTxReceipt {
  assertReceiptCorrelation(result, options);
  const value = record(result);
  const tx = record(value.tx);
  const payload = record(tx.payload);
  const commandId = [value.commandId, tx.commandId].find(nonEmpty)
    ?? (nonEmpty(options.commandId) ? options.commandId : undefined);
  const walletId = options.walletId;

  const explicit = [payload.updateId, value.updateId, tx.updateId].find((id) => ledgerIdentifier(id, commandId));
  const alias = [value.transactionHash, value.txId, tx.txId].find(isCantonUpdateId);
  const updateId = isCantonUpdateId(explicit) ? explicit : alias;
  const reportedUpdateId = explicit && explicit !== updateId ? explicit : undefined;
  const hash = ledgerIdentifier(value.transactionHash, commandId) ? value.transactionHash : updateId;

  const status = [value.status, tx.status]
    .map((entry) => (typeof entry === 'string' ? entry.trim().toLowerCase() : undefined))
    .find((entry) => entry === 'failed' || entry === 'rejected');
  const errored = hasError(value.error) || hasError(tx.error);
  if (status || errored) {
    // The wallet said so explicitly: terminal. Any ledger id it named stays in
    // details for reconciliation rather than turning the answer into a receipt.
    const details = {
      transactionStatus: status ?? 'failed',
      ...(commandId ? { commandId } : {}),
      ...(walletId ? { walletId } : {}),
      ...(updateId ? { updateId } : explicit ? { reportedUpdateId: explicit } : {}),
    };
    throw new TransactionRejectedError(`Wallet reported transaction ${details.transactionStatus}`, undefined, details);
  }

  const submittedAt = typeof value.submittedAt === 'number' ? value.submittedAt
    : typeof value.submittedAt === 'string' ? Date.parse(value.submittedAt) : NaN;
  const completionOffset = validOffset(payload.completionOffset) ? payload.completionOffset
    : validOffset(value.completionOffset) ? value.completionOffset : undefined;
  return {
    submittedAt: Number.isFinite(submittedAt) ? submittedAt : Date.now(),
    ...(updateId ? { updateId } : {}),
    ...(hash ? { transactionHash: toTransactionHash(hash) } : {}),
    ...(updateId && completionOffset !== undefined ? { completionOffset } : {}),
    ...(commandId ? { commandId } : {}),
    ...(reportedUpdateId ? { reportedUpdateId } : {}),
  };
}
