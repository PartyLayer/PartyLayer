'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CANTON_NETWORKS, SubmissionOutcomeUnknownError, detectNetworkMismatch, toCAIP2Network, type SubmitTransactionParams, type TxReceipt } from '@partylayer/core';
import { usePartyLayerContext } from './context';
import { useTransactionHistoryStore } from './transaction-history';

export type TransactionFlowStatus = 'awaitingApproval' | 'submitted' | 'confirmed' | 'rejected' | 'failed' | 'unknown';
export interface TransactionFlowRecord {
  /** Local UI identifier only; never a ledger hash or command id. */
  readonly id: string;
  readonly walletId: string;
  readonly partyId: string;
  readonly networkId: string;
  readonly status: TransactionFlowStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Original app command id captured before submission; not a receipt's assertion. */
  readonly commandId?: string;
  /** Restored browser metadata is untrusted; reconciliation checks ledger inclusion, not business intent. */
  readonly restored?: boolean;
  readonly receipt?: TxReceipt;
  /** Present only after an independent ledger confirmation. */
  readonly updateId?: string;
  readonly error?: Error;
  /**
   * Set by `acknowledgeUnknown(id)`: the user stated they verified that this
   * unknown submission did not commit. The record is then `failed`. A late
   * wallet answer for it still updates the record.
   */
  readonly acknowledged?: boolean;
}

/**
 * Thrown by `submitTransaction` when `blockWhileUnknown` is on and an earlier
 * submission for the same wallet/party/network still has an unknown outcome.
 * Resolve it with `reconcile(id)` or dismiss it with `acknowledgeUnknown(id)`.
 */
export class UnresolvedTransactionError extends Error {
  readonly code = 'UNRESOLVED_TRANSACTION';
  constructor(readonly transactionId: string) {
    super('An earlier transaction outcome is still unknown. Check its status (or confirm it did not commit) before sending another.');
    this.name = 'UnresolvedTransactionError';
  }
}

export type TransactionConfirmation =
  | { status: 'confirmed'; updateId: string }
  | { status: 'failed'; reason: string }
  | { status: 'unknown'; reason?: string };

export interface UseTransactionFlowParameters {
  /** Read-only application ledger lookup. Must never submit/retry a transaction. */
  confirm?(parameters: { transaction: TransactionFlowRecord; signal: AbortSignal }): Promise<TransactionConfirmation>;
  /** Timeout of the read-only confirmation, not a cancellation of the ledger write. Default 30s. */
  confirmationTimeoutMs?: number;
  /**
   * Optional deadline for the wallet's answer to the submission. When it
   * passes, the record becomes `unknown` and the pending lock is released so
   * the app can reconcile. The wallet request is NOT cancelled and is never
   * sent again; a late answer still updates the record. Default: no deadline.
   */
  submitTimeoutMs?: number;
  /**
   * Refuse a new `submitTransaction` while an earlier submission for the same
   * wallet/party/network has an `unknown` outcome, including records restored
   * from the transaction journal. Resolve it with `reconcile(id)` or dismiss it
   * with `acknowledgeUnknown(id)` first. Default: false (opt-in), because an
   * app without a `confirm` reader could otherwise only proceed through
   * `acknowledgeUnknown`.
   */
  blockWhileUnknown?: boolean;
}

export interface UseTransactionFlowReturn {
  /** Latest transaction for the CURRENT wallet/party/network; null if none. */
  transaction: TransactionFlowRecord | null;
  /** History for the current identity, newest first; at most twenty records. */
  transactions: readonly TransactionFlowRecord[];
  isPending: boolean;
  /** One wallet call, no automatic retry. Inspect the returned status, including unknown. */
  submitTransaction(parameters: SubmitTransactionParams, metadata?: { commandId: string }): Promise<TransactionFlowRecord>;
  /** Repeat only the read-only confirmation lookup. Never resubmits. */
  reconcile(id: string): Promise<TransactionFlowRecord>;
  /**
   * True while a submission for the current wallet/party/network has an
   * `unknown` outcome (also from the journal). Use it to disable a Send button.
   */
  hasUnresolved: boolean;
  /**
   * Dismiss an `unknown` record after the user verified, outside PartyLayer,
   * that it did not commit. Marks it `failed` and `acknowledged`; never
   * submits or cancels anything.
   */
  acknowledgeUnknown(id: string): TransactionFlowRecord;
}

