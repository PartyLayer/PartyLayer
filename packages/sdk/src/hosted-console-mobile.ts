/**
 * Console Wallet's mobile app (QR code or deep link) on the generic discovery
 * path: a hosted profile over the relay mode of the vendor's own SDK
 * (`@console-wallet/dapp-sdk` 3.x, `connect({ target: 'remote' })`).
 *
 * The relay is the vendor's own HTTP and Socket.IO service at
 * consolewallet.io, not WalletConnect and not CIP-0103 on the wire. The vendor
 * SDK is a method bag whose names and payloads are nearly CIP-0103, so this
 * file adapts it to a CIP-0103 `request()` and leaves connect, restore,
 * events, submission outcomes and command-id memory to the generic bridge and
 * the native owner. Console's browser extension stays on the announce path.
 *
 * What is specific to the vendor and lives only here:
 *
 * - The vendor SDK has import-time effects (IndexedDB, a socket, CSS), so it
 *   loads on the first connect or restore, never at load or picker warm-up.
 * - The vendor routes every call by page-global state: to the phone while a
 *   relay session is stored, otherwise to the browser extension. So nothing is
 *   sent unless the relay session this profile approved is still the vendor's.
 * - The vendor settles nothing when a relay session ends, and a send that fails
 *   never settles. After a transaction was sent, every failure except the
 *   phone's own refusal (4001, and only before it pushed `signed` for that
 *   command), its ledger rejection (-32003) or its "method not supported"
 *   answer is SUBMISSION_OUTCOME_UNKNOWN.
 * - One vendor relay per page, shared with any other copy of this module. The
 *   deprecated `ConsoleAdapter` pins vendor 2.2.8, which keeps its relay
 *   session in the same IndexedDB key and draws its QR in the same element, so
 *   the two cannot run on one page: each refuses once the other loaded. The
 *   stored session also outlives the page, so while one may be stored this
 *   profile keeps a marker in localStorage, and ConsoleAdapter refuses to load
 *   its SDK (which would pick the session up and route to the phone) while the
 *   marker is set.
 *
 * KNOWN VENDOR LIMITATION (3.0.0, to verify live before any registry entry):
 * every relay request arms a timer (300 s, 1 s for disconnect) that is never
 * cleared, even after the phone answered, and that ends whatever relay session
 * is current when it fires. So a session ends about 300 s after it was paired,
 * in use or not, and a pairing made within a second of a disconnect can be
 * ended too. This profile reports it honestly: the session ends
 * (`statusChanged` disconnected) and a transaction in flight then is
 * SUBMISSION_OUTCOME_UNKNOWN, never a failure. It cannot prevent it.
 *
 * Residual, unreproduced race: the vendor reads its relay session again after
 * an await inside each call. If one of those timers ends the session in that
 * window the vendor would post the call to the browser extension instead. The
 * call is then already reported as unknown here (the session ended), and the
 * extension shows its own approval.
 */
import {
  detectNetworkMismatch,
  type NetworkId,
  type OfficialAdapterFactory,
  type OfficialProvider,
  type OfficialProviderAdapter,
} from '@partylayer/core';
import { commandIdOf, markOwnWindowRules, outcomeUnknown, TRANSACTION_METHODS } from './hosted-window';

type ConsoleWallet = (typeof import('@console-wallet/dapp-sdk'))['consoleWallet'];
type ConsoleNetwork = 'devnet' | 'testnet' | 'mainnet';
type Listener = (...args: unknown[]) => void;

const WALLET_ID = 'console-mobile';
const NAME = 'Console Wallet (mobile)';

/** The vendor's relay origin (`WC_BASE_URL` in 3.x); the registry's `networkHosts` must name it. */
export const CONSOLE_RELAY_HOST = 'https://consolewallet.io';

/** The network label the vendor's ledger proxy takes. The relay itself is network-agnostic. */
const LEDGER_NETWORK: Readonly<Record<ConsoleNetwork, string>> = {
  devnet: 'CANTON_NETWORK_DEV',
  testnet: 'CANTON_NETWORK_TEST',
  mainnet: 'CANTON_NETWORK',
};

/** Accept short names, CAIP-2 ids and known aliases such as `canton:da-devnet`. */
export function consoleNetworkOf(network: NetworkId | string): ConsoleNetwork | undefined {
  return (Object.keys(LEDGER_NETWORK) as ConsoleNetwork[]).find((value) => !detectNetworkMismatch(network, value));
}

