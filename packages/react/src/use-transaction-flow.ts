'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CANTON_NETWORKS, SubmissionOutcomeUnknownError, detectNetworkMismatch, isCantonUpdateId, submissionErrorOutcome, toCAIP2Network, type SubmitTransactionParams, type TxReceipt } from '@partylayer/core';
import type { TxStatusEvent } from '@partylayer/sdk';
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
  /**
   * The ledger end the app read before submitting, when it passed one in the
   * submission metadata. Kept in the transaction journal, so a confirmation
   * after a reload (for example `confirmTransaction` or `resolveCommand`)
   * still searches only after the submission instead of from offset 0.
   */
  readonly beginExclusive?: number;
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
 * submission for the same wallet/party/network is still open: awaiting the
 * wallet, being checked on the ledger, or with an unknown outcome. Wait for
 * the wallet, resolve it with `reconcile(id)` or dismiss an unknown one with
 * `acknowledgeUnknown(id)`.
 */
export class UnresolvedTransactionError extends Error {
  readonly code = 'UNRESOLVED_TRANSACTION';
  constructor(readonly transactionId: string) {
    super('An earlier transaction for this account is still open or its outcome is unknown. Wait for it, check its status (or confirm it did not commit) before sending another.');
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
   * wallet/party/network is still open (see `hasUnresolved`), including one
   * started by another flow or a form that remounted, and records restored
   * from the transaction journal. Resolve it with `reconcile(id)` or dismiss it
   * with `acknowledgeUnknown(id)` first. Default: false (opt-in), because an
   * app without a `confirm` reader could otherwise only proceed through
   * `acknowledgeUnknown`.
   */
  blockWhileUnknown?: boolean;
}

/** Optional facts the app captured before submitting. */
export interface TransactionFlowMetadata {
  /** The app's command id; must equal `signedTx.commandId` when the payload has one. */
  commandId: string;
  /** Ledger end read before submitting (a non-negative integer offset). */
  beginExclusive?: number;
}

export interface UseTransactionFlowReturn {
  /** Latest transaction for the CURRENT wallet/party/network; null if none. */
  transaction: TransactionFlowRecord | null;
  /** History for the current identity, newest first; at most twenty records. */
  transactions: readonly TransactionFlowRecord[];
  isPending: boolean;
  /**
   * One wallet call, no automatic retry. Inspect the returned status, including
   * unknown. With `metadata.commandId`, a later wallet `tx:status` for that
   * command (committed with a real Canton update id, failed or rejected)
   * refines a `submitted` or `unknown` record. One that arrives while the
   * wallet call is still running is kept and applied when that call answers
   * without a verdict of its own; a pushed update id wins over a failure.
   * A pushed failed/rejected ends a record only while it is the sole record
   * with that command id: with an earlier attempt on record (an unknown or
   * acknowledged one, for example) it may belong to that attempt, so the later
   * one keeps its own status (`submitted` or `unknown`).
   */
  submitTransaction(parameters: SubmitTransactionParams, metadata?: TransactionFlowMetadata): Promise<TransactionFlowRecord>;
  /** Repeat only the read-only confirmation lookup. Never resubmits. */
  reconcile(id: string): Promise<TransactionFlowRecord>;
  /**
   * True while a submission for the current wallet/party/network is still
   * open: `awaitingApproval` (the wallet has not answered, also when another
   * flow or a remounted form sent it), `unknown` (also from the journal), or
   * `submitted` while a `confirm` reader still has to check it. Use it to
   * disable a Send button.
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
  // One classifier, shared with the toasts: `failed` only when the error proves
  // nothing committed (a popup that never opened, nothing submitted, the
  // wallet's own failed verdict).
  return submissionErrorOutcome(reason);
}
/** The error recorded when the wallet itself reported the command ended. */
const walletEnded = (status: 'failed' | 'rejected') =>
  new Error(status === 'rejected' ? 'The wallet reported the transaction rejected' : 'The wallet reported the transaction failed');
/**
 * True when `recordId` is the only journal record with `commandId`, in any
 * status and for any account. A wallet failure carries only the command id, so
 * with an earlier attempt on record it may belong to that attempt and proves
 * nothing about this one.
 */
const soleAttempt = (records: readonly TransactionFlowRecord[], recordId: string, commandId: string) =>
  records.every(item => item.commandId !== commandId || item.id === recordId);
const validTimeout = (value: number | undefined, name: string) => {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0 || value > 300_000)) {
    throw new Error(`${name} must be between 1 and 300000`);
  }
};
/**
 * A submission whose outcome is still open: the wallet has not answered, nothing
 * proves it ended, or (with a `confirm` reader) its ledger check is still due.
 */