const standardNetworks = Object.values(CANTON_NETWORKS);
const recordKey = (record: { walletId: unknown; partyId: unknown; networkId: string }) => {
  const network = standardNetworks.find(id => !detectNetworkMismatch(id, record.networkId)) ?? record.networkId;
  return JSON.stringify([String(record.walletId), String(record.partyId), network]);
};
const asError = (reason: unknown) => reason instanceof Error ? reason : new Error(String(reason));
/**
 * Status of a failed wallet submission. A user rejection is checked first:
 * wallets such as Loop report it with both `USER_REJECTED` and
 * `details.transactionStatus: 'rejected'`, and it is still `rejected` unless
 * the wallet says the command was already submitted. Any other explicit
 * failed/rejected verdict is `failed`. An outcome PartyLayer cannot know is
 * `unknown` and must never be re-sent.
 */
function failedSubmissionStatus(reason: unknown): TransactionFlowStatus {
  const error = reason as { code?: unknown; details?: { transactionStatus?: unknown; submitted?: unknown } } | null;
  const code = error?.code;
  if (code === 'SUBMISSION_OUTCOME_UNKNOWN') return 'unknown';
  if ((code === 4001 || code === 'USER_REJECTED') && error?.details?.submitted !== true) return 'rejected';
  const transactionStatus = typeof error?.details?.transactionStatus === 'string'
    ? error.details.transactionStatus.toLowerCase() : undefined;
  if (transactionStatus === 'failed' || transactionStatus === 'rejected') return 'failed';
  // The approval window never opened, so the wallet received nothing to sign.
  if (code === 'POPUP_BLOCKED') return 'failed';
  // The wallet states nothing was submitted, so nothing can commit.
  if (error?.details?.submitted === false) return 'failed';
  return 'unknown';
}
const validTimeout = (value: number | undefined, name: string) => {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0 || value > 300_000)) {
    throw new Error(`${name} must be between 1 and 300000`);
  }
};
const EMPTY: readonly TransactionFlowRecord[] = [];
const noop = () => () => {};
const getEmpty = () => EMPTY;

