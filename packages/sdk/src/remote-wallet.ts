/**
 * Remote CIP-0103 wallets reached by URL: a Splice Wallet Gateway, or any wallet
 * service that speaks the remote dApp API (JSON-RPC over HTTP, events over SSE)
 * and shows its login and approval pages in a window.
 *
 * `createRemoteWalletAdapter` turns such a URL into an adapter an application
 * passes in `additionalAdapters`, so it needs no second discovery client next to
 * PartyLayer. It is built on the generic discovery bridge and the shared hosted
 * window rules, and it does not use the vendor's remote adapter, which:
 *
 * - opens the login window only after an awaited RPC, so strict browsers block it;
 * - waits up to five minutes for a `statusChanged` event and never notices a
 *   closed or blocked window;
 * - ignores a session token returned in the `connect` result;
 * - keeps its session in page-global storage that every other client also uses.
 *
 * Here the window is opened synchronously inside the click and navigated once the
 * wallet names its login page. A closed window ends the attempt after a short
 * grace, a blocked one is `POPUP_BLOCKED`, the session token is read from either
 * the `connect` result or the login window's auth message, and every wait is
 * bounded. The session is stored under a key scoped to this adapter's id and URL;
 * the page-global `splice_discovery_client_session` key is never read or cleared.
 */
import {
  PartyLayerError,
  TimeoutError,
  TransportError,
  UserRejectedError,
  WalletNotFoundError,
  WalletRefusedError,
  detectNetworkMismatch,
  toWalletId,
  type AdapterConnectResult,
  type AdapterContext,
  type NetworkId,
  type OfficialProvider,
  type OfficialProviderAdapter,
  type PersistedSession,
  type Session,
} from '@partylayer/core';
import { GenericDiscoveryAdapter } from './discovery-adapter';
import { nativeAdapterCopies } from './native-owner-bindings';
import { explicitlyDisconnected, liveConnection } from './connection-result';
import {
  AUTH_SUCCESS,
  commandIdOf,
  outcomeUnknown,
  popupBlocked,
  rejectWhenClosed,
  watchWindowMessages,
  windowClosed,
} from './hosted-window';

/** Configuration for {@link createRemoteWalletAdapter}. */
export interface RemoteWalletAdapterOptions {
  /**
   * PartyLayer wallet id for this wallet, e.g. `'my-gateway'`. It also scopes the
   * stored session. Reusing a registry wallet's id replaces that wallet.
   */
  id: string;
  /** Display name shown in the wallet picker. */
  name: string;
  /**
   * The wallet's remote dApp API endpoint, e.g.
   * `https://wallet.example.com/api/v0/dapp`. Must be `https:`; `http:` is
   * accepted only for `localhost`, `127.0.0.1` and `[::1]` during development.
   */
  url: string;
  /** Icon URL or data URI for the wallet picker. */
  icon?: string;
  /**
   * Networks this URL serves: `'devnet'`, `'testnet'`, `'mainnet'`, `'local'`,
   * or a CAIP-2 id such as `'canton:devnet'` (Canton aliases are equivalent).
   * Connecting or restoring on any other network is refused before a window
   * opens. Omit to accept the client's configured network.
   */
  networks?: readonly string[];
}

const RPC_TIMEOUT_MS = 30_000;
/** Status probe interval while the login window is open and a token is already known. */
const LOGIN_POLL_MS = 1_000;
/** Status probe interval after the wallet approved the login. */
const CONFIRM_POLL_MS = 500;
/** How long the wallet may take to report a live session after approving the login. */
const CONFIRM_WAIT_MS = 15_000;
/** Upper bound for a login or a transaction approval. */
const APPROVAL_TIMEOUT_MS = 300_000;
/** After a transaction window closes, how long the outcome event may still take to arrive. */
const SETTLE_AFTER_CLOSE_MS = 3_000;
/**
 * Once the wallet reported the command as pending or signed, how much longer the
 * outcome may take after the window closed: the ledger can still be committing it.
 */
