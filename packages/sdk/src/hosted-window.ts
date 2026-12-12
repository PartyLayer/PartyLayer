/**
 * Shared popup handling for reviewed hosted wallets (Vala, Walley, Cauri,
 * Supanova and the OneSwap profile).
 *
 * Three rules hold for every hosted wallet, whatever its vendor SDK reports:
 *
 * - A window the browser refused to open is `POPUP_BLOCKED`. It is never a user
 *   rejection and never a transport failure. Nothing was shown to the user and
 *   nothing was submitted, so the dApp may retry from a new click. Vendors only
 *   accept approval from the window they opened (`MessageEvent.source`), so a
 *   captured URL is deliberately not offered as a link.
 * - A connect window closed before the wallet approved ends the attempt promptly
 *   as a user cancellation. A short grace lets an approval message sent just
 *   before the window closed arrive first.
 * - A transaction whose command may already exist in the wallet never becomes a
 *   rejection: it is `SUBMISSION_OUTCOME_UNKNOWN`, and it is never resubmitted.
 */
import {
  PopupBlockedError,
  SubmissionOutcomeUnknownError,
  UserRejectedError,
  type OfficialProvider,
} from '@partylayer/core';

/** Auth-success message type posted by Splice-style wallet login windows. */
export const AUTH_SUCCESS = 'SPLICE_WALLET_IDP_AUTH_SUCCESS';
/** A window closed for at least this long, without approval, ends the attempt. */
export const CLOSE_GRACE_MS = 400;
const CLOSE_POLL_MS = 100;

export const POPUP_METHODS: ReadonlySet<string> = new Set([
  'connect',
  'signMessage',
  'prepareExecute',
  'prepareExecuteAndWait',
]);
export const TRANSACTION_METHODS: ReadonlySet<string> = new Set(['prepareExecute', 'prepareExecuteAndWait']);

export interface OpenedWindows {
  /** Every window.open result recorded during the synchronous span, in order. */
  windows: (Window | null)[];
  /** True when the browser returned null for at least one open. */
  blocked: boolean;
}

/**
 * Run `start` and record each `window.open` it makes before it returns. Vendor
 * SDKs open their window synchronously inside `request()` (that is what keeps the
 * click's user activation), so this span sees it. A later open is not recorded.
 */
export function captureWindowOpen<T>(start: () => T): { value: T; opened: OpenedWindows } {
  const opened: OpenedWindows = { windows: [], blocked: false };
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    return { value: start(), opened };
  }
  const original = window.open;
  // Replace the own property and restore its exact descriptor afterwards, so
  // an accessor or a test double installed on window.open survives untouched.
  const descriptor = Object.getOwnPropertyDescriptor(window, 'open');
  Object.defineProperty(window, 'open', {
    configurable: true,
    writable: true,
    value: function open(...args: Parameters<typeof window.open>) {
      const result = original.apply(window, args);
      opened.windows.push(result);
      if (!result) opened.blocked = true;
      return result;
    },
  });
  try {
    return { value: start(), opened };
  } finally {
    if (descriptor) Object.defineProperty(window, 'open', descriptor);
    else delete (window as { open?: unknown }).open;
  }
}

export function popupBlocked(walletId: string, operation: string): PopupBlockedError {
  return new PopupBlockedError(operation, { walletId });
}

export function windowClosed(walletId: string, operation = 'connect'): UserRejectedError {
  return new UserRejectedError(operation, { walletId, reason: 'window_closed' });
}

export function commandIdOf(params: unknown): string | undefined {
  const value = (params as { commandId?: unknown } | null | undefined)?.commandId;
  return typeof value === 'string' && value ? value : undefined;
}

export function outcomeUnknown(
  walletId: string,
  commandId: string | undefined,
  cause: unknown,
  extra: Record<string, unknown> = {},
): SubmissionOutcomeUnknownError {
  return new SubmissionOutcomeUnknownError(
    'The wallet may have submitted this transaction. Confirm it on the ledger; do not submit it again.',
    {
      walletId,
      ...(commandId ? { commandId } : {}),
      ...extra,
      ...(cause instanceof Error ? { originalMessage: cause.message } : {}),
    },
    cause,
  );
}

/**
 * Resolve-never promise that rejects once `popup` has been closed for the grace
 * period while `alive()` is false. `stop()` must always be called.
 */
export function rejectWhenClosed(
  popup: Window,
  alive: () => boolean,
  error: () => unknown,
): { promise: Promise<never>; stop(): void } {
  let timer: ReturnType<typeof setInterval> | undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    let closedAt: number | undefined;
    timer = setInterval(() => {
      if (alive()) return;
      let closed: boolean;
      try {
        closed = popup.closed;
      } catch {
        closed = false;
      }
      if (!closed) {
        closedAt = undefined;
        return;
      }
      closedAt ??= Date.now();
      if (Date.now() - closedAt >= CLOSE_GRACE_MS) {
        clearInterval(timer);
        reject(error());
      }
    }, CLOSE_POLL_MS);
  });
  promise.catch(() => {});
  return { promise, stop: () => clearInterval(timer) };
}