export function useTransactionFlow(parameters: UseTransactionFlowParameters = {}): UseTransactionFlowReturn {
  const { client, session } = usePartyLayerContext();
  const history = useTransactionHistoryStore();
  const shared = useSyncExternalStore(history?.subscribe ?? noop, history?.getSnapshot ?? getEmpty, getEmpty);
  const key = session ? recordKey({ ...session, networkId: toCAIP2Network(session.network).networkId }) : '';
  const active = useRef({ key, session, client, parameters });
  active.current = { key, session, client, parameters };
  const records = useRef<readonly TransactionFlowRecord[]>([]);
  const recordsOwner = useRef(client);
  if (recordsOwner.current !== client) { records.current = []; recordsOwner.current = client; }
  const [entries, setEntries] = useState({ client, records: records.current });
  const [isPending, setPending] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  const confirmations = useRef(new Map<string, AbortController>());
  const epochs = useRef(new Map<string, number>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const controller of confirmations.current.values()) controller.abort();
    };
  }, []);
  const write = useCallback((record: TransactionFlowRecord): TransactionFlowRecord => {
    if (active.current.client === client) {
      records.current = records.current.some(item => item.id === record.id)
        ? records.current.map(item => item.id === record.id ? record : item)
        : [record, ...records.current].slice(0, 20);
      if (mounted.current) setEntries({ client, records: records.current });
    }
    if (history) {
      if (!epochs.current.has(record.id)) epochs.current.set(record.id, history.getEpoch());
      history.write(record, epochs.current.get(record.id));
    }
    return record;
  }, [client, history]);

  const reconcile = useCallback(async (id: string): Promise<TransactionFlowRecord> => {
    if (!mounted.current || active.current.client !== client) throw new Error('Transaction client is no longer active');
    const record = (history?.getSnapshot() ?? records.current).find(item => item.id === id);
    if (!record || recordKey(record) !== active.current.key) throw new Error('Transaction does not belong to the current wallet account and network');
    if (record.status === 'confirmed' || record.status === 'failed' || record.status === 'rejected') return record;
    if (record.status === 'awaitingApproval') throw new Error('Wait for the wallet request to finish before reconciling');
    const { confirm, confirmationTimeoutMs = 30_000 } = active.current.parameters;
    if (!confirm) return record;
    if (!Number.isFinite(confirmationTimeoutMs) || confirmationTimeoutMs <= 0 || confirmationTimeoutMs > 300_000) {
      throw new Error('confirmationTimeoutMs must be between 1 and 300000');
    }
    if (confirmations.current.has(id)) throw new Error('Transaction confirmation is already pending');
    if (history) epochs.current.set(id, history.getEpoch());
    const controller = new AbortController();
    confirmations.current.set(id, controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const cancelled = new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('Ledger confirmation stopped; the transaction outcome is unknown')), { once: true });
        timer = setTimeout(() => controller.abort(), confirmationTimeoutMs);
      });
      const outcome = await Promise.race([confirm({ transaction: record, signal: controller.signal }), cancelled]);
      if (!outcome || !['confirmed', 'failed', 'unknown'].includes(outcome.status)) throw new Error('Invalid ledger confirmation result');
      if (outcome.status === 'confirmed') {
        if (typeof outcome.updateId !== 'string' || !outcome.updateId.trim() ||
          (record.receipt?.updateId && outcome.updateId !== record.receipt.updateId)) {
          throw new Error('Ledger confirmation returned an invalid or conflicting update id');
        }
        return write({ ...record, status: 'confirmed', updateId: outcome.updateId, error: undefined, updatedAt: Date.now() });
      }
      return write({ ...record, status: outcome.status,
        error: outcome.reason ? new Error(outcome.reason) : undefined, updatedAt: Date.now() });
    } catch (reason) {
      return write({ ...record, status: 'unknown', error: asError(reason), updatedAt: Date.now() });
    } finally {
      if (timer) clearTimeout(timer);
      confirmations.current.delete(id);
    }
  }, [client, history, write]);

  const acknowledgeUnknown = useCallback((id: string): TransactionFlowRecord => {
    if (!mounted.current || active.current.client !== client) throw new Error('Transaction client is no longer active');
    const record = (history?.getSnapshot() ?? records.current).find(item => item.id === id);
    if (!record || recordKey(record) !== active.current.key) throw new Error('Transaction does not belong to the current wallet account and network');
    if (record.status !== 'unknown') throw new Error('Only a transaction with an unknown outcome can be acknowledged');
    if (confirmations.current.has(id)) throw new Error('Wait for the pending status check to finish');
    return write({ ...record, status: 'failed', acknowledged: true, updatedAt: Date.now(),
      error: new Error('Dismissed: the user confirmed this transaction did not commit') });
  }, [client, history, write]);

  const submitTransaction = useCallback(async (input: SubmitTransactionParams, metadata?: { commandId: string }): Promise<TransactionFlowRecord> => {
    if (!mounted.current) throw new Error('Transaction flow is unmounted');
    if (active.current.client !== client) throw new Error('Transaction client changed');
    if (pending.current) throw new Error('A transaction request is already pending');
    const captured = active.current;
    if (captured.parameters.blockWhileUnknown) {
      const unresolved = (history?.getSnapshot() ?? records.current)
        .find(item => item.status === 'unknown' && recordKey(item) === captured.key);
      if (unresolved) throw new UnresolvedTransactionError(unresolved.id);
    }
    if (metadata && (typeof metadata.commandId !== 'string' || !metadata.commandId || metadata.commandId.length > 2048 || /\p{Cc}/u.test(metadata.commandId))) throw new Error('Invalid original command id');
    if (metadata && input.signedTx && typeof input.signedTx === 'object' && 'commandId' in input.signedTx &&
      input.signedTx.commandId !== metadata.commandId) throw new Error('Original command id does not match the submitted payload');
    if (!captured.client || !captured.session || captured.session.networkMismatch) throw new Error('Connect a wallet on the supported network first');
    validTimeout(captured.parameters.confirmationTimeoutMs, 'confirmationTimeoutMs');
    const submitTimeoutMs = captured.parameters.submitTimeoutMs;
    validTimeout(submitTimeoutMs, 'submitTimeoutMs');
    pending.current = true;
    setPending(true);
    let record = write({
      id: crypto.randomUUID(), walletId: String(captured.session.walletId),
      partyId: String(captured.session.partyId), networkId: toCAIP2Network(captured.session.network).networkId,
      status: 'awaitingApproval', createdAt: Date.now(), updatedAt: Date.now(),
      ...(metadata ? { commandId: metadata.commandId } : {}),
    });
    let requestedWallet = false;
    let lockReleased = false;
    const releaseLock = () => {
      if (lockReleased) return;
      lockReleased = true;
      pending.current = false;
      if (mounted.current) setPending(false);
    };
    let submitTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const live = await captured.client.getActiveSession();
      if (!live || live.networkMismatch || live.sessionId !== captured.session.sessionId ||
        captured.key !== recordKey({ ...live, networkId: toCAIP2Network(live.network).networkId }) ||
        active.current.session?.sessionId !== captured.session.sessionId || active.current.session?.networkMismatch ||
        active.current.key !== captured.key || active.current.client !== captured.client || !mounted.current) {
        return write({ ...record, status: 'failed', error: new Error('Wallet account or network changed before submission'), updatedAt: Date.now() });
      }
      // Exactly one wallet submission. Read-only confirmation failures never
      // re-enter this call, including when a wallet accepted a timed-out request.
      requestedWallet = true;
      const request = captured.client.submitTransaction(input);
      let receipt: TxReceipt;
      if (submitTimeoutMs === undefined) {
        receipt = await request;
      } else {
        const outcome = await Promise.race([
          request.then(value => ({ value })),
          new Promise<{ timedOut: true }>(resolve => { submitTimer = setTimeout(() => resolve({ timedOut: true }), submitTimeoutMs); }),
        ]);
        if ('timedOut' in outcome) {
          // The wallet may still commit this command: record unknown, release
          // the lock, and only let a late answer refine this same record.
          const timedOut = write({ ...record, status: 'unknown', updatedAt: Date.now(),
            error: new SubmissionOutcomeUnknownError(
              'The wallet did not answer before the submission deadline. The transaction may still commit; check its status before sending again.',
              { walletId: record.walletId, ...(record.commandId ? { commandId: record.commandId } : {}) },
            ) });
          releaseLock();
          const latest = () => (history?.getSnapshot() ?? records.current).find(item => item.id === timedOut.id);
          // An acknowledged record still yields to what the wallet reports.
          const refinable = (item: TransactionFlowRecord | undefined): item is TransactionFlowRecord =>
            item?.status === 'unknown' || item?.acknowledged === true;
          request.then(lateReceipt => {
            const current = latest();
            if (!refinable(current)) return;
            write({ ...current, receipt: lateReceipt, status: 'submitted', acknowledged: undefined, error: undefined, updatedAt: Date.now() });
            // Read-only ledger lookup, exactly as after an on-time receipt.
            if (mounted.current && active.current.key === captured.key && active.current.client === captured.client) {
              reconcile(current.id).catch(() => { /* the record keeps its last status */ });
            }
          }, (lateReason: unknown) => {
            const current = latest();
            const status = failedSubmissionStatus(lateReason);
            if (!refinable(current) || status === 'unknown') return;
            write({ ...current, status, error: asError(lateReason), updatedAt: Date.now() });
          });
          return timedOut;
        }
        receipt = outcome.value;
      }
      record = write({ ...record, receipt, status: 'submitted', updatedAt: Date.now() });
      if (active.current.key !== captured.key || active.current.client !== captured.client || !mounted.current) return record;
      return await reconcile(record.id);
    } catch (reason) {
      const error = asError(reason);
      return write({ ...record, status: !requestedWallet ? 'failed' : failedSubmissionStatus(reason), error, updatedAt: Date.now() });
    } finally {
      if (submitTimer) clearTimeout(submitTimer);
      releaseLock();
    }
  }, [client, history, reconcile, write]);

  const source = history ? shared : entries.client === client ? entries.records : EMPTY;
  const transactions = source.filter(record => recordKey(record) === key).slice(0, 20);
  const hasUnresolved = Boolean(key) && source.some(record => record.status === 'unknown' && recordKey(record) === key);
  return { transaction: transactions[0] ?? null, transactions, isPending, submitTransaction, reconcile, hasUnresolved, acknowledgeUnknown };
}