const OUTCOME_AFTER_APPROVAL_MS = 120_000;
/** After the login window closes with a session token known, how long status may lag. */
const CLOSED_CONFIRM_MS = 3_000;
/** Reopen attempts for a dropped event stream before in-flight waits end as unknown. */
const STREAM_RETRIES = 3;
const STREAM_RETRY_MS = 1_000;
/** A stream that stayed open this long was working; its drop restarts the retry budget. */
const STREAM_HEALTHY_MS = 5_000;
/** A refusal that may mean an earlier attempt with the same command id got through. */
const COMMAND_REUSED = /already (been )?(used|submitted|exists)|duplicate/i;
const AUTH_REJECTED = 'SPLICE_WALLET_IDP_AUTH_REJECTED';
const STREAM_EVENTS = ['statusChanged', 'accountsChanged', 'txChanged', 'connected', 'messageSignature'];
const IDENTITY_METHODS = new Set(['status', 'getPrimaryAccount', 'listAccounts', 'getActiveNetwork', 'isConnected']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

type Listener = (...args: unknown[]) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** `https:` anywhere, `http:` only on a loopback host. Returns the normalized URL or undefined. */
function safeUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.username || url.password) return undefined;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) return url;
  } catch {
    /* not a URL */
  }
  return undefined;
}

/**
 * A JSON-RPC failure. `definite` is true when the wallet answered (an error object
 * or an HTTP refusal), false when the request may or may not have reached it.
 */
class RemoteWalletRpcError extends Error {
  constructor(message: string, readonly code: number, readonly definite: boolean, readonly data?: unknown) {
    super(message);
    this.name = 'RemoteWalletRpcError';
  }
}

/** A status that reports the session connected while the wallet's network is not. */
function connectedWithoutNetwork(status: unknown): boolean {
  if (explicitlyDisconnected(status)) return false;
  type State = { isConnected?: unknown; isNetworkConnected?: unknown };
  const result = status as (State & { connection?: State }) | null;
  const connection = result?.connection ?? result;
  return connection?.isConnected === true && connection.isNetworkConnected === false;
}

function httpError(method: string, status: number): RemoteWalletRpcError {
  const message = `Wallet ${method} failed with HTTP ${status}`;
  if (status === 401 || status === 403) return new RemoteWalletRpcError(message, 4100, true);
  // Too many requests: CIP-0103's -32005 "limit exceeded", as the reference
  // transport sends it (@canton-network/core-rpc-transport 1.22.0
  // dist/index.js:140). The wallet refused the request before handling it.
  if (status === 429) return new RemoteWalletRpcError(message, -32005, true);
  if (status === 408 || status >= 500) return new RemoteWalletRpcError(message, -32603, false);
  return new RemoteWalletRpcError(message, -32600, true);
}

async function call(url: string, method: string, params: unknown, token: string | undefined, signal: AbortSignal): Promise<unknown> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timer = setTimeout(stop, RPC_TIMEOUT_MS);
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) throw new RemoteWalletRpcError(`Wallet ${method} was not sent: the connection was closed`, 4900, true);
    let text: string;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, method, ...(params === undefined ? {} : { params }) }),
        signal: abort.signal,
      });
      text = await response.text();
    } catch (cause) {
      throw new RemoteWalletRpcError(`Wallet ${method} request did not complete: ${cause instanceof Error ? cause.message : String(cause)}`, -32603, false);
    }
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      if (!response.ok) throw httpError(method, response.status);
      throw new RemoteWalletRpcError(`Wallet ${method} returned a response that is not JSON`, -32603, false);
    }
    if (isRecord(body) && isRecord(body.error)) {
      const code = typeof body.error.code === 'number' ? body.error.code : -32603;
      const message = nonEmpty(body.error.message) ? body.error.message : `Wallet ${method} failed`;
      throw new RemoteWalletRpcError(message, code, true, body.error.data);
    }
    if (!response.ok) throw httpError(method, response.status);
    if (!isRecord(body) || !('result' in body)) {
      throw new RemoteWalletRpcError(`Wallet ${method} returned no result`, -32603, false);
    }
    return body.result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/** Session token from a connect result, for wallets that return it there. */