/** Messages a specific window posted to this page from the wallet origin. */
export function watchWindowMessages(
  popup: Window,
  origin: string,
  onMessage: (data: unknown) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: MessageEvent) => {
    if (event.source !== popup || event.origin !== origin) return;
    onMessage(event.data);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

export function isAuthSuccess(data: unknown): boolean {
  return !!data && typeof data === 'object' && (data as { type?: unknown }).type === AUTH_SUCCESS;
}

export interface HostedGuardOptions {
  walletId: string;
  /** Exact wallet origin; only its messages count. */
  origin: string;
  /** Connect-window message that proves approval. Once seen, a closing window is expected. */
  approved(data: unknown): boolean;
  /**
   * Whether a failed transaction request may still have created a command. Return
   * false only when the wallet provably never had it or explicitly refused it.
   */
  maySubmit?(error: unknown, messages: readonly unknown[]): boolean;
  /** Extra handling for connect, after the window rules (e.g. a bounded post-approval wait). */
  afterApproval?(response: Promise<unknown>, approval: Promise<void>, popup: Window): Promise<unknown>;
  /** Every window this provider opened, so a teardown can close it. */
  onOpen?(popup: Window): void;
  /**
   * For a vendor that, after the user approves a transaction, waits for a pushed
   * outcome event with no deadline of its own. Once the transaction window posts
   * a message `approved` accepts, the request must settle within `timeoutMs`.
   * Otherwise it ends as SUBMISSION_OUTCOME_UNKNOWN: the approved command may
   * have executed, so it is never reported as failed and never resubmitted.
   */
  transactionApproval?: { approved(data: unknown): boolean; timeoutMs: number };
}

/** A transaction approved in its window whose outcome never arrived. */
export class OutcomeNotReportedError extends Error {
  constructor(timeoutMs: number) {
    super(`The wallet approved the transaction but reported no outcome within ${timeoutMs} ms`);
    this.name = 'OutcomeNotReportedError';
  }
}

/**
 * Apply the blocked-window, closed-window and unknown-outcome rules to a vendor
 * provider. Every vendor call still starts synchronously inside `request()`.
 */
export function guardHostedProvider(official: OfficialProvider, options: HostedGuardOptions): OfficialProvider {
  const request = (args: { method: string; params?: unknown }): Promise<unknown> => {
    if (!args || !POPUP_METHODS.has(args.method)) return official.request(args);
    let started: { value: Promise<unknown>; opened: OpenedWindows };
    try {
      started = captureWindowOpen(() => Promise.resolve(official.request(args)));
    } catch (error) {
      return Promise.reject(error);
    }
    const { value: response, opened } = started;
    if (opened.blocked) {
      response.catch(() => {});
      return Promise.reject(popupBlocked(options.walletId, args.method));
    }
    const popup = opened.windows.find((value): value is Window => !!value);
    if (!popup) return response;
    options.onOpen?.(popup);
    const messages: unknown[] = [];
    let approved = false;
    let markApproved!: () => void;
    const approval = new Promise<void>((resolve) => { markApproved = resolve; });
    const txApproval = TRANSACTION_METHODS.has(args.method) ? options.transactionApproval : undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let expire!: (error: unknown) => void;
    const expired = new Promise<never>((_resolve, reject) => { expire = reject; });
    expired.catch(() => {});
    const unwatch = watchWindowMessages(popup, options.origin, (data) => {
      messages.push(data);
      if (!approved && options.approved(data)) {
        approved = true;
        markApproved();
      }
      if (txApproval && deadline === undefined && txApproval.approved(data)) {
        deadline = setTimeout(() => {
          unwatch();
          try { popup.close(); } catch { /* The window may already be gone. */ }
          const cause = new OutcomeNotReportedError(txApproval.timeoutMs);
          expire(outcomeUnknown(options.walletId, commandIdOf(args.params), cause, { reason: 'outcome_not_reported' }));
        }, txApproval.timeoutMs);
      }
    });

    if (args.method === 'connect') {
      const closed = rejectWhenClosed(popup, () => approved, () => windowClosed(options.walletId));
      response.catch(() => {});
      const settled = options.afterApproval ? options.afterApproval(response, approval, popup) : response;
      return Promise.race([settled, closed.promise]).finally(() => {
        closed.stop();
        unwatch();
      });
    }

    const settled = response.then(
      (result) => {
        unwatch();
        return result;
      },
      (error: unknown) => {
        unwatch();
        if (TRANSACTION_METHODS.has(args.method) && options.maySubmit?.(error, messages)) {
          throw outcomeUnknown(options.walletId, commandIdOf(args.params), error);
        }
        throw error;
      },
    );
    if (!txApproval) return settled;
    return Promise.race([settled, expired]).finally(() => clearTimeout(deadline));
  };
  return {
    request,
    on: (event, listener) => official.on(event, listener),
    emit: (event, ...args) => official.emit(event, ...args),
    removeListener: (event, listener) => official.removeListener(event, listener),
  };
}
