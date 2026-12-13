/**
 * The command ids this client has handed to a wallet, so a command id is never
 * a double-spend hazard on one page.
 *
 * Canton deduplicates on the command id, so submitting the same command id
 * again is the safe retry. Two things defeat that:
 *
 * - a second submit of a command id whose first call has not answered yet. It
 *   is refused before anything is sent, as SUBMISSION_OUTCOME_UNKNOWN: the
 *   first call may still commit.
 * - a definite refusal of a command id this page already submitted (a wallet's
 *   "Command ID was already used" -32602, a duplicate the ledger rejects as
 *   -32003, or the user declining the second approval). The refusal is about
 *   the second request only; the first may have committed. Reported as a
 *   definite failure it invites a resubmit under a new command id, which can
 *   pay twice. It becomes SUBMISSION_OUTCOME_UNKNOWN instead.
 *
 * Only ids this page dispatched count; a wallet's answer about an id it never
 * saw from this page is reported as the wallet gave it. The record is bounded:
 * the oldest settled ids are forgotten first. Nothing here submits or retries.
 */
import { SubmissionOutcomeUnknownError, type PartyLayerError } from '@partylayer/core';

/** At most this many command ids are remembered. */
const MAX_COMMANDS = 256;

/** `maybe`: dispatched and may have committed. `not-committed`: the wallet proved it did not. */
type Settled = 'maybe' | 'not-committed';

interface Entry {
  inFlight: boolean;
  settled?: Settled;
  /** The id had been dispatched before the call now in flight. */
  earlier?: boolean;
}

/** One dispatch of a command id. */
export interface CommandDispatch {
  /** The id was dispatched before, from this page, and may have committed. */
  readonly dispatchedBefore: boolean;
  /**
   * The error the caller surfaces for this dispatch's failure: an unknown
   * outcome when the id was dispatched before and the failure is definite,
   * otherwise `error` unchanged. Records the outcome.
   */
  failed(error: PartyLayerError, raw: unknown): PartyLayerError;
  /** The wallet accepted the dispatch. */
  accepted(): void;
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
      'A submission with this command id is still waiting for the wallet. It may still commit; ' +
        'wait for its answer and confirm on the ledger before submitting again.',
      { ...(walletId ? { walletId } : {}), commandId, reason: 'command_in_flight' },
    );
  }

  /**
   * Record that `commandId` is about to be handed to the wallet. Refuses an id
   * already in flight (see {@link assertNotInFlight}). Without a command id
   * there is nothing to record.
   */
  begin(commandId: string | undefined, walletId: string | undefined): CommandDispatch | undefined {
    if (!commandId) return undefined;
    this.assertNotInFlight(commandId, walletId);
    const previous = this.entries.get(commandId);
    const before = previous?.settled;
    this.put(commandId, { inFlight: true, settled: before, earlier: previous !== undefined });
    const dispatchedBefore = before === 'maybe';
    let done = false;
    const settle = (outcome: Settled) => {
      if (done) return;
      done = true;
      // Once an id may have committed, a later answer cannot prove otherwise.
      this.put(commandId, { inFlight: false, settled: dispatchedBefore ? 'maybe' : outcome });
    };
    return {
      dispatchedBefore,
      accepted: () => settle('maybe'),
      failed: (error, raw) => {
        settle(mayHaveCommitted(error) ? 'maybe' : 'not-committed');
        if (!dispatchedBefore || error.code === 'SUBMISSION_OUTCOME_UNKNOWN') return error;
        return new SubmissionOutcomeUnknownError(
          'The wallet refused a command id this page already submitted. The earlier submission may have ' +
            'committed; confirm on the ledger before retrying, and never resubmit under a new command id.',
          { ...(walletId ? { walletId } : {}), commandId, reason: 'command_id_already_submitted' },
          raw instanceof Error ? raw : error,
        );
      },
    };
  }

  /**
   * Whether `commandId` was dispatched from this page before the call now in
   * flight for it (or at all, when none is in flight).
   */
  dispatchedBefore(commandId: string): boolean {
    const entry = this.entries.get(commandId);
    return !!entry && (!entry.inFlight || entry.earlier === true);
  }

  private put(commandId: string, entry: Entry): void {
    this.entries.delete(commandId);
    this.entries.set(commandId, entry);
    if (this.entries.size <= MAX_COMMANDS) return;
    // Forget the oldest settled id; an id still in flight is always kept.
    for (const [id, value] of this.entries) {
      if (!value.inFlight) {
        this.entries.delete(id);
        return;
      }
    }
  }
}
