/**
 * Framework-agnostic session store over a CIP-0103 provider.
 *
 * Wraps any `CIP0103Provider` (the real `PartyLayerProvider`, the bridge, or
 * the `@partylayer/testing` mock) and tracks connection status + the active
 * account by subscribing to the SAME events the provider emits
 * (`statusChanged`, `accountsChanged`). Exposes a `subscribe`/`getSnapshot`
 * surface designed for React `useSyncExternalStore` (Step 6b) and Vue
 * composables — but contains no React/Vue/DOM code.
 */

import {
  CIP0103_EVENTS,
  type CIP0103Account,
  type CIP0103EventListener,
  type CIP0103Network,
  type CIP0103Provider,
  type CIP0103StatusEvent,
} from '@partylayer/core';
import { createMemoryStorage, type SessionStorage } from './storage';
import { computeBackoffDelay, type RetryPolicy } from './retry';
import { openSyncChannel, type BroadcastEnvelope, type SyncChannel } from './broadcast';
import { encodeSessionEnvelope, type PersistedSessionSnapshot } from './session-envelope';
import { createEncryptedIndexedDBStorage } from './encrypted-storage';
import type {
  InvalidationEvent,
  SessionAccount,
  SessionEvent,
  SessionState,
  SessionStore,
  SessionStoreOptions,
} from './types';

const DEFAULT_STORAGE_KEY = 'partylayer.session.connected';

/**
 * Whether the platform can back the encrypted IndexedDB storage (browser-like).
 * Keyed on actual capability — `indexedDB` + WebCrypto `subtle` — NOT `window`,
 * so jsdom/happy-dom (window but no IndexedDB) and Node/SSR fall back to memory.
 * Internal: not exported (no consumer need today).
 */
function hasEncryptedStorageCapability(): boolean {
  return typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle;
}

const INITIAL_STATE: SessionState = {
  status: 'disconnected',
  account: null,
  accounts: [],
  networkId: null,
  lastError: null,
};

type MutableState = {
  -readonly [K in keyof SessionState]: SessionState[K];
};

function pickPrimary(accounts: readonly SessionAccount[]): SessionAccount | null {
  return accounts.find((a) => a.primary) ?? accounts[0] ?? null;
}

function toError(err: unknown): Error {
  if (err instanceof Error) return err;
  return new Error(typeof err === 'string' ? err : 'Session operation failed');
}

/** Shallow equality over the snapshot fields (accounts compared by reference). */
function statesEqual(a: SessionState, b: SessionState): boolean {
  return (
    a.status === b.status &&
    a.account === b.account &&
    a.accounts === b.accounts &&
    a.networkId === b.networkId &&
    a.lastError === b.lastError
  );
}

