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
 * Statuses for other command ids are never held, and nothing is held for a
 * call whose command id is unknown until it answers (a typed transfer, or a
 * submit without a command id). Whether a delivered failure may end the
 * command is the client's decision: a failure for a command id it dispatched
 * more than once is never reported (see DispatchedCommands). Nothing here
 * submits or retries.
 */
import {
  isCantonUpdateId, isTransactionRejected, mapUnknownErrorToPartyLayerError,
} from '@partylayer/core';

/** At most this many pushed statuses are held at once; the oldest goes first. */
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
  deliver: () => void;
}

/** @internal Each generic bridge's calls in flight, for submissions sent around it (`asProvider()`). */
export const bridgeInflight = new WeakMap<object, InflightCommands>();

/** One bridge's submit calls in flight, and the pushed terminal statuses held for them. */
export class InflightCommands {
  /** Command ids being submitted, with the number of calls for each. */
  private readonly submits = new Map<string, number>();
  private held: Held[] = [];

  /** Whether a pushed status for `commandId` is held while its submit call runs. */
  holds(commandId: unknown, status: unknown): commandId is string {
    return (status === 'failed' || status === 'rejected') && typeof commandId === 'string' &&
      this.submits.has(commandId);
  }

  /** Keep a pushed terminal status until the call for its command answers. */
  hold(commandId: string, deliver: () => void): void {
    this.held.push({ commandId, deliver });
    if (this.held.length > MAX_HELD) this.held.shift();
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
      const mine = this.held.filter((entry) => entry.commandId === commandId);
      this.held = this.held.filter((entry) => entry.commandId !== commandId);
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