function tokenFromConnect(result: unknown): string | undefined {
  if (!isRecord(result)) return undefined;
  const session = isRecord(result.session) ? result.session.accessToken : undefined;
  return [result.sessionToken, result.token, result.accessToken, session].find(nonEmpty);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

/** Rejects with `error()` once `signal` aborts; stops listening when `until` aborts. */
function rejectOnAbort(signal: AbortSignal, until: AbortSignal, error: () => unknown): Promise<never> {
  const promise = new Promise<never>((_resolve, reject) => {
    if (signal.aborted) return reject(error());
    const onAbort = () => reject(error());
    signal.addEventListener('abort', onAbort, { once: true });
    until.addEventListener('abort', () => signal.removeEventListener('abort', onAbort), { once: true });
  });
  promise.catch(() => {});
  return promise;
}

function rejectAfter(ms: number, signal: AbortSignal, error: () => unknown): Promise<never> {
  const promise = new Promise<never>((_resolve, reject) => {
    const timer = setTimeout(() => reject(error()), ms);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  });
  promise.catch(() => {});
  return promise;
}

function openWindow(): Window | null {
  if (typeof window === 'undefined' || typeof window.open !== 'function') return null;
  const name = `partylayer-remote-${Math.random().toString(36).slice(2)}`;
  return window.open('about:blank', name, 'popup=yes,width=480,height=720');
}

function closeWindow(popup: Window): void {
  try {
    if (!popup.closed) popup.close();
  } catch {
    /* already gone */
  }
}

interface RemoteConfig {
  walletId: string;
  url: string;
  origin: string;
  storageKey: string;
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function loadToken(key: string): string | undefined {
  try {
    const value = JSON.parse(storage()?.getItem(key) ?? 'null') as { token?: unknown } | null;
    return nonEmpty(value?.token) ? value.token : undefined;
  } catch {
    return undefined;
  }
}

function createConnection(config: RemoteConfig) {
  const lifetime = new AbortController();
  const listeners = new Map<string, Set<Listener>>();
  const windows = new Set<Window>();
  /** Transaction waits that depend on the event stream; told when it is lost. */
  const streamWaiters = new Set<(cause: Error) => void>();
  let token = loadToken(config.storageKey);
  /** This connection adopted or restored `token` itself; it was not merely found in storage. */
  let owned = false;
  /** Adopted by a connect whose identity check has not passed yet. */
  let unverified = false;
  let stream: AbortController | undefined;
  let connecting = false;

  const emit = (event: string, ...args: unknown[]): boolean => {
    const set = listeners.get(event);
    for (const listener of [...(set ?? [])]) {
      try {
        listener(...args);
      } catch {
        /* a listener failure must not break the stream */
      }
    }
    return !!set?.size;
  };

  const rpc = (method: string, params?: unknown, bearer = token) => call(config.url, method, params, bearer, lifetime.signal);

  /** Best-effort revocation; it outlives this connection's teardown. */
  function revoke(bearer: string) {
    void call(config.url, 'disconnect', undefined, bearer, new AbortController().signal).catch(() => {});
  }

  function closeStream() {
    stream?.abort();
    stream = undefined;
  }

  function failStreamWaits(reason: string) {
    for (const fail of [...streamWaiters]) fail(new Error(reason));
  }

  /**
   * Forget this connection's session. The stored token is removed only when it
   * is this connection's own, or when the wallet said it is dead (`dead`); a
   * newer token stored by another connection is always kept.
   */
  function forget(dead = false) {
    if (token && (dead || owned) && loadToken(config.storageKey) === token) {
      try {
        storage()?.removeItem(config.storageKey);
      } catch {
        /* storage unavailable */
      }
    }
    token = undefined;
    owned = false;
    unverified = false;
    closeStream();
  }

  /** The wallet ended the session: forget it, and tell the session owner and any waits. */
  function sessionEnded(reason: string) {
    const had = token;
    forget(true);
    failStreamWaits(reason);
    if (had) emit('statusChanged', { connection: { isConnected: false, isNetworkConnected: false, reason } });
  }

  function adopt(next: string) {
    token = next;
    owned = true;
    unverified = true;
    try {
      storage()?.setItem(config.storageKey, JSON.stringify({ token: next }));
    } catch {
      /* the session still works for this page */
    }
    openStream();
  }

  function openStream() {
    closeStream();
    if (!token || lifetime.signal.aborted || typeof fetch !== 'function') return;
    const controller = new AbortController();
    stream = controller;
    void follow(token, controller);
  }

  function dispatch(name: string, raw: string) {
    if (!STREAM_EVENTS.includes(name)) return;
    let args: unknown[];
    try {
      const parsed = JSON.parse(raw) as unknown;
      args = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return;
    }
    if (name === 'statusChanged' && explicitlyDisconnected(args[0])) {
      forget(true);
      failStreamWaits('The wallet reported the session disconnected');
    }
    emit(name, ...args);
  }

  /**
   * Read the event stream once, until it ends. `status` is set when the server
   * refused it; `healthy` when it worked for a while, so a drop is worth a retry.
   */
  async function readStream(bearer: string, signal: AbortSignal): Promise<{ status?: number; healthy: boolean }> {
    const url = new URL('events', config.url.replace(/\/?$/, '/'));
    // The remote dApp API authenticates its event stream with a `token` query
    // parameter: the official client (@canton-network/core-provider-dapp,
    // DappAsyncProvider.openSSE) and the other gateway SDKs send it there, and
    // no gateway is known to accept a header instead. The header is sent too;
    // the request carries no referrer and no cookies, and the URL is never logged.
    url.searchParams.set('token', bearer);
    const opened = Date.now();
    let received = false;
    try {
      const response = await fetch(url.href, {
        method: 'GET',
        headers: { Accept: 'text/event-stream', Authorization: `Bearer ${bearer}` },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      });
      if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => {});
        return { status: response.status, healthy: false };
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let name = 'message';
      let data: string[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).replace(/\r$/, '');
          buffer = buffer.slice(end + 1);
          if (line === '') {
            if (data.length) {
              received = true;
              dispatch(name, data.join('\n'));
            }
            name = 'message';
            data = [];
          } else if (!line.startsWith(':')) {
            const colon = line.indexOf(':');
            const field = colon < 0 ? line : line.slice(0, colon);
            const text = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
            if (field === 'event') name = text || 'message';
            else if (field === 'data') data.push(text);
          }
        }
      }
    } catch {
      /* dropped, or closed on purpose */
    }
    return { healthy: received || Date.now() - opened >= STREAM_HEALTHY_MS };
  }

  /** Keep the stream open while `bearer` is the session, with bounded retries. */
  async function follow(bearer: string, controller: AbortController) {
    const { signal } = controller;
    let failures = 0;
    while (!signal.aborted && !lifetime.signal.aborted && token === bearer) {
      const { status, healthy } = await readStream(bearer, signal);
      if (signal.aborted || lifetime.signal.aborted || token !== bearer) return;
      if (status === 401 || status === 403) {
        sessionEnded('The wallet ended the session');
        return;
      }
      failures = healthy ? 1 : failures + 1;
      if (failures > STREAM_RETRIES) {
        if (stream === controller) stream = undefined;
        failStreamWaits('The wallet event stream was lost');
        return;
      }
      await sleep(STREAM_RETRY_MS * failures, signal);
    }
  }

  function notConnected(): RemoteWalletRpcError {
    return new RemoteWalletRpcError('The wallet is not connected', 4100, true);
  }

  function cancelled(operation: string) {
    return new UserRejectedError(operation, { walletId: config.walletId, reason: 'cancelled' });
  }

  async function authed(method: string, params?: unknown): Promise<unknown> {
    if (!token) {
      if (method === 'status' || method === 'isConnected') {
        return method === 'status'
          ? { connection: { isConnected: false, isNetworkConnected: false } }
          : { isConnected: false, isNetworkConnected: false };
      }
      throw notConnected();
    }
    const used = token;
    try {
      const result = await rpc(method, params, used);
      if (method === 'status' && explicitlyDisconnected(result) && token === used) forget(true);
      return result;
    } catch (error) {
      // A refused identity probe means the session is gone. Authorization of a
      // ledger call can be narrower than the session, so that alone proves nothing.
      if (IDENTITY_METHODS.has(method) && error instanceof RemoteWalletRpcError && error.definite &&
          error.code === 4100 && token === used) forget(true);
      throw error;
    }
  }

  /** Synchronous up to `window.open`, so the window keeps the click's user activation. */
  function connect(): Promise<unknown> {
    if (lifetime.signal.aborted) return Promise.reject(cancelled('connect'));
    if (connecting) return Promise.reject(new RemoteWalletRpcError('A wallet connection is already in progress', -32002, true));
    const popup = openWindow();
    if (!popup) return Promise.reject(popupBlocked(config.walletId, 'connect'));
    connecting = true;
    windows.add(popup);
    return login(popup).finally(() => {
      connecting = false;
      windows.delete(popup);
      closeWindow(popup);
    });
  }

  async function login(popup: Window): Promise<unknown> {
    // A click on connect is a fresh login. This connection's own earlier session
    // is revoked; a token it only found in storage is left to whoever stored it.
    const previous = owned ? token : undefined;
    if (previous) revoke(previous);
    forget();
    const attempt = new AbortController();
    let approved = false;
    let rejected = false;
    let messageToken: string | undefined;
    let candidate: string | undefined;
    let onApproval!: () => void;
    const approval = new Promise<void>((resolve) => { onApproval = resolve; });
    const watching = new Set<string>();
    const unwatch: (() => void)[] = [];
    const watch = (origin: string) => {
      if (watching.has(origin)) return;
      watching.add(origin);
      unwatch.push(watchWindowMessages(popup, origin, (data) => {
        if (!isRecord(data)) return;
        if (data.type === AUTH_SUCCESS) {
          if (nonEmpty(data.token)) messageToken = data.token;
          approved = true;
          onApproval();
        } else if (data.type === AUTH_REJECTED && !approved) {
          rejected = true;
          closeWindow(popup);
        }
      }));
    };
    watch(config.origin);

    /** Poll status with `bearer` until live, while `active()` holds. */
    const pollLive = async (bearer: () => string | undefined, every: number, active: () => boolean) => {
      while (!attempt.signal.aborted && active()) {
        const current = bearer();
        if (current) {
          const status = await rpc('status', undefined, current).catch(() => undefined);
          if (liveConnection(status)) return { status, bearer: current };
        }
        await sleep(every, attempt.signal);
      }
      return undefined;
    };

    const closed = rejectWhenClosed(popup, () => approved, () =>
      rejected ? new UserRejectedError('connect', { walletId: config.walletId, reason: 'rejected' }) : windowClosed(config.walletId));
    // A wallet may close its own window when it is done, before its status turns
    // live. With a token already known, give the session a few seconds to appear.
    const closedUnlessLive = closed.promise.catch(async (error: unknown) => {
      const bearer = messageToken ?? candidate;
      if (bearer && !rejected) {
        const started = Date.now();
        const live = await pollLive(() => bearer, CONFIRM_POLL_MS, () => Date.now() - started < CLOSED_CONFIRM_MS);
        if (live) return live;
      }
      throw error;
    });
    const stopped = rejectOnAbort(lifetime.signal, attempt.signal, () => cancelled('connect'));
    const deadline = rejectAfter(APPROVAL_TIMEOUT_MS, attempt.signal, () => new TimeoutError('connect', APPROVAL_TIMEOUT_MS));

    const confirm = async () => {
      const bearer = messageToken ?? candidate;
      if (!bearer) throw new TransportError('The wallet approved the login but returned no session token', undefined, { walletId: config.walletId });
      const started = Date.now();
      const live = await pollLive(() => bearer, CONFIRM_POLL_MS, () => Date.now() - started < CONFIRM_WAIT_MS);
      if (live) return live;
      throw new TimeoutError('connect', CONFIRM_WAIT_MS);
    };

    const waitForSession = async () => {
      const start = await rpc('connect');
      candidate = tokenFromConnect(start);
      const userUrl = isRecord(start) && nonEmpty(start.userUrl) ? start.userUrl : undefined;
      if (!userUrl) {
        // Nothing to show: the wallet must already have connected this session.
        if (candidate) return confirm();
        throw new TransportError('The wallet returned no login page', undefined, { walletId: config.walletId });
      }
      const target = safeUrl(userUrl);
      if (!target) throw new TransportError('The wallet returned a login page that is not an https URL', undefined, { walletId: config.walletId });
      watch(target.origin);
      try {
        popup.location.replace(target.href);
      } catch (cause) {
        throw new TransportError('Unable to open the wallet login page', cause, { walletId: config.walletId });
      }
      // With a token from connect, a live status is approval enough; otherwise
      // the login window's auth message is.
      const confirmed = approval.then(confirm);
      if (!candidate) return confirmed;
      const polled = pollLive(() => candidate, LOGIN_POLL_MS, () => !approved)
        .then((live) => live ?? confirmed);
      return Promise.race([polled, confirmed]);
    };

    try {
      const live = await Promise.race([waitForSession(), closedUnlessLive, stopped, deadline]);
      if (!live) throw new TransportError('The wallet did not establish a connection', undefined, { walletId: config.walletId });
      adopt(live.bearer);
      const connection = liveConnection(live.status) ?? { isConnected: true };
      return { ...connection, isConnected: true };
    } finally {
      attempt.abort();
      closed.stop();
      for (const stop of unwatch) stop();
    }
  }

  /**
   * A refusal before the wallet created anything: never an unknown outcome, and
   * no command id, so the application's command is not marked terminal.
   */
  function refused(error: RemoteWalletRpcError, method: string): Error {
    const details = {
      walletId: config.walletId,
      stage: 'prepare',
      submitted: false,
      transactionStatus: 'failed',
      walletCode: error.code,
      originalMessage: error.message,
    };
    if (error.code === 4001) return new UserRejectedError(method, { ...details, transactionStatus: 'rejected' });
    if (error.code === 4100) {
      sessionEnded('The wallet session ended');
      return new PartyLayerError('The wallet session ended before the transaction was prepared', 'SESSION_EXPIRED', {
        cause: error,
        details,
      });
    }
    // WALLET_REFUSED rather than TRANSPORT_ERROR: the submit path reads a
    // transport error as a possibly dispatched command, and this one was not.
    return new WalletRefusedError(method, details);
  }

  function submit(method: 'prepareExecute' | 'prepareExecuteAndWait', params: unknown): Promise<unknown> {
    if (lifetime.signal.aborted) return Promise.reject(cancelled(method));
    if (!token) return Promise.reject(refused(notConnected(), method));
    if (!isRecord(params)) return Promise.reject(new TransportError('A transaction requires a command payload object'));
    const popup = openWindow();
    if (!popup) return Promise.reject(popupBlocked(config.walletId, method));
    // The outcome arrives on the event stream: reopen it if it was lost.
    if (!stream) openStream();
    windows.add(popup);
    return approve(popup, method, params).finally(() => {
      windows.delete(popup);
    });
  }

  async function approve(popup: Window, method: string, params: Record<string, unknown>): Promise<unknown> {
    const requested = commandIdOf(params);
    const commandId = requested ?? globalThis.crypto.randomUUID();
    const attempt = new AbortController();
    let settle!: (event: unknown) => void;
    const outcome = new Promise<unknown>((resolve) => { settle = resolve; });
    /** The wallet reported this command as pending or signed: the user acted on it. */
    let progressed = false;
    // Listen before dispatch, so an outcome reported at once is not missed.
    const onTx = (event: unknown) => {
      if (!isRecord(event) || event.commandId !== commandId) return;
      if (event.status === 'executed' || event.status === 'failed') settle(event);
      else if (event.status === 'pending' || event.status === 'signed') progressed = true;
    };
    listeners.set('txChanged', (listeners.get('txChanged') ?? new Set()).add(onTx));
    const unknown = (cause: unknown) => outcomeUnknown(config.walletId, commandId, cause);
    let failStream!: (cause: Error) => void;
    const streamLost = new Promise<never>((_resolve, reject) => { failStream = (cause) => reject(unknown(cause)); });
    streamLost.catch(() => {});
    try {
      let dispatched: unknown;
      try {
        dispatched = await rpc('prepareExecute', { ...params, commandId });
      } catch (error) {
        closeWindow(popup);
        // The wallet answered with a refusal: nothing was created. Anything else
        // may have reached it, and so may a refusal saying the command id is
        // already in use: the outcome is unknown.
        if (error instanceof RemoteWalletRpcError && error.definite && !COMMAND_REUSED.test(error.message)) {
          throw refused(error, method);
        }
        throw unknown(error);
      }
      const userUrl = isRecord(dispatched) && nonEmpty(dispatched.userUrl) ? safeUrl(dispatched.userUrl) : undefined;
      let shown = false;
      if (userUrl) {
        try {
          popup.location.replace(userUrl.href);
          shown = true;
        } catch {
          /* the outcome still arrives as an event */
        }
      }
      if (!shown) closeWindow(popup);
      // The command exists in the wallet now. From here on, nothing is a refusal
      // unless the wallet reports it.
      if (method === 'prepareExecute') return null;
      streamWaiters.add(failStream);
      const waits: Promise<unknown>[] = [
        outcome,
        streamLost,
        rejectOnAbort(lifetime.signal, attempt.signal, () => unknown(new Error('The wallet connection ended before the outcome was reported'))),
        rejectAfter(APPROVAL_TIMEOUT_MS, attempt.signal, () => unknown(new TimeoutError(method, APPROVAL_TIMEOUT_MS))),
      ];
      if (shown) {
        // A closed approval window does not mean the wallet refused: the user may
        // have approved just before. Allow the outcome a moment to arrive, and
        // the full ledger latency once the wallet reported this command signed.
        const closed = rejectWhenClosed(popup, () => false, () => new Error('The approval window closed before the wallet reported the outcome'));
        attempt.signal.addEventListener('abort', closed.stop, { once: true });
        waits.push(closed.promise.catch(async (cause: unknown) => {
          await sleep(SETTLE_AFTER_CLOSE_MS, attempt.signal);
          if (progressed) await sleep(OUTCOME_AFTER_APPROVAL_MS, attempt.signal);
          throw unknown(cause);
        }));
      }
      const event = await Promise.race(waits);
      // The shared receipt contract turns this into a receipt or a terminal failure.
      return { tx: event };
    } finally {
      // However the wait ended (an outcome, a timeout, a lost stream, the
      // connection ending), the approval window must not stay open: approving
      // it after the app was told "unknown" would execute behind the app's back.
      closeWindow(popup);
      attempt.abort();
      streamWaiters.delete(failStream);
      listeners.get('txChanged')?.delete(onTx);
    }
  }

  async function disconnect(): Promise<null> {
    const current = token;
    forget(true);
    if (current) await rpc('disconnect', undefined, current).catch(() => {});
    return null;
  }

  const provider: OfficialProvider = {
    request: (args: { method?: unknown; params?: unknown } | undefined) => {
      const method = args?.method;
      switch (method) {
        case 'connect': return connect();
        case 'disconnect': return disconnect();
        case 'prepareExecute':
        case 'prepareExecuteAndWait': return submit(method, args?.params);
        case 'ledgerApi': return authed('ledgerApi', args?.params);
        default:
          if (typeof method === 'string' && IDENTITY_METHODS.has(method)) return authed(method);
          return Promise.reject(new RemoteWalletRpcError(`The wallet does not support ${String(method)}`, 4200, true));
      }
    },
    on: (event: string, listener: Listener) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
      return provider;
    },
    emit,
    removeListener: (event: string, listener: Listener) => {
      listeners.get(event)?.delete(listener);
      return provider;
    },
  };

  return {
    provider,
    /** Silent: reuse this adapter's own stored session if the wallet still accepts it. */
    async restore(): Promise<boolean> {
      if (!token) return false;
      let status: unknown;
      try {
        status = await authed('status');
      } catch (error) {
        // The wallet refused the token: the session is over. A request that did
        // not complete (offline, a timeout, a 5xx) proves nothing, so the
        // restore fails and the saved session is checked again later. Neither
        // does a rate limit (-32005, HTTP 429): the wallet said nothing about
        // the token.
        if (error instanceof RemoteWalletRpcError && error.definite && error.code !== -32005) return false;
        throw error;
      }
      if (!liveConnection(status)) {
        // The wallet accepted the token but cannot reach its ledger right now
        // (down or rate limited): the session is not over, so the restore is
        // retried later like any other request that proved nothing.
        if (connectedWithoutNetwork(status)) {
          throw new RemoteWalletRpcError('The wallet is not connected to its network', -32603, false);
        }
        return false;
      }
      owned = true;
      openStream();
      return true;
    },
    /** The connect that adopted the current token passed the identity check. */
    verified() {
      unverified = false;
    },
    /** The connect that adopted the current token failed: revoke it and drop it. */
    discardUnverified() {
      if (!unverified || !token) return;
      revoke(token);
      forget(true);
    },
    /** End this session for good: revoke it best effort and drop its stored token. */
    release() {
      const current = owned ? token : undefined;
      if (current) revoke(current);
      forget();
    },
    /** Release the transport. A confirmed session stays restorable. */
    teardown() {
      lifetime.abort();
      closeStream();
      for (const popup of windows) closeWindow(popup);
      windows.clear();
    },
  };
}