/**
 * The vendor's page-wide relay session service. 3.x registers it under this
 * key so every copy of the SDK on a page shares one relay; `session` is the
 * relay session id the vendor routes by.
 */
const RELAY_KEY = Symbol.for('@console-wallet/dapp-sdk/wc-session-service');
interface RelayService {
  readonly session: string | null;
  terminateSession(id?: string): Promise<void>;
}
const relay = () => (globalThis as unknown as Record<symbol, RelayService | undefined>)[RELAY_KEY];
/** The vendor's pairing overlay (`WC_PLACEHOLDER_DIV_ID`). */
const OVERLAY_ID = 'console-wallet-connect-placeholder';

/** This profile's page; the deprecated ConsoleAdapter checks it before loading vendor 2.2.8. */
const PAGE_KEY = Symbol.for('@partylayer/console-relay-page@1');
/** Set by the deprecated ConsoleAdapter before it loads vendor 2.2.8. */
const LEGACY_KEY = Symbol.for('@partylayer/adapter-console/vendor@1');
const LEGACY_OWNS = 'Console is in use on this page by the deprecated ConsoleAdapter; reload to switch.';
const RELOAD_NETWORK = 'Console mobile was loaded for another network. Reload the page before changing networks.';
const SUBSCRIBER = 'partylayer-console-mobile';
/**
 * Set in localStorage while this profile may have a relay session stored in the
 * vendor's IndexedDB; ConsoleAdapter (vendor 2.2.8) refuses to load while it is.
 */
export const RELAY_MARKER_KEY = 'partylayer:console-mobile:relay-session';

/** How long restore waits for the vendor's own restore verdict, within the owner's 10 s probe. */
const RESTORE_WAIT_MS = 3_000;
/** How long connect waits for the vendor to read its stored relay session first. */
const CONNECT_WAIT_MS = 500;
/** Bound on closing a relay session (an HTTP call with no deadline of its own). */
const CLOSE_WAIT_MS = 3_000;
/** Past the vendor's own relay timeout, for a send that failed and never settles. */
const RELAY_MARGIN_MS = 5_000;
/** The phone's own definite answers to a transaction request. */
const DEFINITE_CODES = new Set([4001, -32003, 4200, -32601]);

interface Page {
  network: ConsoleNetwork;
  vendor: Promise<{ cw: ConsoleWallet; timeoutMs: number }>;
  /** Settles once the vendor has decided whether its stored relay session restored. */
  verdict: Promise<void>;
  /** The relay session id this page approved or restored, or null. */
  live: string | null;
  /** A connect attempt is waiting for the phone. */
  connecting: boolean;
  /** Counts connect attempts, so an abandoned one cannot claim a later session. */
  attempt: number;
  /** Transactions in flight by command id, and whether the phone pushed `signed`. */
  signed: Map<string, boolean>;
  /** Relay calls in flight; ended when their session ends. */
  pending: Set<(error: unknown) => void>;
  listeners: Map<string, Set<Listener>>;
  events: Array<() => void>;
  provider?: OfficialProvider;
}

