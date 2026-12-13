/**
 * The command ids this client has handed to a wallet, so a command id is never
 * a double-spend hazard within one client.
 *
 * Canton deduplicates on the command id, so submitting the same command id
 * again is the safe retry. Two things defeat that:
 *
 * - a second submit of a command id whose first call has not answered yet. It
 *   is refused before anything is sent, as SUBMISSION_OUTCOME_UNKNOWN: the
 *   first call may still commit.
 * - a definite refusal of a command id this client already submitted (a wallet's
 *   "Command ID was already used" -32602, a duplicate the ledger rejects as
 *   -32003, or the user declining the second approval). The refusal is about
 *   the second request only; the first may have committed. Reported as a
 *   definite failure it invites a resubmit under a new command id, which can
 *   pay twice. It becomes SUBMISSION_OUTCOME_UNKNOWN instead.
 *
 * A failure the wallet pushes (`txChanged`) for a reused command id is not
 * reported either: it may describe either dispatch (see {@link reused}).
 *
 * Only ids this client dispatched count; a wallet's answer about an id it
 * never saw from this client is reported as the wallet gave it. The record is
 * bounded: the oldest ids proven not committed are forgotten first, then the
 * oldest that may have committed; an id in flight is always kept. Nothing here
 * submits or retries.
 */
import { SubmissionOutcomeUnknownError, type PartyLayerError } from '@partylayer/core';

/** At most this many command ids are remembered. */
const MAX_COMMANDS = 256;

/** `maybe`: dispatched and may have committed. `not-committed`: the wallet proved it did not. */
type Settled = 'maybe' | 'not-committed';

interface Entry {
  inFlight: boolean;
  /** The session the dispatch in flight was sent from. */
  session?: string;
  settled?: Settled;
  /** Dispatched again after an earlier dispatch that may have committed. */
  reused?: boolean;
  /** The client reported a failure the wallet pushed for the dispatch in flight. */
  pushedFailure?: boolean;
  /** The wallet pushed a commit for the id: it may have committed, for good. */
  committedSeen?: boolean;
}

/** One dispatch of a command id. */
export interface CommandDispatch {
  /** The id was dispatched before, from this client, and may have committed. */
  readonly dispatchedBefore: boolean;
  /**
   * The error the caller surfaces for this dispatch's failure: an unknown
   * outcome when the id was dispatched before and the failure is definite,
   * otherwise `error` unchanged. Records the outcome.
   */
  failed(error: PartyLayerError, raw: unknown): PartyLayerError;
  /** The wallet accepted the dispatch; `committed` when it proved a commit. */
  accepted(committed?: boolean): void;
}

/**
 * Whether a failed submission may still have committed. An unknown outcome
 * and an error with no verdict (a timeout, a transport or internal failure)
 * may. A wallet failure or refusal, or an error that proves nothing was
 * submitted, may not; neither may another definite wallet answer.
 */
export function mayHaveCommitted(error: PartyLayerError): boolean {
  if (error.code === 'SUBMISSION_OUTCOME_UNKNOWN' || error.details?.submitted === true) return true;
  const status = error.details?.transactionStatus;
  if (status === 'failed' || status === 'rejected' || error.details?.submitted === false) return false;
  return error.code === 'TIMEOUT' || error.code === 'TRANSPORT_ERROR' || error.code === 'INTERNAL_ERROR';
}

export class DispatchedCommands {
  private readonly entries = new Map<string, Entry>();

  /**
   * Refuse a command id whose earlier submission has not answered yet. Throws
   * SUBMISSION_OUTCOME_UNKNOWN; nothing has been sent for this call.
   */
  assertNotInFlight(commandId: string | undefined, walletId: string | undefined): void {
    if (!commandId || !this.entries.get(commandId)?.inFlight) return;
    throw new SubmissionOutcomeUnknownError(
      'This command id is still waiting for the wallet and may commit; confirm on the ledger.',
      { ...(walletId ? { walletId } : {}), commandId, reason: 'command_in_flight' },
    );
  }

