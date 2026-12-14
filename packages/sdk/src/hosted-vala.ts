import { browserSessionStore, normalizeWalletHost, ValaProvider, ValaRpcError, type ValaSession } from '@vala-wallet/dapp-sdk';
import type { OfficialProvider, OfficialProviderAdapter, OfficialAdapterFactory } from '@partylayer/core';
import { SubmissionOutcomeUnknownError } from '@partylayer/core';
import { explicitlyDisconnected, liveConnection } from './connection-result';
import {
  AUTH_SUCCESS,
  captureWindowOpen,
  commandIdOf,
  outcomeUnknown,
  popupBlocked,
  rejectWhenClosed,
  windowClosed,
  markOwnWindowRules,
} from './hosted-window';

const WALLET_ID = 'vala';
/** A freshly issued token can lag behind status briefly; retry before declaring it dead (about 1 s). */
const STATUS_RETRY_DELAYS_MS = [0, 300, 700];
/**
 * After this attempt's own login, Vala's status can lag the new token by more
 * than a second. Keep asking for about 3 s, through errors as well.
 */
const POST_LOGIN_STATUS_DELAYS_MS = [0, 200, 400, 600, 800, 1000];
/**
 * How long `status` may answer live for a login proven by this attempt's own
 * auth-success message and a non-empty primary account, while Vala's status
 * still lags. Ends early once the real status turns live.
 */
const PROVEN_LOGIN_STATUS_GRACE_MS = 10_000;
/** A stored token already probed is not probed again within this window. */
const PROBE_REUSE_MS = 5 * 60_000;
const SESSION_LOSS_CODES = [401, 4100];

type ValaRequest = Parameters<ValaProvider['request']>[0];

type Liveness = 'live' | 'dead' | 'unknown';

interface Login {
  popup?: Window;
  authenticated: boolean;
  blocked: boolean;
}

/** What the wallet's own JSON-RPC answers revealed about one transaction request. */
interface Submission {
  /** The command id the application sent, if any. */
  requested?: string;
  /** Vala answered `prepareExecute` without an error: the command may exist in the wallet. */
  created: boolean;
  /**
   * The wallet's own id for this submission's command. Set only from a
   * `prepareExecute` answer proven to be this request's: the only submission
   * waiting for one, or the only one whose application command id the request
   * carried.
   */
  createdCommandId?: string;
  /** The latest txChanged event that names THIS submission's command. */
  last?: { status?: unknown; commandId?: unknown; payload?: unknown };
}

/** The command a submission is known by: the wallet's id, else the app's. */
function commandOf(submission: Submission): string | undefined {
  return submission.createdCommandId ?? submission.requested;
}

/**
 * Report the application's id with the wallet's own id beside it. Called only
 * with the wallet id proven to be this submission's.
 */