export const isOpenTransaction = (record: TransactionFlowRecord, confirming: boolean) =>
  record.status === 'unknown' || record.status === 'awaitingApproval' || (confirming && record.status === 'submitted');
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
  /** Records a wallet event refined while their ledger lookup was running. */
  const recheck = useRef(new Set<string>());
  /** Update ids a wallet pushed for a command whose own call has not answered yet. */
  const pushedUpdates = useRef(new Map<string, string>());
  /**
   * A terminal failed/rejected the wallet itself pushed for a command whose own
   * call has not answered yet, with the record it was kept for. Applied only to
   * that record, only while it is the sole attempt with the command id, and
   * only when its call settles without a verdict of its own; a pushed update id
   * always wins over it.
   */
  const pushedEnds = useRef(new Map<string, { recordId: string; status: 'failed' | 'rejected' }>());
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
    const latest = () => (history?.getSnapshot() ?? records.current).find(item => item.id === id);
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
      // A wallet event may have refined the record during the lookup.
      const base = latest() ?? record;
      if (outcome.status === 'confirmed') {
        // Only a Canton update id (1220 multihash) proves a commit.
        if (!isCantonUpdateId(outcome.updateId) ||
          (base.receipt?.updateId && outcome.updateId !== base.receipt.updateId)) {
          throw new Error('Ledger confirmation returned an invalid or conflicting update id');
        }
        return write({ ...base, status: 'confirmed', updateId: outcome.updateId, error: undefined, updatedAt: Date.now() });
      }
      if (base !== record) return base;
      return write({ ...record, status: outcome.status,
        error: outcome.reason ? new Error(outcome.reason) : undefined, updatedAt: Date.now() });
    } catch (reason) {
      const base = latest();
      if (base && base !== record) return base;
      return write({ ...record, status: 'unknown', error: asError(reason), updatedAt: Date.now() });
    } finally {
      if (timer) clearTimeout(timer);
      confirmations.current.delete(id);
      // A wallet event arrived during the lookup: check again with what it added.
      if (recheck.current.delete(id)) void Promise.resolve().then(() => reconcileRef.current(id)).catch(() => { /* keeps its last status */ });
    }
  }, [client, history, write]);
  const reconcileRef = useRef(reconcile);
  reconcileRef.current = reconcile;

  /**
   * A wallet's later word on a command this flow submitted. Only a terminal
   * status for the record's own app command id, on the current session, moves a
   * `submitted` or `unknown` record:
   * - `committed` with a real Canton update id records that id on the receipt
   *   (status `submitted`) and runs the read-only `confirm` lookup. It also
   *   reopens a record the user acknowledged as not committed.
   * - `failed` / `rejected` pushed by the wallet itself (`source: 'wallet'`)
   *   ends the record, but only while it is the sole record with that command
   *   id: it carries no per-call correlation, so with another attempt on record
   *   it could belong to that one. Statuses the client derives from another
   *   call with the same command id are not evidence about this submission and
   *   are ignored.
   * Nothing here ever submits.
   */
  const refineFromWallet = useCallback((event: TxStatusEvent) => {
    if (!mounted.current || active.current.client !== client) return;
    const current = active.current.session;
    if (!current || current.networkMismatch || !event || event.sessionId !== current.sessionId) return;
    const commandId = typeof event.commandId === 'string' && event.commandId ? event.commandId : undefined;
    if (!commandId) return;
    const committed = event.status === 'committed';
    const ended = (event.status === 'failed' || event.status === 'rejected') && event.source === 'wallet';
    if (!committed && !ended) return;
    const updateId = committed ? [event.updateId, event.txId].find(isCantonUpdateId) : undefined;
    if (committed && !updateId) return;
    const all = history?.getSnapshot() ?? records.current;
    const candidates = all.filter(item => item.commandId === commandId && recordKey(item) === active.current.key);
    // The call still running answers for itself. Keep what the wallet pushed
    // for it: an update id for its receipt, which may be only an
    // acknowledgement, or a failed/rejected for a call that ends without a
    // verdict of its own (an uncoded error or an unknown outcome). A failure is
    // kept only when no earlier attempt with this command id is on record.
    if (candidates[0]?.status === 'awaitingApproval') {
      if (updateId) pushedUpdates.current.set(commandId, updateId);
      else if (soleAttempt(all, candidates[0].id, commandId)) {
        pushedEnds.current.set(commandId, { recordId: candidates[0].id, status: event.status === 'rejected' ? 'rejected' : 'failed' });
      }
      return;
    }
    const record = candidates.find(item =>
      item.status === 'submitted' || item.status === 'unknown' || (committed && item.acknowledged === true));
    if (!record) return;
    // A failure matched by command id alone may belong to another attempt with
    // the same id: it ends no record while more than one is on record.
    if (!committed && !soleAttempt(all, record.id, commandId)) return;
    if (committed) {
      if (record.receipt?.updateId && record.receipt.updateId !== updateId) return;
      if (record.status === 'submitted' && record.receipt?.updateId === updateId) return;
      write({ ...record, status: 'submitted', acknowledged: undefined, error: undefined, updatedAt: Date.now(),
        receipt: { ...(record.receipt ?? { submittedAt: record.createdAt }), commandId: record.receipt?.commandId ?? commandId, updateId } });
      if (confirmations.current.has(record.id)) recheck.current.add(record.id);
      else reconcile(record.id).catch(() => { /* the record keeps its last status */ });
      return;
    }
    const status = event.status === 'rejected' ? 'rejected' : 'failed';
    write({ ...record, status, updatedAt: Date.now(), error: walletEnded(status) });
  }, [client, history, reconcile, write]);
  useEffect(() => {
    if (!client || typeof client.on !== 'function') return;
    return client.on<TxStatusEvent>('tx:status', refineFromWallet);
  }, [client, refineFromWallet]);

  const acknowledgeUnknown = useCallback((id: string): TransactionFlowRecord => {
    if (!mounted.current || active.current.client !== client) throw new Error('Transaction client is no longer active');
    const record = (history?.getSnapshot() ?? records.current).find(item => item.id === id);
    if (!record || recordKey(record) !== active.current.key) throw new Error('Transaction does not belong to the current wallet account and network');
    if (record.status !== 'unknown') throw new Error('Only a transaction with an unknown outcome can be acknowledged');
    if (confirmations.current.has(id)) throw new Error('Wait for the pending status check to finish');
    return write({ ...record, status: 'failed', acknowledged: true, updatedAt: Date.now(),
      error: new Error('Dismissed: the user confirmed this transaction did not commit') });
  }, [client, history, write]);

  const submitTransaction = useCallback(async (input: SubmitTransactionParams, metadata?: TransactionFlowMetadata): Promise<TransactionFlowRecord> => {
    if (!mounted.current) throw new Error('Transaction flow is unmounted');
    if (active.current.client !== client) throw new Error('Transaction client changed');
    if (pending.current) throw new Error('A transaction request is already pending');
    const captured = active.current;
    if (captured.parameters.blockWhileUnknown) {
      const unresolved = (history?.getSnapshot() ?? records.current)
        .find(item => isOpenTransaction(item, Boolean(captured.parameters.confirm)) && recordKey(item) === captured.key);
      if (unresolved) throw new UnresolvedTransactionError(unresolved.id);
    }
    if (metadata && (typeof metadata.commandId !== 'string' || !metadata.commandId || metadata.commandId.length > 2048 || /\p{Cc}/u.test(metadata.commandId))) throw new Error('Invalid original command id');
    if (metadata && input.signedTx && typeof input.signedTx === 'object' && 'commandId' in input.signedTx &&
      input.signedTx.commandId !== metadata.commandId) throw new Error('Original command id does not match the submitted payload');
    if (metadata?.beginExclusive !== undefined && (!Number.isSafeInteger(metadata.beginExclusive) || metadata.beginExclusive < 0)) {
      throw new Error('beginExclusive must be a non-negative integer ledger offset');
    }
    if (!captured.client || !captured.session || captured.session.networkMismatch) throw new Error('Connect a wallet on the supported network first');
    validTimeout(captured.parameters.confirmationTimeoutMs, 'confirmationTimeoutMs');
    const submitTimeoutMs = captured.parameters.submitTimeoutMs;
    validTimeout(submitTimeoutMs, 'submitTimeoutMs');
    pending.current = true;
    setPending(true);
    // A failure kept for an earlier call with this command id never carries over.
    if (metadata) pushedEnds.current.delete(metadata.commandId);
    let record = write({
      id: crypto.randomUUID(), walletId: String(captured.session.walletId),
      partyId: String(captured.session.partyId), networkId: toCAIP2Network(captured.session.network).networkId,
      status: 'awaitingApproval', createdAt: Date.now(), updatedAt: Date.now(),
      ...(metadata ? { commandId: metadata.commandId } : {}),
      ...(metadata?.beginExclusive !== undefined ? { beginExclusive: metadata.beginExclusive } : {}),
    });
    let requestedWallet = false;
    /** The wallet call itself answered; later errors come from the read-only lookup. */
    let walletAnswered = false;
    let lockReleased = false;
    const releaseLock = () => {
      if (lockReleased) return;
      lockReleased = true;
      pending.current = false;
      if (mounted.current) setPending(false);
    };
    let submitTimer: ReturnType<typeof setTimeout> | undefined;
    /** A wallet failure kept for this very record while it is still the sole attempt with its command id. */
    const keptEnd = (): 'failed' | 'rejected' | undefined => {
      const kept = metadata ? pushedEnds.current.get(metadata.commandId) : undefined;
      if (!metadata || !kept || kept.recordId !== record.id) return undefined;
      return soleAttempt(history?.getSnapshot() ?? records.current, record.id, metadata.commandId) ? kept.status : undefined;
    };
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
      // Pin the call to the session checked above, and tag its tx:status
      // events with the app's command id.
      const request = captured.client.submitTransaction(input, {
        ...(captured.session.sessionId ? { expectedSessionId: String(captured.session.sessionId) } : {}),
        ...(metadata ? { requestCommandId: metadata.commandId } : {}),
      });
      let receipt: TxReceipt;
      if (submitTimeoutMs === undefined) {
        receipt = await request;
      } else {
        const outcome = await Promise.race([
          request.then(value => ({ value })),
          new Promise<{ timedOut: true }>(resolve => { submitTimer = setTimeout(() => resolve({ timedOut: true }), submitTimeoutMs); }),
        ]);
        if ('timedOut' in outcome) {
          const pushedEarly = metadata ? pushedUpdates.current.get(metadata.commandId) : undefined;
          if (pushedEarly && metadata) {
            // The wallet already pushed a committed update id for this command:
            // keep it, confirm it read-only, and let no late answer undo it.
            const pushedRecord = write({ ...record, status: 'submitted', error: undefined, updatedAt: Date.now(),
              receipt: { submittedAt: record.createdAt, commandId: metadata.commandId, updateId: pushedEarly } });
            releaseLock();
            request.catch(() => { /* the pushed update id outweighs any late error */ });
            if (active.current.key !== captured.key || active.current.client !== captured.client || !mounted.current) return pushedRecord;
            return await reconcile(pushedRecord.id).catch(() => pushedRecord);
          }
          const endedEarly = keptEnd();
          // The wallet itself already reported this command failed or rejected:
          // that is the outcome, not an unknown one. A late receipt that
          // carries a real update id still outweighs it.
          if (endedEarly && !pushedEarly) {
            const ended = write({ ...record, status: endedEarly, error: walletEnded(endedEarly), updatedAt: Date.now() });
            releaseLock();
            request.then(lateReceipt => {
              const current = (history?.getSnapshot() ?? records.current).find(item => item.id === ended.id);
              if (!lateReceipt.updateId || current?.status !== endedEarly) return;
              write({ ...current, receipt: lateReceipt, status: 'submitted', error: undefined, updatedAt: Date.now() });
              if (mounted.current && active.current.key === captured.key && active.current.client === captured.client) {
                reconcile(current.id).catch(() => { /* the record keeps its last status */ });
              }
            }, () => { /* the wallet's own failure already ended the record */ });
            return ended;
          }
          // The wallet may still commit this command: record unknown, release
          // the lock, and only let a late answer refine this same record.
          const timedOut = write({ ...record, status: 'unknown', updatedAt: Date.now(),
            error: new SubmissionOutcomeUnknownError(
              'The wallet did not answer before the submission deadline. The transaction may still commit; check its status in the wallet or on the ledger.',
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
            const receiptWithId = pushedEarly && !lateReceipt.updateId ? { ...lateReceipt, updateId: pushedEarly } : lateReceipt;
            write({ ...current, receipt: receiptWithId, status: 'submitted', acknowledged: undefined, error: undefined, updatedAt: Date.now() });
            // Read-only ledger lookup, exactly as after an on-time receipt.
            if (mounted.current && active.current.key === captured.key && active.current.client === captured.client) {
              reconcile(current.id).catch(() => { /* the record keeps its last status */ });
            }
          }, (lateReason: unknown) => {
            const current = latest();
            const status = failedSubmissionStatus(lateReason);
            // A committed update id the wallet pushed meanwhile outweighs a late error.
            if (!refinable(current) || status === 'unknown' || current.receipt?.updateId) return;
            write({ ...current, status, error: asError(lateReason), updatedAt: Date.now() });
          });
          return timedOut;
        }
        receipt = outcome.value;
      }
      walletAnswered = true;
      const pushed = metadata ? pushedUpdates.current.get(metadata.commandId) : undefined;
      if (pushed && !receipt.updateId) receipt = { ...receipt, updateId: pushed };
      // Only an acknowledgement came back, and the wallet itself already
      // reported this command failed or rejected: that ends it.
      const ended = !receipt.updateId ? keptEnd() : undefined;
      if (ended) return write({ ...record, receipt, status: ended, error: walletEnded(ended), updatedAt: Date.now() });
      record = write({ ...record, receipt, status: 'submitted', updatedAt: Date.now() });
      if (active.current.key !== captured.key || active.current.client !== captured.client || !mounted.current) return record;
      return await reconcile(record.id);
    } catch (reason) {
      const error = asError(reason);
      const status = !requestedWallet ? 'failed' : failedSubmissionStatus(reason);
      if (requestedWallet && metadata && !walletAnswered) {
        // What the wallet itself pushed for this command while its call was
        // running is evidence the error lacks. A committed update id wins over
        // any error, a definite-looking one included: the command may have
        // committed, so it is confirmed read-only, never sent again.
        const pushed = pushedUpdates.current.get(metadata.commandId);
        if (pushed) {
          record = write({ ...record, status: 'submitted', error: undefined, updatedAt: Date.now(),
            receipt: { submittedAt: record.createdAt, commandId: metadata.commandId, updateId: pushed } });
          if (active.current.key !== captured.key || active.current.client !== captured.client || !mounted.current) return record;
          return await reconcile(record.id).catch(() => record);
        }
        const ended = status === 'unknown' ? keptEnd() : undefined;
        if (ended) return write({ ...record, status: ended, error: walletEnded(ended), updatedAt: Date.now() });
      }
      return write({ ...record, status, error, updatedAt: Date.now() });
    } finally {
      if (submitTimer) clearTimeout(submitTimer);
      if (metadata) { pushedUpdates.current.delete(metadata.commandId); pushedEnds.current.delete(metadata.commandId); }
      releaseLock();
    }
  }, [client, history, reconcile, write]);

  const source = history ? shared : entries.client === client ? entries.records : EMPTY;
  const transactions = source.filter(record => recordKey(record) === key).slice(0, 20);
  const confirming = Boolean(parameters.confirm);
  const hasUnresolved = Boolean(key) && source.some(record => isOpenTransaction(record, confirming) && recordKey(record) === key);
  return { transaction: transactions[0] ?? null, transactions, isPending, submitTransaction, reconcile, hasUnresolved, acknowledgeUnknown };
}
