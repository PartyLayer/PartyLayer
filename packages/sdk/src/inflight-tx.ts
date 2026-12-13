/**
 * The call's own answer wins over a pushed failure for the command it is
 * submitting.
 *
 * A CIP-0103 wallet may push `txChanged` `failed` or `rejected` for a command
 * and then answer the submit call itself: the user's refusal (4001), a
 * definite -32003, or an unknown outcome. Forwarded at once, the pushed status
 * becomes the command's only terminal `tx:status`, and the call's own, more
 * precise answer is dropped as a duplicate (a refusal is then reported as a
 * ledger failure).
 *
 * So the generic bridges hold a pushed `failed` / `rejected` whose command id
 * is the id of a submit call still running (through the bridge, or through
 * `asProvider()` on the same wallet), until that call settles:
 *
 * - the call reports a terminal status itself (a receipt with a Canton update
 *   id, a -32003 failure, the user's refusal, or an error proving nothing was
 *   submitted): the held status is dropped;
 * - otherwise (an acknowledgement, an unknown outcome, or any other error):
 *   the held status is delivered, exactly as it would have been.
 *
 * Statuses for other command ids are never held, and the bridge holds nothing
 * for a call whose command id is unknown until it answers (a submit without a
 * command id; the client holds for a typed transfer itself). At most one
 * status per command id and status is held. Whether a delivered failure may
 * end the command is the client's decision: a failure for a command id it
 * dispatched again after it may have committed is never reported (see
 * DispatchedCommands). Nothing here submits or retries.
 */
import {
  isCantonUpdateId, isTransactionRejected, mapUnknownErrorToPartyLayerError,
} from '@partylayer/core';

/** At most this many command ids have pushed statuses held at once. */
const MAX_HELD = 32;

/** The command id a `submitTransaction` call carries (`signedTx.commandId`, or a direct payload's). */
export function submittedCommandId(params: unknown): string | undefined {
  const outer = params && typeof params === 'object' && !Array.isArray(params) ? params as Record<string, unknown> : undefined;
  const payload = outer && Object.prototype.hasOwnProperty.call(outer, 'signedTx') ? outer.signedTx : outer;
  const value = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as { commandId?: unknown }).commandId : undefined;
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Whether a failed call reports a terminal status for its command itself,
 * exactly as the client does: a wallet failure or rejection (-32003, an
 * explicit failed/rejected result), the user's refusal, or an error proving
 * nothing was submitted. Anything else (an unknown outcome, 4100, 4900,
 * -32602, a timeout, an uncoded error) does not.
 */
export function errorIsVerdict(err: unknown): boolean {
  if (isTransactionRejected(err)) return true;
  const error = mapUnknownErrorToPartyLayerError(err, { phase: 'submitTransaction' });
  if (error.code === 'SUBMISSION_OUTCOME_UNKNOWN') return false;
  const status = error.details?.transactionStatus;
  return status === 'failed' || status === 'rejected' || error.details?.submitted === false ||
    (error.code === 'USER_REJECTED' && error.details?.submitted !== true);
}

/** Whether a call's result names a real Canton update id (a committed verdict). */
export function resultIsVerdict(result: unknown): boolean {
  const updateId = result && typeof result === 'object' ? (result as { updateId?: unknown }).updateId : undefined;
  return isCantonUpdateId(updateId);
}

interface Held {
  commandId: string;
  status: string;
  deliver: () => void;
}

/**
 * Pushed terminal statuses waiting for an answer. One entry per command id and
 * status (a repeated push adds nothing), and at most {@link MAX_HELD} command
 * ids: past that, the oldest id's statuses are delivered at once rather than
 * lost, so repeated pushes for one id never evict another id's status.
 */
export class HeldStatuses {
  private entries: Held[] = [];

  get size(): number {
    return this.entries.length;
  }

  add(commandId: string, status: string, deliver: () => void): void {
    if (this.entries.some((entry) => entry.commandId === commandId && entry.status === status)) return;
    this.entries.push({ commandId, status, deliver });
    const ids = new Set(this.entries.map((entry) => entry.commandId));
    if (ids.size <= MAX_HELD) return;
    const oldest = this.entries[0].commandId;
    for (const entry of this.take((id) => id === oldest)) entry.deliver();
  }

  /** Remove and return the entries whose command id matches. */
  take(matches: (commandId: string) => boolean): Held[] {
    const taken = this.entries.filter((entry) => matches(entry.commandId));
    this.entries = this.entries.filter((entry) => !matches(entry.commandId));
    return taken;
  }

  /** The distinct command ids held. */
  ids(): string[] {
    return [...new Set(this.entries.map((entry) => entry.commandId))];
  }
}

/** @internal Each generic bridge's calls in flight, for submissions sent around it (`asProvider()`). */
export const bridgeInflight = new WeakMap<object, InflightCommands>();

/** One bridge's submit calls in flight, and the pushed terminal statuses held for them. */
export class InflightCommands {
  /** Command ids being submitted, with the number of calls for each. */
  private readonly submits = new Map<string, number>();
  private readonly held = new HeldStatuses();

  /** Whether a pushed status for `commandId` is held while its submit call runs. */
  holds(commandId: unknown, status: unknown): commandId is string {
    return (status === 'failed' || status === 'rejected') && typeof commandId === 'string' &&
      this.submits.has(commandId);
  }

  /** Keep a pushed terminal status until the call for its command answers. */
  hold(commandId: string, status: string, deliver: () => void): void {
    this.held.add(commandId, status, deliver);
  }

  /**
   * Start one call for `commandId`. Returns its settle function: `true` when
   * the call reports a terminal status itself. Without a command id nothing is
   * held, and settling does nothing.
   */
  begin(commandId: string | undefined): (verdict: boolean) => void {
    if (!commandId) return () => {};
    this.submits.set(commandId, (this.submits.get(commandId) ?? 0) + 1);
    let done = false;
    return (verdict) => {
      if (done) return;
      done = true;
      const count = (this.submits.get(commandId) ?? 1) - 1;
      if (count > 0) {
        this.submits.set(commandId, count);
        if (!verdict) return;
      } else this.submits.delete(commandId);
      const mine = this.held.take((id) => id === commandId);
      if (!verdict) for (const entry of mine) entry.deliver();
    };
  }

  /** Run one submit call for `commandId`. */
  async run<T>(commandId: string | undefined, call: () => Promise<T>): Promise<T> {
    const settle = this.begin(commandId);
    let result: T;
    try {
      result = await call();
    } catch (err) {
      settle(errorIsVerdict(err));
      throw err;
    }
    settle(resultIsVerdict(result));
    return result;
  }
}