function withWalletId(submission: Submission, walletCommandId: string | undefined): { commandId?: string; walletCommandId?: string } {
  const requested = submission.requested;
  if (!requested || !walletCommandId || walletCommandId === requested) return {};
  return { commandId: requested, walletCommandId };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSessionLoss(error: unknown): boolean {
  return error instanceof ValaRpcError && SESSION_LOSS_CODES.includes(error.code);
}

/** The JSON-RPC method and the application command id a Vala request carried. */
function rpcRequest(body: unknown): { method?: string; commandId?: string } {
  if (typeof body !== 'string') return {};
  try {
    const { method, params } = JSON.parse(body) as { method?: unknown; params?: unknown };
    return { method: typeof method === 'string' ? method : undefined, commandId: commandIdOf(params) };
  } catch {
    return {};
  }
}

function updateIdOf(event: unknown): unknown {
  return (event as { payload?: { updateId?: unknown } } | null | undefined)?.payload?.updateId;
}

function createConnection(host: string) {
  const lifetime = new AbortController();
  const storage = browserSessionStore(host);
  let session: ValaSession | null = storage.load();
  let login: Login | undefined;
  let live = false;
  /** A restored session was handed to the session owner, which treats it as connected. */
  let restored = false;
  /** Set only by a connect proven by its own login and primary account. */
  let grace: { token: string; until: number } | undefined;
  const submissions = new Set<Submission>();
  const listeners = new Map<(event: MessageEvent) => void, (event: MessageEvent) => void>();

  /**
   * Forget this provider's session. A torn-down provider still clears its own
   * token when the wallet itself said it is dead (`evidence`), so a cancelled
   * attempt cannot leave a stale key behind. It never clears a newer session
   * saved by another provider: token and session id must both match.
   */
  function clearSession(evidence = false) {
    if (lifetime.signal.aborted && !evidence) return;
    const stored = storage.load();
    if (session && stored?.token === session.token && stored.sessionId === session.sessionId) {
      storage.clear();
    }
    session = null;
    live = false;
    restored = false;
    grace = undefined;
  }

  /** The proven-login window, if it still applies to the current token. */
  function inGrace(): boolean {
    if (grace && (restored || !session || session.token !== grace.token || Date.now() >= grace.until)) grace = undefined;
    return !!grace;
  }

  /** Observe the wallet's answers without changing them, to learn when a command exists. */
  async function observedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const { method, commandId: sent } = submissions.size ? rpcRequest(init?.body) : {};
    let response: Response;
    try {
      response = await fetch(input, { ...init, signal: lifetime.signal });
    } catch (error) {
      // A request that failed in transit may still have reached Vala, and its
      // answer is lost. Every waiting submission errs toward "created", so the
      // failure is an unknown outcome, never a refusal.
      if (method === 'prepareExecute') for (const submission of submissions) submission.created = true;
      throw error;
    }
    if (method === 'prepareExecute' || method === 'txChanged') {
      try {
        const payload = await response.clone().json() as { result?: unknown; error?: unknown } | null;
        if (payload && typeof payload === 'object' && !payload.error) {
          const result = payload.result as Submission['last'] & { commandId?: unknown } | null;
          const waiting = [...submissions].filter((submission) => !submission.created);
          const named = sent ? waiting.filter((submission) => submission.requested === sent) : [];
          const owner = waiting.length === 1 ? waiting[0] : named.length === 1 ? named[0] : undefined;
          const owned = !!owner && (!sent || !owner.requested || owner.requested === sent);
          for (const submission of submissions) {
            if (method === 'prepareExecute' && !submission.created) {
              // A submission this answer is proven to belong to learns the
              // wallet's command id. When the answer cannot be attributed,
              // every waiting submission errs toward "created", which can only
              // turn a rejection into an unknown outcome.
              if (owned && submission !== owner) continue;
              submission.created = true;
              if (owned && typeof result?.commandId === 'string') submission.createdCommandId = result.commandId;
            } else if (method === 'txChanged' && submission.created && result && typeof result === 'object') {
              // txChanged is session-wide. Only an event naming this
              // submission's command may decide its outcome; an event for
              // another command, or one with no command id, never does.
              const known = commandOf(submission);
              if (known && typeof result.commandId === 'string' && result.commandId === known) submission.last = result;
            }
          }
        }
      } catch {
        /* The vendor reports unparseable answers itself. */
      }
    }
    return response;
  }

  const provider = new ValaProvider({
    host,
    dappOrigin: window.location.origin,
    sessionStore: {
      load: () => (session = storage.load()),
      save: (value) => {
        if (lifetime.signal.aborted) return;
        session = value;
        storage.save(value);
      },
      clear: () => clearSession(true),
    },
    messages: {
      addEventListener: (type, handler) => {
        const listener = (event: MessageEvent) => {
          const message = event.data;
          if (login?.popup && event.source === login.popup && event.origin === host &&
              message?.type === AUTH_SUCCESS && typeof message.token === 'string' && message.token &&
              typeof message.sessionId === 'string' && message.sessionId) {
            login.authenticated = true;
          }
          handler(event);
        };
        listeners.set(handler, listener);
        window.addEventListener(type, listener);
      },
      removeEventListener: (type, handler) => {
        const listener = listeners.get(handler);
        if (listener) window.removeEventListener(type, listener);
        listeners.delete(handler);
      },
    },
    openPopup: (url) => {
      const popup = window.open(url, 'vala-wallet', 'popup,width=480,height=720');
      if (login) {
        if (popup) login.popup = popup;
        else login.blocked = true;
      }
      // Vala checks MessageEvent.source against this exact browsing context.
      return popup;
    },
    fetch: observedFetch,
  });

  /** Silent status, retried briefly. Never opens a window. */
  async function probe(afterLogin = false): Promise<{ state: Liveness; connection?: ReturnType<typeof liveConnection> }> {
    let state: Liveness = 'unknown';
    for (const delay of afterLogin ? POST_LOGIN_STATUS_DELAYS_MS : STATUS_RETRY_DELAYS_MS) {
      if (delay) await sleep(delay);
      if (lifetime.signal.aborted) return { state: 'unknown' };
      try {
        const status = await provider.request({ method: 'status' });
        const connection = liveConnection(status);
        if (connection) return { state: 'live', connection };
        state = explicitlyDisconnected(status) ? 'dead' : 'unknown';
      } catch (error) {
        state = isSessionLoss(error) ? 'dead' : 'unknown';
      }
      // Outside a fresh login, only a refusal is worth asking again about.
      if (!afterLogin && state === 'unknown') return { state };
    }
    return { state };
  }

  /** After this attempt's login only: a non-empty primary account proves the new session. */
  async function primaryAccount(): Promise<{ partyId: string } | undefined> {
    if (lifetime.signal.aborted) return undefined;
    try {
      const account = await provider.request({ method: 'getPrimaryAccount' }) as { partyId?: unknown } | null;
      return typeof account?.partyId === 'string' && account.partyId.trim() ? { partyId: account.partyId } : undefined;
    } catch {
      return undefined;
    }
  }

  /** The wallet no longer accepts this session: forget it and tell the session owner. */
  function sessionEnded(reason: string) {
    const wasLive = live || restored;
    clearSession(true);
    if (wasLive) provider.emit('statusChanged', { connection: { isConnected: false, isNetworkConnected: false, reason } });
  }

  /** One connect round. The vendor call starts synchronously, so its window keeps the click. */
  function round(attempt: Login): Promise<unknown> {
    const response = provider.request({ method: 'connect' });
    // Even if this attempt is cancelled first, the wallet's "Login required"
    // for a stored token is evidence the token is dead: never keep it.
    response.then((result) => {
      if (!attempt.popup && !attempt.authenticated && explicitlyDisconnected(result)) clearSession(true);
    }, () => {});
    let cancel: (() => void) | undefined;
    const abandoned = new Promise<never>((_, reject) => {
      cancel = () => reject(new ValaRpcError(4001, 'Vala connection was cancelled'));
      lifetime.signal.addEventListener('abort', cancel, { once: true });
    });
    abandoned.catch(() => {});
    const closed = attempt.popup
      ? rejectWhenClosed(attempt.popup, () => attempt.authenticated, () => windowClosed(WALLET_ID))
      : undefined;
    return Promise.race([response, abandoned, ...(closed ? [closed.promise] : [])]).finally(() => {
      closed?.stop();
      if (cancel) lifetime.signal.removeEventListener('abort', cancel);
    });
  }

  /**
   * The accepted connect result (`value`), or what is known about the token
   * when the wallet did not connect. Only `dead` is evidence to forget it: a
   * transient status failure after a fresh login must not wipe the new token.
   */
  async function settle(attempt: Login, result: unknown): Promise<{ value?: unknown; state: Liveness }> {
    if (!explicitlyDisconnected(result)) {
      live = true;
      return { value: result, state: 'live' };
    }
    // Some Vala deployments answer with a stale connect acknowledgement after
    // login. Recover only for this attempt's authenticated popup and require
    // a positive live status. Discovery still validates the primary party.
    if (attempt.authenticated) {
      const { state, connection } = await probe(true);
      if (connection) {
        live = true;
        return { value: connection, state };
      }
      // Status still lags this attempt's login. The wallet answering with the
      // account for the new token is proof enough; discovery re-reads it.
      if (await primaryAccount()) {
        live = true;
        // The session owner reads status right after connect; let it see the
        // proven login for a bounded window instead of the lagging answer.
        if (session) grace = { token: session.token, until: Date.now() + PROVEN_LOGIN_STATUS_GRACE_MS };
        return { value: { isConnected: true, isNetworkConnected: true }, state: 'live' };
      }
      return { state };
    }
    // "Login required" without a login of this attempt: the token is refused.
    return { state: 'dead' };
  }

  async function connect(): Promise<unknown> {
    if (lifetime.signal.aborted) throw new ValaRpcError(4001, 'Vala connection was cancelled');
    if (login) throw new ValaRpcError(-32002, 'Vala connection is already in progress');
    const attempt: Login = { authenticated: false, blocked: false };
    login = attempt;
    try {
      let result = await round(attempt);
      let settled = await settle(attempt, result);
      if (settled.value !== undefined) return settled.value;
      if (!attempt.popup && !attempt.authenticated) {
        // A stored token the wallet no longer accepts ("Login required"). The
        // vendor keeps it in memory and skips login while it has one. Forget it
        // (revoking best effort) and open the login window now. A browser that
        // no longer honours the click reports POPUP_BLOCKED, and the next click
        // opens login synchronously because no token remains.
        void provider.request({ method: 'disconnect' }).catch(() => {});
        clearSession(true);
        if (lifetime.signal.aborted) throw new ValaRpcError(4001, 'Vala connection was cancelled');
        result = await round(attempt);
        settled = await settle(attempt, result);
        if (settled.value !== undefined) return settled.value;
      }
      if (settled.state === 'dead') clearSession(true);
      return result;
    } catch (error) {
      if (attempt.blocked) throw popupBlocked(WALLET_ID, 'connect');
      if (isSessionLoss(error)) clearSession(true);
      throw error;
    } finally {
      login = undefined;
    }
  }

  /**
   * Vala creates the command with `prepareExecute`, then long-polls `txChanged`
   * until the window closes or five minutes pass, and reports both as 4001. Only
   * an error before the wallet accepted the command is a refusal.
   */
  async function submit(args: { method: string; params?: unknown }): Promise<unknown> {
    const submission: Submission = { created: false, requested: commandIdOf(args.params) };
    submissions.add(submission);
    let blocked = false;
    let windows: readonly (Window | null)[] = [];
    try {
      const { value, opened } = captureWindowOpen(() => provider.request(args as ValaRequest));
      blocked = opened.blocked;
      windows = opened.windows;
      const result = await value;
      // The vendor latches onto the first command id its session-wide poll
      // sees, so with two submissions in flight it can return the other
      // command's success. A result for a different command proves nothing
      // about this one.
      const known = commandOf(submission);
      const tx = (result as { tx?: { commandId?: unknown; payload?: unknown } } | null)?.tx;
      const answered = tx?.commandId;
      if (known && typeof answered === 'string' && answered !== known) {
        throw outcomeUnknown(WALLET_ID, submission.requested ?? known,
          new ValaRpcError(-32603, 'Vala reported a different command'), { reportedCommandId: answered });
      }
      if (args.method === 'prepareExecuteAndWait' && typeof answered !== 'string') {
        // The vendor's poll ends on the first executed event that names no
        // command (provider.js prepareAndWait). txChanged is session-wide, so
        // such an event may be another command's. Accept it only when this
        // submission's own last event was the same execution.
        const last = submission.last;
        const updateId = updateIdOf(tx);
        if (!known || last?.commandId !== known || last.status !== 'executed' || updateIdOf(last) !== updateId) {
          throw outcomeUnknown(WALLET_ID, submission.requested ?? known,
            new ValaRpcError(-32603, 'Vala reported an execution that names no command'),
            typeof updateId === 'string' ? { reportedUpdateId: updateId } : {});
        }
        return { ...(result as object), tx: { ...tx, commandId: known, ...withWalletId(submission, known) } };
      }
      // A wallet-assigned id proven to be this request's is reported under the
      // application's id, so the receipt correlates; the wallet's id is kept.
      if (typeof answered === 'string' && submission.requested && answered !== submission.requested &&
          answered === submission.createdCommandId) {
        return { ...(result as object), tx: { ...tx, commandId: submission.requested, walletCommandId: answered } };
      }
      return result;
    } catch (error) {
      // The app is done with this request (the vendor's five-minute poll ended,
      // or it failed). An approval window left open could still execute the
      // command after the app reported the outcome.
      for (const popup of windows) {
        try { if (popup && !popup.closed) popup.close(); } catch { /* The window may already be gone. */ }
      }
      if (error instanceof SubmissionOutcomeUnknownError) throw error;
      if (blocked) throw popupBlocked(WALLET_ID, args.method);
      if (!submission.created) throw error;
      const status = submission.last?.status;
      if (status === 'failed') throw error;
      const reported = typeof submission.last?.commandId === 'string' ? submission.last.commandId : submission.createdCommandId;
      if (status === 'executed') {
        // Committed, but the wallet sent no update id. Report what is known;
        // `last` names this submission's own (proven) command.
        const commandId = submission.requested ?? reported;
        return args.method === 'prepareExecute'
          ? null
          : { tx: { status: 'executed', commandId, ...(commandId ? withWalletId(submission, reported) : {}) } };
      }
      const requested = commandIdOf(args.params);
      throw outcomeUnknown(WALLET_ID, requested ?? reported, error,
        reported && requested && reported !== requested ? { reportedCommandId: reported } : {});
    } finally {
      submissions.delete(submission);
    }
  }

  async function forward(args: { method: string; params?: unknown }): Promise<unknown> {
    const { value, opened } = captureWindowOpen(() => provider.request(args as ValaRequest));
    try {
      return await value;
    } catch (error) {
      if (opened.blocked) throw popupBlocked(WALLET_ID, args.method);
      throw error;
    }
  }

  const guarded: OfficialProvider = {
    request: async (args) => {
      if (args.method === 'connect') return connect();
      try {
        const result = args.method === 'prepareExecute' || args.method === 'prepareExecuteAndWait'
          ? await submit(args) : await forward(args);
        if (args.method === 'status') {
          if (liveConnection(result)) {
            live = true;
            grace = undefined;
          } else if (explicitlyDisconnected(result) && inGrace()) {
            // A login proven moments ago by this attempt: the wallet's status
            // lags it. Keep the token and answer the live connection.
            const network = (result as { network?: unknown } | null)?.network;
            return { connection: { isConnected: true, isNetworkConnected: true }, ...(network ? { network } : {}) };
          } else if (explicitlyDisconnected(result)) {
            clearSession();
          }
        }
        return result;
      } catch (error) {
        // A refusal ends the proven-login window; nothing is synthesized after it.
        if (isSessionLoss(error) || (error instanceof ValaRpcError && error.code === 4900)) grace = undefined;
        if (error instanceof ValaRpcError && error.code === 4900) {
          clearSession();
        } else if (isSessionLoss(error)) {
          if (args.method === 'status' || args.method === 'getPrimaryAccount') {
            // The session owner retires the session for identity refusals itself.
            clearSession();
          } else if (session) {
            // A ledger, signing or submit call was refused. Authorization can be
            // narrower than the connection, so let status decide.
            const { state } = await probe();
            if (state === 'dead') sessionEnded('Vala session ended');
          }
        }
        throw error;
      }
    },
    on: (event, listener) => provider.on(event, listener),
    emit: (event, ...args) => provider.emit(event, ...args),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  };

  return {
    provider: guarded,
    restore: async () => {
      if (!(await provider.restore())) return null;
      // The owner now treats this session as connected, so a dead token found
      // later must be announced, not dropped silently.
      restored = true;
      grace = undefined;
      return guarded;
    },
    token: () => session?.token,
    /** Busy, or inside a proven login's status window: picker probes must not judge the token now. */
    inFlight: () => !!login || submissions.size > 0 || inGrace(),
    isLive: () => live || restored,
    probe,
    sessionEnded,
    /** Clear this session's stored token and revoke it best effort. */
    release() {
      if (!session) return;
      void provider.request({ method: 'disconnect' }).catch(() => {});
      clearSession(true);
    },
    teardown() {
      lifetime.abort();
      for (const listener of listeners.values()) window.removeEventListener('message', listener);
      listeners.clear();
      provider.teardown();
    },
  };
}