type RemoteConnection = ReturnType<typeof createConnection>;

interface RemoteOfficialAdapter extends OfficialProviderAdapter {
  /** End the stored session of a wallet being retired. Called by the session owner. */
  release(): void;
  /** Settle the token adopted by the latest connect, once its identity check is known. */
  settleConnect(ok: boolean): void;
}

function createRemoteOfficialAdapter(options: RemoteWalletAdapterOptions, config: RemoteConfig): RemoteOfficialAdapter {
  let active: RemoteConnection | undefined;
  /** Outlives teardown: the session owner may tear down before the failed connect settles. */
  let latest: RemoteConnection | undefined;
  const acquire = () => {
    if (!active) latest = active = createConnection(config);
    return active;
  };
  return {
    providerId: config.walletId,
    name: options.name,
    type: 'remote',
    icon: options.icon,
    detect: async () => true,
    provider: () => acquire().provider,
    restore: async () => {
      const connection = acquire();
      return (await connection.restore()) ? connection.provider : null;
    },
    release: () => {
      latest?.release();
    },
    settleConnect: (ok: boolean) => {
      if (ok) latest?.verified();
      else latest?.discardUnverified();
    },
    teardown: () => {
      active?.teardown();
      active = undefined;
    },
  };
}

class RemoteWalletAdapter extends GenericDiscoveryAdapter {
  private readonly networks?: readonly string[];
  private readonly remote: RemoteOfficialAdapter;
  override readonly configKey: string;