function rpcError(code: number, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** The vendor rejects with plain `{ name, message, code }` objects; keep their code on an Error. */
function asError(error: unknown): unknown {
  if (error instanceof Error || !error || typeof error !== 'object') return error;
  const { message, code, data } = error as { message?: unknown; code?: unknown; data?: unknown };
  return Object.assign(new Error(typeof message === 'string' ? message : 'Console Wallet error'), {
    ...(code === undefined ? {} : { code }), ...(data === undefined ? {} : { data }),
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Keep the marker in step with the vendor: set while it holds a relay session. */
function syncMarker(pairing = false): void {
  try {
    if (pairing || relay()?.session) localStorage.setItem(RELAY_MARKER_KEY, '1');
    else localStorage.removeItem(RELAY_MARKER_KEY);
  } catch { /* No storage: nothing persists for ConsoleAdapter to trip on either. */ }
}

function emit(page: Page, event: string, ...args: unknown[]): boolean {
  const listeners = page.listeners.get(event);
  listeners?.forEach((listener) => {
    try { listener(...args); } catch { /* A listener's failure is its own. */ }
  });
  return !!listeners?.size;
}

function endPending(page: Page, error: () => unknown): void {
  [...page.pending].forEach((end) => end(error()));
}

function detachEvents(page: Page): void {
  page.events.splice(0).forEach((unsubscribe) => {
    try { unsubscribe(); } catch { /* Continue cleanup. */ }
  });
}

/** The relay session this page holds ended: report it and end its calls. */
function sessionEnded(page: Page): void {
  if (!page.live || relay()?.session === page.live) return;
  page.live = null;
  detachEvents(page);
  syncMarker();
  endPending(page, () => rpcError(4900, 'The Console mobile session ended'));
  emit(page, 'statusChanged', { connection: { isConnected: false, reason: 'Console mobile session ended' } });
}

/**
 * Subscribe while a relay session exists: the vendor attaches its trigger
 * listeners to the relay or to the extension by the session present at
 * subscription time.
 */
function attachEvents(page: Page, cw: ConsoleWallet): void {
  if (page.events.length) return;
  page.events.push(
    cw.onTxStatusChanged({ id: SUBSCRIBER }, (event) => {
      // A refusal after the phone signed may hide a submitted command.
      const commandId = (event as { commandId?: unknown } | null)?.commandId;
      if (event?.status === 'signed' && typeof commandId === 'string' && page.signed.has(commandId)) page.signed.set(commandId, true);
      emit(page, 'txChanged', event);
    }),
    cw.onConnectionStatusChanged({ id: SUBSCRIBER }, (status) => {
      // A failed status fetch is reported as disconnected; it proves nothing.
      // A session that ended arrives through onSessionDead.
      if (status?.connection?.reason !== 'Failed to fetch connection status') emit(page, 'statusChanged', status);
    }),
  );
}

/**
 * Wait, bounded, until the vendor has loaded its stored relay session or said
 * it has none. Its verdict comes once per SDK load and can come before this
 * page subscribed, so a session the vendor loaded also counts.
 */
async function storedSessionRead(page: Page, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  let decided = false;
  void page.verdict.then(() => { decided = true; });
  while (!decided && !relay()?.session && Date.now() < deadline) await sleep(50);
}

async function closeSession(id: string | null | undefined): Promise<void> {
  const service = relay();
  if (!id || !service || service.session !== id) return;
  await Promise.race([service.terminateSession(id).catch(() => {}), sleep(CLOSE_WAIT_MS)]);
}

function loadPage(network: ConsoleNetwork): Page {
  const scope = globalThis as unknown as Record<symbol, unknown>;
  const existing = scope[PAGE_KEY] as Page | undefined;
  if (existing) {
    if (existing.network !== network) throw new Error(RELOAD_NETWORK);
    return existing;
  }
  if (scope[LEGACY_KEY]) throw new Error(LEGACY_OWNS);
  let decided!: () => void;
  const page: Page = {
    network, live: null, connecting: false, attempt: 0, signed: new Map(), pending: new Set(), listeners: new Map(), events: [],
    verdict: new Promise<void>((resolve) => { decided = resolve; }),
    vendor: undefined as never,
  };
  // Claimed before the import: the deprecated ConsoleAdapter checks this key.
  scope[PAGE_KEY] = page;
  page.vendor = import('@console-wallet/dapp-sdk').then((module) => {
    const cw = module.consoleWallet;
    cw.onSessionRestored({ id: SUBSCRIBER }, () => decided());
    cw.onSessionDead({ id: SUBSCRIBER }, () => {
      decided();
      sessionEnded(page);
      // Also when nothing was live here: an empty store needs no marker.
      syncMarker(page.connecting);
    });
    const timeout = (module as { MOBILE_TIMEOUT?: unknown }).MOBILE_TIMEOUT;
    return { cw, timeoutMs: typeof timeout === 'number' && timeout > 0 ? timeout : 300_000 };
  });
  page.vendor.catch(() => {
    // Nothing loaded: give the page back, so ConsoleAdapter or a retry may load.
    if (scope[PAGE_KEY] === page) delete scope[PAGE_KEY];
  });
  return page;
}

function base64Utf8(message: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(message)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The vendor call for a CIP-0103 method, or undefined when there is none. */
function vendorCall(cw: ConsoleWallet, network: ConsoleNetwork, method: string, params: unknown): (() => Promise<unknown>) | undefined {
  const p = (params ?? {}) as Record<string, unknown>;
  switch (method) {
    case 'isConnected': return () => cw.isConnected();
    case 'status': return () => cw.status();
    case 'getPrimaryAccount': return () => cw.getPrimaryAccount();
    case 'listAccounts': return () => cw.getAccounts();
    case 'getActiveNetwork': return () => cw.getActiveNetwork();
    case 'prepareExecute': return () => cw.prepareExecute(p as never);
    case 'prepareExecuteAndWait': return () => cw.prepareExecuteAndWait(p as never);
    case 'signMessage': {
      if (typeof p.message !== 'string') throw rpcError(-32602, 'signMessage needs a string message');
      // The base64 of the UTF-8 bytes and nothing else, as Console's extension takes it.
      const message = base64Utf8(p.message);
      return () => cw.signMessage({ message: { base64: message } });
    }
    case 'ledgerApi': {
      const verb = typeof p.requestMethod === 'string' ? p.requestMethod.toUpperCase() : '';
      if (verb !== 'GET' && verb !== 'POST') throw rpcError(-32602, 'Console proxies GET and POST ledger requests only');
      const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
      const request = {
        requestMethod: verb, resource: p.resource, network: LEDGER_NETWORK[network],
        ...(p.body === undefined ? {} : { body: text(p.body) }),
        ...(p.query === undefined ? {} : { query: text(p.query) }),
        ...(p.path === undefined ? {} : { path: text(p.path) }),
      };
      return () => cw.ledgerApi(request as never);
    }
    default: return undefined;
  }
}

/**
 * Run a vendor relay call. The vendor rejects only when the phone answers with
 * an error or its own relay timeout passes; a failed send and an ended session
 * leave it pending, so both are settled here. After a transaction was sent,
 * anything but the phone's definite answer is an unknown outcome.
 */
function relayed(page: Page, start: () => Promise<unknown>, method: string, params: unknown, timeoutMs: number): Promise<unknown> {
  const call = new Promise<unknown>((resolve, reject) => {
    const end = (error: unknown) => finish(() => reject(error));
    const timer = setTimeout(() => end(rpcError(4900, 'Console mobile did not answer')), timeoutMs + RELAY_MARGIN_MS);
    function finish(run: () => void) {
      if (!page.pending.delete(end)) return;
      clearTimeout(timer);
      run();
    }
    page.pending.add(end);
    start().then((value) => finish(() => resolve(value)), (error: unknown) => end(asError(error)));
  });
  if (!TRANSACTION_METHODS.has(method)) return call;
  const commandId = commandIdOf(params);
  if (commandId) page.signed.set(commandId, false);
  return call.catch((error: unknown) => {
    const code = (error as { code?: unknown } | null)?.code;
    const signed = !!commandId && page.signed.get(commandId) === true;
    if (typeof code === 'number' && DEFINITE_CODES.has(code) && !(code === 4001 && signed)) throw error;
    throw outcomeUnknown(WALLET_ID, commandId, error);
  }).finally(() => { if (commandId) page.signed.delete(commandId); });
}

async function connect(page: Page, appName: string, icon: string | undefined): Promise<unknown> {
  const { cw } = await page.vendor;
  await storedSessionRead(page, CONNECT_WAIT_MS);
  // Start a fresh pairing. A stored relay session this page did not just
  // approve (an earlier page's, or one kept after a failed restore) would make
  // the vendor ask a phone that may be asleep, for up to its relay timeout.
  const previous = relay()?.session;
  page.live = null;
  detachEvents(page);
  endPending(page, () => rpcError(4900, 'A new Console mobile pairing replaced the session'));
  await closeSession(previous);
  if (relay()?.session) throw rpcError(4900, 'The previous Console mobile session could not be closed; try again');
  const attempt = ++page.attempt;
  page.connecting = true;
  // The vendor stores the pairing's session id before the phone approves.
  syncMarker(true);
  try {
    const result = await cw.connect({ name: appName, ...(icon ? { icon } : {}), target: 'remote' })
      .catch((error: unknown) => { throw asError(error); });
    const session = relay()?.session;
    // With no relay session the vendor asks the extension first; an extension
    // already connected to this site answers instead of the phone.
    if (!session) {
      throw rpcError(4900, 'Console\'s browser extension answered instead of the mobile app. Use the Console Wallet entry, or disconnect this site in the extension first.');
    }
    if (attempt !== page.attempt) {
      // Abandoned while the phone approved: drop the session nobody uses.
      await closeSession(session);
      throw rpcError(4900, 'The Console mobile connection was cancelled');
    }
    page.live = session;
    attachEvents(page, cw);
    return result;
  } finally {
    if (attempt === page.attempt) page.connecting = false;
    syncMarker();
  }
}

async function disconnect(page: Page, cw: ConsoleWallet): Promise<void> {
  const session = page.live;
  page.live = null;
  detachEvents(page);
  endPending(page, () => rpcError(4900, 'Console mobile was disconnected'));
  // Tell the phone, then make sure the relay session is gone: the vendor
  // closes it only after its own one-second wait.
  await Promise.race([cw.disconnect().catch(() => {}), sleep(CLOSE_WAIT_MS)]);
  await closeSession(session);
  syncMarker();
}

/** Close a pairing nobody approved: the overlay and its relay session. */
function abandonPairing(page: Page): void {
  page.connecting = false;
  page.attempt += 1;
  if (typeof document !== 'undefined') document.getElementById(OVERLAY_ID)?.remove();
  const session = relay()?.session;
  if (session && session !== page.live) void closeSession(session).then(() => syncMarker());
}

function providerOf(page: Page, appName: string, icon: string | undefined): OfficialProvider {
  if (page.provider) return page.provider;
  const provider: OfficialProvider = {
    request: async (args: { method: string; params?: unknown }) => {
      const method = args?.method;
      if (method === 'connect') return connect(page, appName, icon);
      const { cw, timeoutMs } = await page.vendor;
      const call = method === 'disconnect' ? undefined : vendorCall(cw, page.network, method, args.params);
      if (method !== 'disconnect' && !call) throw rpcError(4200, `Console mobile does not support ${String(method)}`);
      // Nothing is sent without this page's relay session: the vendor would
      // send the call to the browser extension instead.
      if (!page.live || relay()?.session !== page.live) {
        sessionEnded(page);
        if (method === 'disconnect') return null;
        throw rpcError(4900, 'Console mobile is not connected');
      }
      if (method === 'disconnect') return disconnect(page, cw).then(() => null);
      return relayed(page, call!, method, args.params, timeoutMs);
    },
    on(event, listener) {
      let listeners = page.listeners.get(event);
      if (!listeners) page.listeners.set(event, (listeners = new Set()));
      listeners.add(listener);
      return provider;
    },
    emit: (event, ...args) => emit(page, event, ...args),
    removeListener(event, listener) {
      page.listeners.get(event)?.delete(listener);
      return provider;
    },
  };
  page.provider = provider;
  return provider;
}

/**
 * The Console mobile profile for `network`. The vendor SDK loads on the first
 * connect or restore, never when the profile loads or the picker warms up.
 *
 * @param origin The application's origin, for the icon the phone shows.
 */
export function createConsoleMobileFactory(network: NetworkId, appName: string, origin?: string): OfficialAdapterFactory {
  const consoleNetwork = consoleNetworkOf(network);
  if (!consoleNetwork) throw new Error('Console mobile supports Canton Devnet, Testnet and Mainnet');
  return markOwnWindowRules({
    providerId: WALLET_ID,
    name: NAME,
    create(host: string): OfficialProviderAdapter {
      if (host !== CONSOLE_RELAY_HOST) throw new Error('Console relay host does not match');
      const site = origin ?? (typeof location !== 'undefined' ? location.origin : undefined);
      const icon = site ? `${site}/favicon.ico` : undefined;
      const provider = () => providerOf(loadPage(consoleNetwork), appName, icon);
      return {
        providerId: WALLET_ID,
        name: NAME,
        type: 'mobile',
        detect: async () => typeof window !== 'undefined',
        provider,
        /**
         * The vendor restores its stored relay session by itself when it loads.
         * Wait for its verdict; never ask the wallet blind, which with no relay
         * session would reach the browser extension.
         */
        restore: async () => {
          const page = loadPage(consoleNetwork);
          const { cw } = await page.vendor;
          if (!page.live || relay()?.session !== page.live) {
            await storedSessionRead(page, RESTORE_WAIT_MS);
            const session = relay()?.session;
            syncMarker();
            if (!session) return null;
            page.live = session;
            attachEvents(page, cw);
          }
          return providerOf(page, appName, icon);
        },
        /**
         * An abandoned or failed attempt closes the QR and its relay session.
         * An approved session survives: a timeout, an abort or a destroyed
         * client must not end the phone's session.
         */
        teardown() {
          const page = (globalThis as unknown as Record<symbol, Page | undefined>)[PAGE_KEY];
          if (page?.connecting) abandonPairing(page);
        },
        /** The revoke failed or the wallet was retired: no relay session survives. */
        release() {
          const page = (globalThis as unknown as Record<symbol, Page | undefined>)[PAGE_KEY];
          if (!page) return;
          if (page.connecting) abandonPairing(page);
          const session = page.live;
          page.live = null;
          detachEvents(page);
          endPending(page, () => rpcError(4900, 'Console mobile was released'));
          void closeSession(session).then(() => syncMarker());
        },
      } as OfficialProviderAdapter;
    },
  });
}