type Connection = ReturnType<typeof createConnection>;

export interface ValaHostedAdapter extends OfficialProviderAdapter {
  /** Picker preparation (never the click path): drop a stored token Vala no longer accepts. */
  prepareSession(): Promise<void>;
  /** Wallet switch: clear and revoke the Vala session so its token cannot go stale in storage. */
  release(): void;
}

function createValaHostedAdapter(host: string): ValaHostedAdapter {
  const origin = normalizeWalletHost(host);
  let active: Connection | undefined;
  let probing: Promise<void> | undefined;
  let probed: { token: string; at: number } | undefined;
  const acquire = () => (active ??= createConnection(origin));
  const drop = (connection: Connection) => {
    connection.teardown();
    if (active === connection) active = undefined;
  };
  return {
    providerId: 'vala',
    name: 'Vala',
    type: 'remote',
    detect: async () => true,
    provider: () => acquire().provider,
    restore: () => acquire().restore(),
    prepareSession() {
      if (probing) return probing;
      const stored = browserSessionStore(origin).load();
      if (!stored || (probed?.token === stored.token && Date.now() - probed.at < PROBE_REUSE_MS)) return Promise.resolve();
      const connection = acquire();
      if (connection.inFlight() || connection.token() !== stored.token) return Promise.resolve();
      probing = (async () => {
        const { state } = await connection.probe();
        if (state === 'unknown') return;
        probed = { token: stored.token, at: Date.now() };
        if (state !== 'dead' || active !== connection || connection.inFlight() || connection.token() !== stored.token) return;
        const wasLive = connection.isLive();
        connection.sessionEnded('Vala session ended');
        // A live session is retired by its owner, which tears this provider
        // down. Otherwise rebuild now: the vendor keeps the dead token in memory.
        if (!wasLive) drop(connection);
      })().catch(() => {}).finally(() => {
        probing = undefined;
      });
      return probing;
    },
    release() {
      const connection = active;
      if (!connection) return;
      connection.release();
      drop(connection);
    },
    teardown: () => {
      if (active) drop(active);
    },
  };
}

export const valaHostedAdapterFactory: OfficialAdapterFactory = markOwnWindowRules({
  providerId: 'vala',
  name: 'Vala',
  create: createValaHostedAdapter,
});
