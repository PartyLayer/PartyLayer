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
  type OfficialProviderAdapter,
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
   * Whether a connect window closed before approval ends the attempt. Default
   * true. Turn it off for a wallet that approves outside its window (over its
   * own socket, for example) and posts no window messages: closing its window
   * is not a refusal. Blocked-window detection stays on either way.
   */
  closedWindow?: boolean;
  /**
   * For a vendor that, after the user approves a transaction, waits for a pushed
   * outcome event with no deadline of its own. Once the transaction window posts
   * a message `approved` accepts, the request must settle within `timeoutMs`.
   * Otherwise it ends as SUBMISSION_OUTCOME_UNKNOWN: the approved command may
   * have executed, so it is never reported as failed and never resubmitted.
   */
  transactionApproval?: { approved(data: unknown): boolean; timeoutMs: number };
  /**
   * For a vendor whose transaction window posts no approval message and that
   * waits for a pushed outcome with no deadline of its own: once the
   * transaction window is closed, the request must settle within this many
   * ms. Otherwise it ends as SUBMISSION_OUTCOME_UNKNOWN (the user may have
   * approved before closing), never as a failure, and is never resubmitted.
   */
  outcomeAfterCloseMs?: number;
}

/** A transaction approved in its window whose outcome never arrived. */
export class OutcomeNotReportedError extends Error {
  constructor(timeoutMs: number) {
    super(`The wallet approved the transaction but reported no outcome within ${timeoutMs} ms`);
    this.name = 'OutcomeNotReportedError';
  }
}

function closeQuietly(popup: Window): void {
  try { if (!popup.closed) popup.close(); } catch { /* The window may already be gone. */ }
}

/** Definite answers a transaction window can send for its own request. */
const WINDOW_VERDICT_CODES = new Set([4001, -32003]);

/**
 * The definite JSON-RPC error the transaction window itself posted, if its
 * last error message carries one: the user's refusal (4001) or a ledger
 * rejection (-32003). Any other code, or none, proves nothing.
 */
function windowVerdict(messages: readonly unknown[]): Error | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const data = messages[i] as { jsonrpc?: unknown; error?: { code?: unknown; message?: unknown } } | null;
    if (!data || typeof data !== 'object' || data.jsonrpc !== '2.0' || !data.error || typeof data.error !== 'object') continue;
    const code = data.error.code;
    if (typeof code !== 'number' || !WINDOW_VERDICT_CODES.has(code)) return undefined;
    const message = typeof data.error.message === 'string' && data.error.message
      ? data.error.message : code === 4001 ? 'User rejected the request' : 'Transaction rejected';
    return Object.assign(new Error(message), { code });
  }
  return undefined;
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
    /** The window posted its transaction-approval message: the user approved. */
    let txApproved = false;
    let expire!: (error: unknown) => void;
    const expired = new Promise<never>((_resolve, reject) => { expire = reject; });
    expired.catch(() => {});
    const unwatch = watchWindowMessages(popup, options.origin, (data) => {
      messages.push(data);
      if (!approved && options.approved(data)) {
        approved = true;
        markApproved();
      }
      if (txApproval && !txApproved && txApproval.approved(data)) txApproved = true;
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
      response.catch(() => {});
      const settled = options.afterApproval ? options.afterApproval(response, approval, popup) : response;
      if (options.closedWindow === false) return settled.finally(unwatch);
      const closed = rejectWhenClosed(popup, () => approved, () => windowClosed(options.walletId));
      return Promise.race([settled, closed.promise]).finally(() => {
        closed.stop();
        unwatch();
      });
    }

    // A closed transaction window starts the outcome deadline.
    let closedWatch: ReturnType<typeof setInterval> | undefined;
    const afterClose = TRANSACTION_METHODS.has(args.method) ? options.outcomeAfterCloseMs : undefined;
    if (afterClose !== undefined) {
      let closedAt: number | undefined;
      closedWatch = setInterval(() => {
        let closed = false;
        try { closed = popup.closed; } catch { /* Treat an unreadable window as open. */ }
        if (!closed) return;
        closedAt ??= Date.now();
        if (Date.now() - closedAt < afterClose) return;
        clearInterval(closedWatch);
        const cause = new OutcomeNotReportedError(afterClose);
        expire(outcomeUnknown(options.walletId, commandIdOf(args.params), cause, { reason: 'outcome_not_reported' }));
      }, CLOSE_POLL_MS);
    }
    const settled = response.then(
      (result) => {
        unwatch();
        return result;
      },
      (error: unknown) => {
        unwatch();
        if (!TRANSACTION_METHODS.has(args.method)) throw error;
        // The app is done with this request. A window left open could still be
        // approved after the app reported the outcome.
        closeQuietly(popup);
        // The window's own JSON-RPC answer is the wallet's verdict, which a
        // vendor may replace with a generic error (-32603): a refusal (4001)
        // or a ledger rejection (-32003) the window itself sent stays definite.
        const answered = windowVerdict(messages);
        // After the window approved the transaction, a refusal (the window's
        // own 4001, or the vendor's) proves nothing about the ledger: signed,
        // then refused, is unknown. Only a -32003 stays definite.
        const refusal = (answered ?? error) as { code?: unknown } | null;
        if (txApproved && refusal?.code === 4001) {
          throw outcomeUnknown(options.walletId, commandIdOf(args.params), answered ?? error, { reason: 'window_approved' });
        }
        if (answered) throw answered;
        if (options.maySubmit?.(error, messages)) {
          throw outcomeUnknown(options.walletId, commandIdOf(args.params), error);
        }
        throw error;
      },
    );
    if (!txApproval && afterClose === undefined) return settled;
    return Promise.race([settled, expired]).finally(() => {
      clearTimeout(deadline);
      clearInterval(closedWatch);
    });
  };
  return {
    request,
    on: (event, listener) => official.on(event, listener),
    emit: (event, ...args) => official.emit(event, ...args),
    removeListener: (event, listener) => official.removeListener(event, listener),
  };
}

