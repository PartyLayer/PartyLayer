/**
 * The call's own answer wins over a pushed failure for a command it is still
 * submitting.
 *
 * A CIP-0103 wallet may push `txChanged` `failed` or `rejected` for a command
 * and then answer the submit call itself: the user's refusal (4001), a
 * definite -32003, or an unknown outcome. Forwarded at once, the pushed status
 * becomes the command's only terminal `tx:status`, and the call's own, more
 * precise answer is dropped as a duplicate (a refusal is then reported as a
 * ledger failure).
 *
 * So the generic bridges hold a pushed `failed` / `rejected` for a command
 * they are submitting until the call settles:
 *
 * - the call has a verdict of its own (a receipt with a Canton update id, a
 *   wallet failure or refusal, or a definite coded answer): the held status is
 *   dropped and the call reports the command;
 * - the call ends without a verdict (an acknowledgement without an update id,
 *   or an outcome that stays unknown): the held status is delivered, exactly
 *   as it would have been without holding it, but only when the command id
 *   was never dispatched from this page before. A failure pushed for a reused
 *   command id may belong to the earlier attempt, so it is dropped and the
 *   call's own result stands.
 *
 * Statuses for other commands, and `pending` / `submitted` / `committed`, are
 * never held. Nothing here submits or retries.
 */
import { isCantonUpdateId, jsonRpcError } from '@partylayer/core';

/** Codes after which the call reports nothing about the ledger. */
const NO_VERDICT_CODES = new Set(['SUBMISSION_OUTCOME_UNKNOWN', 'TIMEOUT', 'TRANSPORT_ERROR', 'INTERNAL_ERROR']);

/** The command id a `submitTransaction` call carries (`signedTx.commandId`, or a direct payload's). */
export function submittedCommandId(params: unknown): string | undefined {
  const outer = params && typeof params === 'object' && !Array.isArray(params) ? params as Record<string, unknown> : undefined;
  const payload = outer && Object.prototype.hasOwnProperty.call(outer, 'signedTx') ? outer.signedTx : outer;
  const value = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as { commandId?: unknown }).commandId : undefined;
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Whether a failed call answered for its command itself. An unknown outcome,
 * a timeout, a transport or internal failure, or an uncoded error does not.
 * A wallet failure or refusal, an error that proves nothing was submitted,
 * and any other coded wallet answer does: the bridges have already turned an
 * ambiguous answer after dispatch into SUBMISSION_OUTCOME_UNKNOWN.
 */
export function errorIsVerdict(err: unknown): boolean {
  const e = err as { code?: unknown; details?: { transactionStatus?: unknown; submitted?: unknown } } | null;
  const code = e?.code !== undefined ? e.code : jsonRpcError(err)?.code;
  if (code === 'SUBMISSION_OUTCOME_UNKNOWN') return false;
  const status = e?.details?.transactionStatus;
  if (status === 'failed' || status === 'rejected' || e?.details?.submitted === false) return true;
  if (typeof code === 'number') return true;
  return typeof code === 'string' && !NO_VERDICT_CODES.has(code);
}

/** Whether a call's result names a real Canton update id (a committed verdict). */
export function resultIsVerdict(result: unknown): boolean {
  const updateId = result && typeof result === 'object' ? (result as { updateId?: unknown }).updateId : undefined;
  return isCantonUpdateId(updateId);
}

interface Held {
  commandId: string;
  deliver: () => void;
  /** The command id was dispatched from this page before this status arrived. */
  reused: boolean;
}

/** At most this many command ids are remembered per bridge. */
const MAX_HISTORY = 256;

/**
 * @internal The page's record of dispatched command ids, bound by the client
 * to each bridge it installs: true when `commandId` was dispatched from this
 * page before the call now running for it.
 */
export const commandHistoryBindings = new WeakMap<object, (commandId: string) => boolean>();

/** One bridge's calls in flight, and the pushed terminal statuses held for them. */
export class InflightCommands {
  /** Command ids being submitted, with the number of calls for each. */
  private readonly submits = new Map<string, number>();
  /** Calls whose command id is not known until they answer (typed transfers). */
  private anonymous = 0;
  private held: Held[] = [];
  /** Command ids this bridge has already run, for use without a client binding. */
  private readonly history = new Set<string>();

  /** @param owner The bridge; the client binds its page record to it. */
  constructor(private readonly owner: object) {}

  /** Whether a pushed status for `commandId` is held while a call runs. */
  holds(commandId: unknown, status: unknown): commandId is string {
    if (status !== 'failed' && status !== 'rejected') return false;
    if (typeof commandId !== 'string' || !commandId) return false;
    return this.anonymous > 0 || this.submits.has(commandId);
  }

  /** Keep a pushed terminal status until the call it may belong to answers. */
  hold(commandId: string, deliver: () => void): void {
    const reused = this.history.has(commandId) || commandHistoryBindings.get(this.owner)?.(commandId) === true;
    this.held.push({ commandId, deliver, reused });
  }

  private remember(commandId: string | undefined): void {
    if (!commandId) return;
    this.history.delete(commandId);
    this.history.add(commandId);
    if (this.history.size > MAX_HISTORY) this.history.delete(this.history.values().next().value as string);
  }

  /**
   * Run one call. With a command id, only that command's pushed failures are
   * held; without one (the id is known only from the answer), every pushed
   * failure is held until it answers.
   */
  async run<T>(commandId: string | undefined, call: () => Promise<T>, idOf?: (result: T) => string | undefined): Promise<T> {
    this.begin(commandId);
    let result: T;
    try {
      result = await call();
    } catch (err) {
      const own = commandId ?? text((err as { details?: { commandId?: unknown } } | null)?.details?.commandId);
      this.end(commandId, own, errorIsVerdict(err));
      this.remember(own);
      throw err;
    }
    const own = commandId ?? idOf?.(result);
    this.end(commandId, own, resultIsVerdict(result));
    this.remember(own);
    return result;
  }

  private begin(commandId: string | undefined): void {
    if (commandId === undefined) this.anonymous += 1;
    else this.submits.set(commandId, (this.submits.get(commandId) ?? 0) + 1);
  }

  /**
   * @param key The command id the call was started with (undefined: anonymous).
   * @param own The command id the call answered for, when known.
   * @param verdict Whether the call's answer is its own verdict.
   */
  private end(key: string | undefined, own: string | undefined, verdict: boolean): void {
    if (key === undefined) this.anonymous -= 1;
    else {
      const count = (this.submits.get(key) ?? 1) - 1;
      if (count > 0) this.submits.set(key, count);
      else this.submits.delete(key);
    }
    const settled: Held[] = [];
    this.held = this.held.filter((entry) => {
      // A submit settles only its own command's held statuses; an anonymous
      // call settles every status held while it ran.
      if (key !== undefined && entry.commandId !== key) return true;
      const submitting = this.submits.has(entry.commandId);
      // A command still being submitted is answered by its own call.
      if (key === undefined && submitting) return true;
      // The call's verdict answers for its command. An anonymous call that
      // answered without naming its command may own any of them.
      if (verdict && (own === undefined || entry.commandId === own)) return false;
      if (this.anonymous > 0 || submitting) return true;
      // A failure for a reused command id may be the earlier attempt's.
      if (!entry.reused) settled.push(entry);
      return false;
    });
    for (const entry of settled) entry.deliver();
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}