  constructor(official: RemoteOfficialAdapter, options: RemoteWalletAdapterOptions, url: string) {
    super({
      official,
      walletId: toWalletId(options.id),
      name: options.name,
      icon: options.icon,
      // Message signing goes through events this adapter does not consume yet.
      capabilities: { ledgerApi: true, submitTransaction: true, signMessage: false },
    });
    this.remote = official;
    this.networks = options.networks && [...options.networks];
    this.configKey = JSON.stringify([url, this.networks ?? null]);
    // A copy for another client gets its own connection, never this one's.
    nativeAdapterCopies.set(this, () => createRemoteWalletAdapter(options));
  }

  /** The networks this gateway serves; every network when none were configured. */
  private serves(network: NetworkId): boolean {
    return !this.networks || this.networks.some((served) => !detectNetworkMismatch(served, network));
  }

  override get supportsNetwork(): (network: NetworkId) => boolean {
    return (network) => this.serves(network);
  }

  // Not async: the generic bridge reaches the wallet window with no await first.
  override connect(ctx: AdapterContext, options?: { signal?: AbortSignal }): Promise<AdapterConnectResult> {
    if (!this.serves(ctx.network)) {
      return Promise.reject(new WalletNotFoundError(`${String(this.walletId)} is unavailable on ${ctx.network}`));
    }
    // A token the wallet issued to a connect that then fails the identity check
    // must not stay behind in storage, or be restored on the next load.
    return super.connect(ctx, options).then(
      (result) => {
        this.remote.settleConnect(true);
        return result;
      },
      (error: unknown) => {
        this.remote.settleConnect(false);
        throw error;
      },
    );
  }