/**
 * Marks a hosted-wallet factory that applies its own window rules, so the
 * generic discovery bridge does not guard its provider a second time. A
 * registered symbol: it survives object spread and separate bundle chunks.
 */
export const OWN_WINDOW_RULES: unique symbol = Symbol.for('partylayer.hostedWindowRules') as never;

/** Mark `factory` as applying its own window rules (see {@link OWN_WINDOW_RULES}). */
export function markOwnWindowRules<T extends object>(factory: T): T {
  Object.defineProperty(factory, OWN_WINDOW_RULES, { value: true, enumerable: true });
  return factory;
}

export function hasOwnWindowRules(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { [OWN_WINDOW_RULES]?: unknown })[OWN_WINDOW_RULES] === true;
}

/** How the generic bridge applies the window rules to a wallet with no profile. */
export interface GenericWindowRules {
  /** See {@link HostedGuardOptions.closedWindow}. Default true. */
  closedWindow?: boolean;
}

/** Per-wallet settings for the generic window rules; a registered symbol, like the mark above. */
const GENERIC_WINDOW_RULES: unique symbol = Symbol.for('partylayer.genericWindowRules') as never;

/**
 * Configure the window rules PartyLayer applies to an app-supplied discovery
 * factory (an official `@canton-network` `ProviderAdapter` factory passed in
 * `config.adapters`) that has no hosted profile of its own.
 *
 * By default a connect window that the user closes before the wallet's own
 * registry origin reports approval ends the connect as USER_REJECTED. Pass
 * `{ closedWindow: false }` for a wallet that approves outside its window (over
 * its own socket, or from another origin) and may close the window itself after
 * approval. Blocked-window detection (POPUP_BLOCKED) stays on either way, and a
 * transaction window closed after it opened stays SUBMISSION_OUTCOME_UNKNOWN.
 *
 * Call it before the factory is handed to `createPartyLayer`. Built-in wallets
 * apply their own rules and ignore this setting.
 *
 * @example
 * ```ts
 * import { createPartyLayer, configureWindowRules } from '@partylayer/sdk';
 *
 * const client = createPartyLayer({
 *   network: 'devnet',
 *   app: { name: 'My dApp' },
 *   adapters: [configureWindowRules(factory, { closedWindow: false })],
 * });
 * ```
 *
 * @param factory The discovery factory. It is marked in place and returned.
 * @param rules The rules to apply; omitted fields keep their defaults.
 */
export function configureWindowRules<T extends object>(factory: T, rules: GenericWindowRules): T {
  Object.defineProperty(factory, GENERIC_WINDOW_RULES, { value: { ...rules }, enumerable: true });
  return factory;
}

export function windowRulesOf(value: unknown): GenericWindowRules {
  const rules = value && typeof value === 'object'
    ? (value as { [GENERIC_WINDOW_RULES]?: GenericWindowRules })[GENERIC_WINDOW_RULES]
    : undefined;
  return rules && typeof rules === 'object' ? rules : {};
}

/** A wallet error that says its window was closed. */
function reportsClosedWindow(error: unknown): boolean {
  const e = error as { data?: { windowClosed?: unknown }; details?: { reason?: unknown }; reason?: unknown; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  if (e.data?.windowClosed === true) return true;
  const reason = e.details?.reason ?? e.reason;
  if (reason === 'window_closed' || reason === 'popup_closed') return true;
  return typeof e.message === 'string' && /\b(window|popup)\b[^.]{0,40}\bclosed\b|\bclosed\b[^.]{0,40}\b(window|popup)\b/i.test(e.message);
}

/** A JSON-RPC answer carrying a result: how a wallet window commonly reports approval. */
function jsonRpcResult(data: unknown): boolean {
  return !!data && typeof data === 'object' && (data as { jsonrpc?: unknown }).jsonrpc === '2.0' && 'result' in data;
}

/**
 * Apply the blocked-window and closed-window rules to a popup or remote wallet
 * reached through the generic discovery bridge with no hosted profile. Only
 * windows the vendor opens synchronously inside a request are watched, and only
 * messages from `origin` (the wallet's registry host) can mark an approval.
 * Every other member of the official adapter is the vendor's own.
 */
export function withWindowRules(
  official: OfficialProviderAdapter,
  options: { walletId: string; origin: string; closedWindow?: boolean },
): OfficialProviderAdapter {
  const guarded = new WeakMap<object, OfficialProvider>();
  const guard = (provider: OfficialProvider | null | undefined) => {
    if (!provider || typeof provider !== 'object') return provider;
    let wrapped = guarded.get(provider);
    if (!wrapped) {
      wrapped = guardHostedProvider(provider, {
        walletId: options.walletId,
        origin: options.origin,
        approved: (data) => isAuthSuccess(data) || jsonRpcResult(data),
        closedWindow: options.closedWindow,
        // A transaction window closed after it opened never makes a definite
        // failure: the wallet may already hold the command.
        maySubmit: (error) => reportsClosedWindow(error),
      });
      guarded.set(provider, wrapped);
    }
    return wrapped;
  };
  return new Proxy(official, {
    get(target, key) {
      if (key === 'provider') return () => guard(target.provider());
      if (key === 'restore' && typeof target.restore === 'function') {
        return async () => guard(await target.restore!());
      }
      const value = Reflect.get(target, key, target) as unknown;
      // Vendor methods may use private fields: always call them on the vendor object.
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