  /**
   * Record that `commandId` is about to be handed to the wallet. Refuses an id
   * already in flight (see {@link assertNotInFlight}). Without a command id
   * there is nothing to record.
   */
  begin(commandId: string | undefined, walletId: string | undefined, session?: string): CommandDispatch | undefined {
    if (!commandId) return undefined;
    this.assertNotInFlight(commandId, walletId);
    const previous = this.entries.get(commandId);
    const before = previous?.settled;
    const dispatchedBefore = before === 'maybe';
    const reused = dispatchedBefore || previous?.reused === true;
    const committedSeen = previous?.committedSeen;
    this.put(commandId, { inFlight: true, session, settled: before, reused, committedSeen });
    let done = false;
    const settle = (outcome: Settled, committed = false) => {
      if (done) return;
      done = true;
      // Once an id may have committed, a later answer cannot prove otherwise.
      // A failure the wallet pushed for the only dispatch, reported as its
      // terminal status, is that dispatch's outcome.
      const current = this.entries.get(commandId);
      const seen = current?.committedSeen === true;
      const pushed = !committed && current?.pushedFailure === true;
      this.put(commandId, {
        inFlight: false, settled: dispatchedBefore || seen ? 'maybe' : pushed ? 'not-committed' : outcome,
        reused, committedSeen: seen,
      });
    };
    return {
      dispatchedBefore,
      accepted: (committed) => settle('maybe', committed),
      failed: (error, raw) => {
        settle(mayHaveCommitted(error) ? 'maybe' : 'not-committed');
        if (!dispatchedBefore || error.code === 'SUBMISSION_OUTCOME_UNKNOWN') return error;
        return new SubmissionOutcomeUnknownError(
          'Command id already submitted and may have committed; confirm on the ledger, never resubmit under a new id.',
          { ...(walletId ? { walletId } : {}), commandId, reason: 'command_id_already_submitted' },
          raw instanceof Error ? raw : error,
        );
      },
    };
  }

  /** Whether this client ever dispatched `commandId` (as far as it remembers). */
  knows(commandId: string): boolean {
    return this.entries.has(commandId);
  }

  /**
   * The client reported a `failed` / `rejected` the wallet pushed for
   * `commandId` as its terminal status. For an id dispatched once, that is the
   * dispatch's outcome: it did not commit, so a retry of the same id is a first
   * dispatch again and its own answers stay definite. A reused id is never
   * reported this way, and is left unchanged.
   */
  failedByWallet(commandId: string): void {
    const entry = this.entries.get(commandId);
    if (!entry || entry.reused || entry.committedSeen) return;
    if (entry.inFlight) entry.pushedFailure = true;
    else entry.settled = 'not-committed';
  }

  /**
   * The wallet pushed a commit for `commandId` (a committed status or a Canton
   * update id), reported or not. It may have committed, for good: no earlier
   * or later pushed failure makes a refusal of it definite.
   */
  pushedCommit(commandId: string): void {
    const entry = this.entries.get(commandId);
    if (!entry) return;
    entry.committedSeen = true;
    if (!entry.inFlight) entry.settled = 'maybe';
  }

  /**
   * Record a command id a wallet named for a call that is not dispatched here
   * by id (a typed transfer's answer). `mayHaveCommitted` false only when the
   * answer proved it did not commit. An id in flight is left alone.
   */
  record(commandId: string, mayHaveCommitted: boolean): void {
    const entry = this.entries.get(commandId);
    if (entry?.inFlight) return;
    const settled: Settled = mayHaveCommitted || entry?.settled === 'maybe' ? 'maybe' : 'not-committed';
    this.put(commandId, { inFlight: false, settled, reused: entry?.reused, committedSeen: entry?.committedSeen });
  }

  /** Whether a dispatch of `commandId` sent from `session` has not answered yet. */
  inFlight(commandId: string, session: string): boolean {
    const entry = this.entries.get(commandId);
    return entry?.inFlight === true && entry.session === session;
  }

  /**
   * Whether `commandId` was dispatched again after a dispatch that may have
   * committed. A failure the wallet pushes for it may describe either
   * dispatch, so it never ends the command; the calls' own answers stand.
   */
  reused(commandId: string): boolean {
    return this.entries.get(commandId)?.reused === true;
  }

  private put(commandId: string, entry: Entry): void {
    this.entries.delete(commandId);
    this.entries.set(commandId, entry);
    if (this.entries.size <= MAX_COMMANDS) return;
    // Forget the oldest id proven not committed, else the oldest that may
    // have committed; an id still in flight is always kept.
    let victim: string | undefined;
    for (const [id, value] of this.entries) {
      if (value.inFlight) continue;
      if (value.settled === 'not-committed') {
        victim = id;
        break;
      }
      victim ??= id;
    }
    if (victim !== undefined) this.entries.delete(victim);
  }
}