export function createSessionStore(
  provider: CIP0103Provider,
  options: SessionStoreOptions = {},
): SessionStore {
  // 1.0 secure-by-default: when no storage is supplied, persist to encrypted
  // IndexedDB where the platform supports it (browser-like), else fall back to
  // in-memory (Node/SSR/test). Construction is lazy — no IndexedDB/crypto access
  // until the first read/write — so this is safe to build eagerly.
  const storage: SessionStorage =
    options.storage ??
    (hasEncryptedStorageCapability() ? createEncryptedIndexedDBStorage() : createMemoryStorage());
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;

  // ── resilience config (ADDITIVE; opt-in, preserves legacy behavior) ───
  // reconnect omitted/false ⇒ DISABLED (no behavior change for existing
  // consumers); a RetryPolicy enables exponential-backoff reconnect on TRANSIENT
  // disconnects only.
  const reconnectPolicy: RetryPolicy | null = options.reconnect ? options.reconnect : null;
  const expiry = options.expiry;
  const pendingQueueSize = expiry?.pendingQueueSize ?? 32;

  let state: SessionState = INITIAL_STATE;
  const listeners = new Set<() => void>();

  // Structured resilience event emitter (distinct from the state-change `listeners`).
  const eventListeners = new Map<SessionEvent['type'], Set<(e: SessionEvent) => void>>();
  function emit(event: SessionEvent): void {
    eventListeners.get(event.type)?.forEach((h) => {
      try {
        h(event);
      } catch {
        // a faulty event subscriber must not break the store
      }
    });
  }

  // Distinguishes an EXPLICIT user disconnect (never reconnect) from a transient
  // provider-driven drop (`statusChanged(false)`). Set by disconnect(), by an
  // application logout made through the client and by another tab's logout;
  // cleared by the next connected session, however it was connected.
  let explicitDisconnect = false;
  /** Party of the session a wallet switch is replacing, until B's accounts arrive. */
  let switchingFrom: { previous: string | null } | null = null;
  /**
   * Bumped by every connect() and disconnect(). A connect's late work (reading
   * the live session after a failure) applies only while its generation is
   * still current, so it never overwrites a newer disconnect or connect.
   */
  let connectGeneration = 0;

  // Idempotency guard for "this connection has been persisted". The connect()
  // and restore() paths AND the provider-event path (statusChanged/accountsChanged)
  // may all observe the same connect; only the first establishes (persists) it.
  // Cleared on any transition into 'disconnected' (see setState) so the NEXT
  // connection persists afresh.
  let connectionPersisted = false;

  // Reconnect backoff state.
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let lastReconnectError: Error | null = null;

  /** Bumped whenever a reconnect is cancelled, so a run already in flight stops. */
  let reconnectRun = 0;

  function cancelReconnect(): void {
    ++reconnectRun;
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnectAttempt = 0;
    lastReconnectError = null;
  }

  // Expiry / graceful re-auth state.
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let reauthInProgress = false;
  const pending: Array<{
    run: () => Promise<unknown>;
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
  }> = [];

  function disarmExpiry(): void {
    if (expiryTimer != null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  }
  function armExpiry(): void {
    disarmExpiry();
    if (!expiry?.ttlMs || expiry.ttlMs <= 0) return;
    expiryTimer = setTimeout(() => {
      void handleExpiry();
    }, expiry.ttlMs);
  }
  function drainPending(): void {
    if (disposed) { rejectPending(new Error('Session store was destroyed')); return; }
    const items = pending.splice(0, pending.length);
    for (const it of items) it.run().then(it.resolve, it.reject);
  }
  function rejectPending(cause: Error): void {
    const items = pending.splice(0, pending.length);
    for (const it of items) {
      it.reject(new Error('Session re-authentication failed; queued operation aborted', { cause }));
    }
  }

  // ── multi-tab + party/network invalidation (ADDITIVE; opt-in) ─────────
  // 1.0 secure-by-default: persist the full (encrypted, under the default
  // storage) session snapshot unless the caller opts out with `false`.
  const persistSnapshot = options.persistSnapshot ?? true;
  const onInvalidate = options.onInvalidate;
  let connectedAt = 0; // epoch-ms of the active connect/restore (for the snapshot)
  // RECEIVING-tab loop-prevention: while applying a remote broadcast, suppress
  // re-broadcasting (defensive — applyRemote also bypasses the provider handlers).
  let applyingRemote = false;

  let initialized = false;
  let disposed = false;
  let sync: SyncChannel = { active: false, post() {}, onMessage() {}, close() {} };

  function buildSnapshot(): PersistedSessionSnapshot {
    return {
      account: state.account,
      accounts: state.accounts,
      networkId: state.networkId,
      connectedAt,
    };
  }

  function handlePartyChanged(previous: string | null, current: string | null): void {
    emit({ type: 'party:changed', previous, current });
    void onInvalidate?.({ type: 'party:changed', previous, current } as InvalidationEvent);
    void persistConnected(); // rewrite the persisted snapshot for the new party
    if (!applyingRemote) sync.post({ v: 1, kind: 'party', partyId: current });
  }

  function handleNetworkChanged(previous: string | null, current: string | null): void {
    emit({ type: 'network:changed', previous, current });
    void onInvalidate?.({ type: 'network:changed', previous, current } as InvalidationEvent);
    void persistConnected(); // rewrite the persisted snapshot for the new network
    if (!applyingRemote) sync.post({ v: 1, kind: 'network', networkId: current });
  }

  /** Apply a broadcast from ANOTHER tab WITHOUT rebroadcasting (loop-safe). */
  function applyRemote(env: BroadcastEnvelope): void {
    applyingRemote = true;
    try {
      if (env.kind === 'disconnect') {
        explicitDisconnect = true;
        switchingFrom = null;
        cancelReconnect();
        disarmExpiry();
        setState({ status: 'disconnected', account: null, accounts: [], networkId: null, lastError: null });
        void clearConnected();
        // Invalidate the receiving tab's provider owner too. Clearing only the
        // view leaves SDK-backed clients connected and allows stale restoration.
        // Use the standard RPC directly, without calling store.disconnect(), so
        // this delivery cannot broadcast another disconnect back to its sender.
        void (async () => {
          try {
            await provider.request({ method: 'disconnect' });
          } catch (error) {
            if (!disposed && explicitDisconnect && state.status === 'disconnected') {
              setState({ lastError: toError(error) });
            }
          }
        })();
      } else if (env.kind === 'connect') {
        // Another tab connected. A tab already showing that party, or running
        // its own connect, keeps its state. Any other tab reads the provider's
        // live session, exactly as a reload would; it never asks the wallet to
        // connect, so no prompt opens here.
        if (state.status === 'connecting') return;
        if (state.status === 'connected' && state.account?.partyId === (env.partyId ?? null)) return;
        explicitDisconnect = false;
        void restoreImpl();
      } else if (env.kind === 'party') {
        const previous = state.account?.partyId ?? null;
        // Already applied (this tab's own wallet reported it first), or nothing
        // to apply it to: a disconnected tab has no party to change.
        if (state.status !== 'connected' || previous === (env.partyId ?? null)) return;
        const match = state.accounts.find((a) => a.partyId === env.partyId) ?? null;
        setState({ account: match ?? state.account });
        emit({ type: 'party:changed', previous, current: env.partyId ?? null });
      } else if (env.kind === 'network') {
        const previous = state.networkId;
        if (state.status !== 'connected' || previous === (env.networkId ?? null)) return;
        setState({ networkId: env.networkId ?? null });
        emit({ type: 'network:changed', previous, current: env.networkId ?? null });
      }
    } finally {
      applyingRemote = false;
    }
  }


  function notify(): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // A faulty subscriber must not break the others or the store.
      }
    }
  }

  /** Replace state only on real change (keeps getSnapshot reference stable). */
  function setState(patch: Partial<MutableState>): void {
    if (disposed) return;
    const next: SessionState = { ...state, ...patch };
    if (statesEqual(state, next)) return;
    // A transition INTO 'disconnected' ends the current connection: clear the
    // persist guard so the next established connection writes a fresh snapshot.
    if (next.status === 'disconnected' && state.status !== 'disconnected') {
      connectionPersisted = false;
    }
    state = next;
    notify();
  }

  async function persistConnected(): Promise<void> {
    if (disposed) return;
    try {
      // when snapshot persistence is on, write the full session envelope (and
      // rewrite it on party/network change); otherwise the legacy '1' marker.
      await storage.setItem(storageKey, persistSnapshot ? encodeSessionEnvelope(buildSnapshot()) : '1');
    } catch {
      // Persistence is best-effort; never block the session on storage errors.
    }
  }

  async function clearConnected(): Promise<void> {
    try {
      await storage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }

  // The in-flight (or settled) establish promise for the CURRENT connection, so
  // callers that lose the idempotency race still AWAIT the same persist instead
  // of racing past it. Replaced on each new connection; irrelevant once cleared.
  let establishInFlight: Promise<void> | null = null;

  /**
   * Mark the session ESTABLISHED — stamp `connectedAt`, persist the snapshot,
   * and arm runtime expiry — EXACTLY ONCE per connection. Idempotent via
   * `connectionPersisted`: connect(), restore(), and the provider-event path may
   * each observe the same connect, but only the first establishes it; the others
   * await the in-flight promise (so `await store.connect()` still resolves only
   * after the write completes). This is what makes a session persist the moment
   * it connects (secure-by-default), not just after the first reload or a switch.
   */
  function establishConnection(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (connectionPersisted) return establishInFlight ?? Promise.resolve();
    connectionPersisted = true;
    connectedAt = new Date().getTime(); // stamp for the persisted snapshot
    establishInFlight = (async () => {
      await persistConnected();
      armExpiry();
    })();
    return establishInFlight;
  }

  /**
   * Provider-event persistence trigger: the FIRST moment the store holds BOTH a
   * 'connected' status AND a primary account, persist — regardless of which CIP
   * event arrived first (statusChanged or accountsChanged). Covers connects the
   * store only OBSERVES (driven by the SDK / another layer, never via its own
   * connect()). The `establishConnection` guard makes replays a no-op.
   */
  function persistOnFirstConnect(): void {
    if (state.status === 'connected' && state.account != null) {
      void establishConnection();
    }
  }

  /**
   * WC fallback: WalletConnect never emits `chainChanged` and its `status`
   * event may omit `network`, so after a successful connect/restore the
   * derived `networkId` can be null. When it is, ask the provider directly via
   * `getActiveNetwork`. Guarded — older providers that lack the method (or
   * fail) simply leave `networkId` null.
   */
  async function ensureNetworkId(): Promise<void> {
    if (state.networkId) return;
    try {
      const net = await provider.request<CIP0103Network>({
        method: 'getActiveNetwork',
      });
      if (net?.networkId) setState({ networkId: net.networkId });
    } catch {
      // Provider does not support getActiveNetwork — leave networkId null.
    }
  }

  // ── Provider event wiring ──────────────────────────────────────────────────

  const onStatusChanged: CIP0103EventListener = (...args: unknown[]) => {
    const evt = args[0] as CIP0103StatusEvent | undefined;
    const connected = evt?.connection?.isConnected === true;
    if (connected) {
      // A wallet switch reports the old session's end and the new session's
      // start back to back. The provider is connected again, so a reconnect
      // scheduled for the drop has nothing left to do.
      if (reconnectTimer != null) cancelReconnect();
      // A new session, whoever connected it (this store, the client, a modal):
      // an earlier logout no longer applies, so the next application logout is
      // broadcast again and a transient drop reconnects again.
      explicitDisconnect = false;
      const previousNetwork = state.networkId;
      const nextNetwork = evt?.network?.networkId ?? state.networkId;
      setState({ status: 'connected', networkId: nextNetwork, lastError: null });
      // network change: a non-null prior network changed to a new one.
      if (previousNetwork !== null && nextNetwork !== null && previousNetwork !== nextNetwork) {
        handleNetworkChanged(previousNetwork, nextNetwork);
      }
      persistOnFirstConnect(); // persist if accounts already arrived (status-after-accounts order)
    } else {
      // PartyLayer's reason travels as `connection.reason` (CIP-0103
      // ConnectResult). A top-level `reason` is what @partylayer/provider sent
      // before 0.8 and is still read.
      const reason = evt?.connection?.reason ?? (evt as { reason?: unknown } | undefined)?.reason;
      // A wallet switch: the next wallet's connected status and accounts
      // follow at once. Keep the current identity until they arrive, so the
      // party change is reported as one, with no disconnect in between and no
      // reconnect for a session that was replaced on purpose.
      if (reason === 'switched') {
        cancelReconnect();
        switchingFrom = { previous: state.account?.partyId ?? null };
        return;
      }
      // Anything else ends the session: a switch that was under way did not happen.
      switchingFrom = null;
      // Another tab replaced or ended the session (the client follows it).
      // That tab owns the saved snapshot and already told the others: clear
      // nothing, broadcast nothing, never reconnect.
      if (reason === 'other_tab') {
        explicitDisconnect = true;
        ++connectGeneration;
        cancelReconnect();
        disarmExpiry();
        setState({ status: 'disconnected', account: null, accounts: [], networkId: null });
        return;
      }
      // The application ended the session through the client (not through
      // this store): never reconnect, and tell the other tabs.
      if (reason === 'disconnect' && !explicitDisconnect) {
        explicitDisconnect = true;
        ++connectGeneration;
        cancelReconnect();
        disarmExpiry();
        setState({ status: 'disconnected', account: null, accounts: [], networkId: null });
        void clearConnected();
        if (!applyingRemote) sync.post({ v: 1, kind: 'disconnect' });
        return;
      }
      // a TRANSIENT drop is a provider-driven `statusChanged(false)` while
      // we held an active session and the user did NOT call `disconnect()`.
      const wasActive = state.status === 'connected' || state.status === 'reconnecting';
      setState({
        status: 'disconnected',
        account: null,
        accounts: [],
        networkId: null,
      });
      if (reconnectPolicy && !explicitDisconnect && wasActive && reconnectTimer == null) {
        scheduleReconnect();
      }
    }
  };

  const onAccountsChanged: CIP0103EventListener = (...args: unknown[]) => {
    const incoming = args[0];
    const accounts: SessionAccount[] = Array.isArray(incoming)
      ? (incoming as CIP0103Account[])
      : [];
    const previous = state.account?.partyId ?? null;
    setState({ accounts, account: pickPrimary(accounts) });
    const current = state.account?.partyId ?? null;
    // A wallet switch is complete once B's accounts are applied. The status
    // stayed `connected`, so this is the only edge an account effect can see.
    const switched = switchingFrom;
    switchingFrom = null;
    if (switched) emit({ type: 'session:switched', previous: switched.previous, current });
    // party SWITCH: the PRIMARY partyId changed from a prior non-null value.
    // A list reorder that keeps the same primary is NOT a switch (no event).
    if (previous !== null && previous !== current) {
      handlePartyChanged(previous, current);
    }
    persistOnFirstConnect(); // persist on the FIRST account when already 'connected' (accounts-after-status order)
  };

  // Network changes: today derived from `statusChanged.network` (the WC adapter
  // does not emit `chainChanged` yet). We ALSO subscribe to a forward-compat
  // `chainChanged` event so that when a provider starts emitting it, network
  // updates flow through the same field with no further changes here.
  const onChainChanged: CIP0103EventListener = (...args: unknown[]) => {
    const net = args[0] as CIP0103Network | undefined;
    if (net?.networkId) {
      const previous = state.networkId;
      setState({ networkId: net.networkId });
      if (previous !== null && previous !== net.networkId) {
        handleNetworkChanged(previous, net.networkId);
      }
    }
  };

  function initialize(): void {
    if (disposed) throw new Error('Session store was destroyed');
    if (initialized) return;
    initialized = true;
    if (options.broadcast) {
      sync = openSyncChannel(storageKey, typeof options.broadcast === 'object' ? options.broadcast : {});
      sync.onMessage(applyRemote);
    }
    provider.on(CIP0103_EVENTS.STATUS_CHANGED, onStatusChanged);
    provider.on(CIP0103_EVENTS.ACCOUNTS_CHANGED, onAccountsChanged);
    provider.on('chainChanged', onChainChanged);
  }

  // ── reconnect (exponential backoff) ───────────────────────────────────
  // Triggered ONLY by a transient drop (see onStatusChanged). Cancelled by an
  // explicit disconnect or a successful (re)connect. Gives up after maxAttempts.
  function scheduleReconnect(): void {
    if (!reconnectPolicy) return;
    const attempt = reconnectAttempt + 1;
    if (attempt > reconnectPolicy.maxAttempts) {
      emit({ type: 'reconnect:gaveup', attempts: reconnectPolicy.maxAttempts, lastError: lastReconnectError });
      cancelReconnect();
      setState({ status: 'disconnected' }); // terminal
      return;
    }
    reconnectAttempt = attempt;
    const delayMs = computeBackoffDelay(reconnectPolicy, attempt);
    setState({ status: 'reconnecting' });
    emit({ type: 'reconnect:scheduled', attempt, delayMs });
    const run = reconnectRun;
    reconnectTimer = setTimeout(() => {
      void runReconnect(attempt, run);
    }, delayMs);
  }

  async function runReconnect(attempt: number, run: number): Promise<void> {
    reconnectTimer = null;
    // A user connect or disconnect cancelled this reconnect: its state stands.
    const stale = () => explicitDisconnect || disposed || run !== reconnectRun;
    if (stale()) return; // cancelled while the timer was pending
    emit({ type: 'reconnect:attempt', attempt });
    try {
      const status = await provider.request<CIP0103StatusEvent>({ method: 'status' });
      if (stale()) return;
      if (status?.connection?.isConnected === true) {
        let accounts: SessionAccount[] = [];
        try {
          accounts = await provider.request<CIP0103Account[]>({ method: 'listAccounts' });
        } catch {
          accounts = [];
        }
        if (stale()) return;
        cancelReconnect();
        setState({
          status: 'connected',
          accounts,
          account: pickPrimary(accounts),
          networkId: status?.network?.networkId ?? state.networkId,
          lastError: null,
        });
        await ensureNetworkId();
        armExpiry();
        emit({ type: 'reconnect:succeeded', attempt });
        return;
      }
      lastReconnectError = new Error('reconnect attempt did not establish a connection');
    } catch (err) {
      lastReconnectError = toError(err);
    }
    if (!stale()) scheduleReconnect(); // next attempt / give-up
  }

  // ── runtime expiry → graceful re-auth ─────────────────────────────────
  async function handleExpiry(): Promise<void> {
    expiryTimer = null;
    const expiredAt = new Date().getTime();
    emit({ type: 'session:expired', expiredAt });
    if (!expiry?.onReauthRequired) {
      // No re-auth hook configured → expiry is TERMINAL for this session. Land
      // in 'disconnected' (not 'reconnecting' — there is nothing to reconnect
      // to) with an explanatory error, so the app isn't trapped mid-state.
      setState({ status: 'disconnected', lastError: new Error('Session expired') });
      return;
    }
    // Re-auth hook present → model as re-authenticating while it runs.
    setState({ status: 'reconnecting' });
    reauthInProgress = true;
    try {
      await expiry.onReauthRequired({ reason: 'expired', expiredAt });
      reauthInProgress = false;
      drainPending(); // resume queued intent on the fresh session
      armExpiry(); // re-arm for the new session lifetime
    } catch (err) {
      reauthInProgress = false;
      rejectPending(toError(err));
      setState({ status: 'disconnected', lastError: toError(err) });
    }
  }

  /**
   * The provider's current session, read silently after a failed connect.
   * Null when the provider reports no connection or cannot be read.
   */
  async function readLiveSession(): Promise<
    Pick<SessionState, 'accounts' | 'account' | 'networkId'> | null
  > {
    try {
      const status = await provider.request<CIP0103StatusEvent>({ method: 'status' });
      if (status?.connection?.isConnected !== true) return null;
      let accounts: SessionAccount[] = [];
      try {
        accounts = await provider.request<CIP0103Account[]>({ method: 'listAccounts' });
      } catch {
        accounts = [];
      }
      const list = Array.isArray(accounts) ? accounts : [];
      return {
        accounts: list,
        account: pickPrimary(list),
        networkId: status.network?.networkId ?? state.networkId,
      };
    } catch {
      return null;
    }
  }

  // ── restore/init implementation ─────────────────────────────────────────────
  // Closure-captured so `init()` and `restore()` both delegate here WITHOUT
  // relying on `this` — `const { init } = store; init()` must not crash.
  async function restoreImpl(): Promise<SessionState> {
    // A connect or disconnect that runs while this restore waits decides the
    // state; the restore's late answer must not overwrite it.
    const generation = connectGeneration;
    const superseded = () => disposed || generation !== connectGeneration;
    try {
      initialize();
      const hadMarker = (await storage.getItem(storageKey)) !== null;
      if (superseded()) return state;
      // Only a visitor with a saved session sees "reconnecting".
      if (hadMarker) setState({ status: 'reconnecting', lastError: null });
      const status = await provider.request<CIP0103StatusEvent>({
        method: 'status',
      });
      if (superseded()) return state;
      const connected = status?.connection?.isConnected === true;

      if (connected) {
        let accounts: SessionAccount[] = [];
        try {
          accounts = await provider.request<CIP0103Account[]>({
            method: 'listAccounts',
          });
        } catch {
          accounts = [];
        }
        if (superseded()) return state;
        setState({
          status: 'connected',
          accounts,
          account: pickPrimary(accounts),
          networkId: status?.network?.networkId ?? null,
          lastError: null,
        });
        await ensureNetworkId(); // WC fallback when status omitted network
        await establishConnection(); // stamp + persist + arm (guarded, once)
      } else {
        setState({
          status: 'disconnected',
          account: null,
          accounts: [],
          networkId: null,
        });
        if (hadMarker) await clearConnected();
      }

      // pass 2: TanStack Query cache wiring attaches here — seed/invalidate
      // query caches keyed by the restored account/network. Do NOT build it
      // in 6a.

      return state;
    } catch (err) {
      if (superseded()) return state;
      setState({ status: 'disconnected', lastError: toError(err) });
      return state;
    }
  }

  // ── Public store ───────────────────────────────────────────────────────────

  const store: SessionStore = {
    getSnapshot() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async connect(params) {
      initialize();
      // a fresh user-initiated connect clears any prior explicit-disconnect
      // intent and cancels any in-flight reconnect backoff.
      explicitDisconnect = false;
      const generation = ++connectGeneration;
      cancelReconnect();
      setState({ status: 'connecting', lastError: null });
      try {
        await provider.request({ method: 'connect', params });
        // statusChanged + accountsChanged (emitted during connect) have
        // normally already moved us to 'connected'; assert it defensively in
        // case a provider does not emit on connect.
        if (state.status !== 'connected') setState({ status: 'connected' });
        await ensureNetworkId(); // WC fallback when status omitted network
        // Guarded: if the provider's connect-time events already established the
        // session via persistOnFirstConnect, this is a no-op (no double write).
        await establishConnection(); // stamp + persist + arm (once)
        // Tell the other tabs, which read the provider's session themselves.
        if (!disposed && generation === connectGeneration && state.status === 'connected') {
          sync.post({ v: 1, kind: 'connect', partyId: state.account?.partyId ?? null, networkId: state.networkId });
        }
        return state;
      } catch (err) {
        // Surface as lastError without crashing the caller (e.g. user rejected).
        // A refused or cancelled switch leaves the provider connected to the
        // previous wallet, so reflect the provider's real session rather than
        // assuming the failure disconnected it.
        const error = toError(err);
        const live = await readLiveSession();
        // A disconnect or a newer connect ran meanwhile: its state stands.
        if (disposed || explicitDisconnect || generation !== connectGeneration) return state;
        if (live) {
          setState({ status: 'connected', ...live, lastError: error });
          persistOnFirstConnect();
        } else {
          setState({
            status: 'disconnected',
            account: null,
            accounts: [],
            lastError: error,
          });
        }
        return state;
      }
    },

    async disconnect() {
      initialize();
      // EXPLICIT user intent — never auto-reconnect after this; cancel any
      // pending backoff + expiry timer.
      explicitDisconnect = true;
      switchingFrom = null;
      ++connectGeneration;
      cancelReconnect();
      disarmExpiry();
      setState({ lastError: null });
      try {
        await provider.request({ method: 'disconnect' });
      } catch (err) {
        setState({ lastError: toError(err) });
      } finally {
        setState({
          status: 'disconnected',
          account: null,
          accounts: [],
          networkId: null,
        });
        await clearConnected();
        // propagate the disconnect to all other tabs (the named example).
        if (!applyingRemote) sync.post({ v: 1, kind: 'disconnect' });
      }
    },

    restore() {
      return restoreImpl();
    },

    init() {
      return restoreImpl();
    },

    getProvider() {
      return provider;
    },

    on(eventType, typedHandler) {
      // The handler receives only events of `eventType`, the type it was narrowed to.
      const handler = typedHandler as (event: SessionEvent) => void;
      let set = eventListeners.get(eventType);
      if (!set) {
        set = new Set();
        eventListeners.set(eventType, set);
      }
      set.add(handler);
      return () => {
        eventListeners.get(eventType)?.delete(handler);
      };
    },

    async enqueue<T>(op: () => Promise<T>): Promise<T> {
      if (disposed) throw new Error('Session store was destroyed');
      // No re-auth in flight → run immediately.
      if (!reauthInProgress) return op();
      // Bounded queue: overflow rejects with a clear, actionable error.
      if (pending.length >= pendingQueueSize) {
        throw new Error(
          `Session re-auth in progress: pending queue full (max ${pendingQueueSize})`,
        );
      }
      return new Promise<T>((resolve, reject) => {
        pending.push({
          run: op as () => Promise<unknown>,
          resolve: resolve as (v: unknown) => void,
          reject,
        });
      });
    },

    destroy() {
      if (disposed) return;
      disposed = true;
      rejectPending(new Error('Session store was destroyed'));
      provider.removeListener(CIP0103_EVENTS.STATUS_CHANGED, onStatusChanged);
      provider.removeListener(CIP0103_EVENTS.ACCOUNTS_CHANGED, onAccountsChanged);
      provider.removeListener('chainChanged', onChainChanged);
      cancelReconnect();
      disarmExpiry();
      sync.close(); // close the multi-tab channel
      eventListeners.clear();
      listeners.clear();
    },
  };

  if (!options.deferInitialization) initialize();
  return store;
}