  override async restore(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    if (!this.serves(persisted.network)) return null;
    return super.restore(ctx, persisted);
  }
}

/**
 * Create an adapter for a remote CIP-0103 wallet reached by URL, such as a Splice
 * Wallet Gateway or a wallet URL a user saved. Pass the result in
 * `additionalAdapters`:
 *
 * ```ts
 * const client = createPartyLayer({
 *   network: 'devnet',
 *   app: { name: 'My dApp' },
 *   additionalAdapters: [
 *     createRemoteWalletAdapter({
 *       id: 'my-gateway',
 *       name: 'My Wallet Gateway',
 *       url: 'https://gateway.example.com/api/v0/dapp',
 *       networks: ['devnet'],
 *     }),
 *   ],
 * });
 * ```
 *
 * Connect opens the wallet's login window inside the click, ends promptly when the
 * user closes it, and reports a blocked window as `POPUP_BLOCKED`. Transactions go
 * through `prepareExecute` and wait for the wallet's `txChanged` outcome; a
 * window closed or a wait that ends after the wallet accepted the command is
 * `SUBMISSION_OUTCOME_UNKNOWN`, never a rejection. Ledger API calls are forwarded
 * with `query` and `path` intact.
 *
 * @throws TypeError when `id`, `name` or `url` is missing, or `url` is not https
 *   (http is accepted for localhost only).
 */
export function createRemoteWalletAdapter(options: RemoteWalletAdapterOptions): GenericDiscoveryAdapter {
  if (!nonEmpty(options?.id) || !options.id.trim()) throw new TypeError('createRemoteWalletAdapter requires an id');
  if (!nonEmpty(options.name) || !options.name.trim()) throw new TypeError('createRemoteWalletAdapter requires a name');
  const url = nonEmpty(options.url) ? safeUrl(options.url) : undefined;
  if (!url || url.search || url.hash) {
    throw new TypeError('createRemoteWalletAdapter requires an https url without query or fragment (http only for localhost)');
  }
  const config: RemoteConfig = {
    walletId: options.id,
    url: url.href,
    origin: url.origin,
    storageKey: `partylayer:remote-wallet:${options.id}:${url.href}`,
  };
  return new RemoteWalletAdapter(createRemoteOfficialAdapter(options, config), options, url.href);
}
