/**
 * One public Canton DiscoveryClient owns native providers. PartyLayer keeps only
 * a live identity projection and boundary checks, never a second native session.
 * This module uses no vendor internals or wallet-specific transport classes.
 */
import type { DiscoveryClient, ProviderAdapter } from '@canton-network/core-wallet-discovery';
import type {
  CIP0103Account,
  CIP0103Provider,
  NetworkId,
  OfficialProviderAdapter,
} from '@partylayer/core';
import { detectNetworkMismatch, isUnknownNetworkReport } from '@partylayer/core';
import { assertConnectionAccepted, assertPrimaryParty, explicitlyDisconnected } from './connection-result';
import { readWalletNetwork } from './wallet-network';
import { captureWindowOpen } from './hosted-window';
import { restoreFailureEndsSession, sessionEndedErrors } from './native-owner-bindings';

export interface NativeIdentity {
  account: CIP0103Account;
  /** The wallet's network, or the registration's network when it reported none. */
  network: NetworkId;
  /** False when the wallet reported no usable network and `network` is the dApp's own. */
  networkReported?: boolean;
  status?: {
    isConnected?: boolean;
    connection?: { isConnected?: boolean };
    network?: { networkId?: string };
    session?: { userId?: string };
  };
}

interface Registration {
  id: string;
  source: OfficialProviderAdapter;
  network: NetworkId;
  /** A saved identity is only a constraint; it cannot create a connection. */
  expected?: { partyId: string; network: NetworkId };
}

interface Operation {
  abort: AbortController;
  id?: string;
  identity?: NativeIdentity;
  /** The wallet a silent restore probe checks; a user's connect may cancel it. */
  restoreOf?: string;
  /** Cancelled by a click on the same wallet, which now uses its source. */
  sourceTaken?: boolean;
}

/** The live native connection: the official client's session, or one restored by PartyLayer. */
interface ActiveNative {
  providerId: string;
  adapter: ProviderAdapter;
  provider: ReturnType<ProviderAdapter['provider']>;
}

const SILENT_PROBE_TIMEOUT_MS = 10_000;

/** Structured provider errors only; unsupported optional methods remain compatible. */
function hasErrorCode(error: unknown, codes: readonly number[]): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: unknown; error?: { code?: unknown } };
  return [value.code, value.error?.code].some(code => typeof code === 'number' && codes.includes(code));
}

const IDENTITY_LOSS_CODES = [401, 403, 4100, 4900] as const;
const IDENTITY_METHODS = ['status', 'getPrimaryAccount', 'listAccounts', 'getActiveNetwork', 'isConnected'];

function disconnected(): Error {
  return new Error('Native wallet connection is no longer active');
}

/** Mark an error as the wallet's own answer that the session is over. */
function ended(error: Error): Error {
  sessionEndedErrors.add(error);
  return error;
}

/** The official DiscoveryClient's page-global session hint (core-wallet-discovery storage.ts). */
const DISCOVERY_HINT_KEY = 'splice_discovery_client_session';

/**
 * Remove the official client's page-global session hint when it names `id`:
 * the user disconnected that wallet. See {@link NativeConnectionOwner.disconnect}.
 */
function clearOwnHint(id: string): void {
  try {
    const storage = globalThis.localStorage;
    const raw = storage?.getItem(DISCOVERY_HINT_KEY);
    if (raw && (JSON.parse(raw) as { providerId?: unknown } | null)?.providerId === id) storage.removeItem(DISCOVERY_HINT_KEY);
  } catch {
    /* Storage is unavailable or the hint is not ours to read. */
  }
}

function teardown(source: { teardown?: () => void } | undefined): void {
  try {
    source?.teardown?.();
  } catch {
    /* A transport cleanup must not retain a live owner. */
  }
}

/**
 * A hosted adapter's optional `release()` ends the wallet's own stored session
 * (Vala clears and revokes its token). Best effort and never awaited.
 */
function releaseSource(source: object | undefined): void {
  try {
    (source as { release?: () => void } | undefined)?.release?.();
  } catch {
    /* The wallet is being retired either way. */
  }
}

/** Close windows a connect attempt opened. Best effort: a window may be gone or cross-origin. */
function closeWindows(windows: readonly (Window | null)[]): void {
  for (const popup of windows) {
    try {
      if (popup && !popup.closed) popup.close();
    } catch {
      /* Closing is best effort. */
    }
  }
}

/** Abort the wait even when a vendor's RPC does not implement cancellation. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(disconnected());
    if (signal.aborted) {
      reject(disconnected());
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * Whether a connected wallet's `statusChanged` can mean another identity, so
 * the session must be probed again. An explicit disconnect is handled before
 * this. A report of the network link alone (`isNetworkConnected`,
 * `networkReason`) says nothing about the party or the network: wallets emit
 * it while reconnecting their own socket, and re-probing on it refused every
 * write and ledger read in the meantime. A party, user or network that
 * differs from the session's, or a status that carries neither connection nor
 * network information, is probed.
 */
function statusChangesIdentity(payload: unknown, identity: NativeIdentity, eventUser: string | undefined): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return true;
  const status = payload as {
    isConnected?: unknown; isNetworkConnected?: unknown; connection?: unknown; network?: { networkId?: unknown } | null;
    partyId?: unknown; account?: { partyId?: unknown } | null; session?: { userId?: unknown; partyId?: unknown } | null;
  };
  for (const partyId of [status.partyId, status.account?.partyId, status.session?.partyId]) {
    if (typeof partyId === 'string' && partyId && partyId !== identity.account.partyId) return true;
  }
  // Compared only against a user the session knows (from status(), else the
  // first status event that named one): a wallet that names no user would
  // otherwise be probed on every link report.
  const userId = status.session?.userId;
  const knownUser = identity.status?.session?.userId ?? eventUser;
  if (typeof userId === 'string' && typeof knownUser === 'string' && userId !== knownUser) return true;
  const networkId = status.network?.networkId;
  if (typeof networkId === 'string' && !isUnknownNetworkReport(networkId)) {
    if (networkId !== identity.status?.network?.networkId && detectNetworkMismatch(identity.network, networkId)) return true;
  }
  const reportsConnection = typeof status.isConnected === 'boolean' || typeof status.isNetworkConnected === 'boolean' ||
    (!!status.connection && typeof status.connection === 'object');
  return !reportsConnection && status.network === undefined;
}

async function readIdentity(
  provider: CIP0103Provider,
  registration: Registration,
  signal: AbortSignal
): Promise<NativeIdentity> {
  let account: CIP0103Account;
  try {
    account = await abortable(
      provider.request<CIP0103Account>({ method: 'getPrimaryAccount' }),
      signal
    );
  } catch (error) {
    if (signal.aborted || hasErrorCode(error, IDENTITY_LOSS_CODES)) throw error;
    // The wallet answered but gave no account (a reloaded extension answers
    // "No authorized account"). Only its own "not connected" ends the session:
    // a wallet that answers status with isConnected:false is reachable and
    // says the session is over. One that cannot answer keeps it for a retry.
    let status: unknown;
    try {
      status = await abortable(provider.request({ method: 'status' }), signal);
    } catch {
      throw error;
    }
    if (explicitlyDisconnected(status)) throw ended(disconnected());
    throw error;
  }
  try {
    assertPrimaryParty(account);
  } catch (error) {
    throw ended(error as Error);
  }
  let status: NativeIdentity['status'];
  try {
    status = await abortable(provider.request({ method: 'status' }), signal);
  } catch (error) {
    if (signal.aborted || hasErrorCode(error, IDENTITY_LOSS_CODES)) throw error;
    /* Account-only providers are supported when optional status is unavailable. */
  }
  if (explicitlyDisconnected(status)) throw ended(disconnected());
  // The wallet's own network: status, then the account, then getActiveNetwork.
  // An unrecognized report is kept, so the client reports the mismatch instead of
  // the session silently claiming the dApp's network.
  const reading = await readWalletNetwork(
    provider,
    [status?.network?.networkId, account.networkId],
    registration.network,
    {
      wrap: (request) => abortable(request, signal),
      rethrow: (error) => signal.aborted || hasErrorCode(error, IDENTITY_LOSS_CODES),
    }
  );
  const network = reading.network as NetworkId;
  if (
    registration.expected &&
    (account.partyId !== registration.expected.partyId ||
      detectNetworkMismatch(registration.expected.network, network))
  )
    throw ended(disconnected());
  if (signal.aborted) throw disconnected();
  return { account, network, networkReported: reading.reported, status };
}

export class NativeConnectionOwner {
  private client: DiscoveryClient | null = null;
  private initialization: Promise<void> | null = null;
  private readonly registrations = new Map<string, Registration>();
  /** Registrations known to the current official client (reset when it is rebuilt). */
  private registered = new Set<string>();
  /**
   * A session restored from PartyLayer's own saved wallet id. The official
   * client restores only from a page-global storage hint that every other
   * DiscoveryClient on the page also writes and clears, so it cannot be relied
   * on to find this application's wallet after a reload.
   */
  private restored: ActiveNative | null = null;
  /** Raw vendor providers behind guarded ones, for revoking a replaced session. */
  private readonly rawProviders = new WeakMap<object, CIP0103Provider>();
  /** Sessions the wallet ended while a connect to another wallet was in flight. */
  private readonly ended = new WeakSet<object>();
  /** The application's adapter behind each wrapped one. */
  private readonly sources = new WeakMap<object, OfficialProviderAdapter>();
  private operation: Operation | null = null;
  private pending: Promise<unknown> | null = null;
  private closing: Promise<void> | null = null;
  private projection: { id: string; identity: NativeIdentity } | null = null;
  /** The disconnected StatusEvent the wallet pushed when it ended the session, until read. */
  private endedStatus: unknown = null;
  private unsubscribers: (() => void)[] = [];
  private disposed = false;
  private refreshRevision = 0;
  private identityRefreshing = false;
  private readonly probes = new Set<AbortController>();

  constructor(
    private readonly changed: (
      id: string,
      identity: NativeIdentity | null,
      reason?: 'switched'
    ) => void = () => {}
  ) {}

  get busy(): boolean {
    return this.operation !== null || this.closing !== null;
  }

  /**
   * Resolves once no connect, restore or disconnect is running. Never rejects;
   * an operation started meanwhile is waited for as well.
   */
  async idle(): Promise<void> {
    while (this.busy && !this.disposed) {
      const running = [this.pending, this.closing].filter((task) => task !== null);
      if (running.length) await Promise.allSettled(running);
      else await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  /**
   * Abandon a silent restore probe that is still running, so a user's connect
   * reaches its wallet inside the click's gesture instead of waiting for the
   * probe. The restore then fails as "could not be reached": the saved
   * session is kept, never ended. Nothing else is cancelled.
   */
  cancelRestore(walletId?: string): void {
    const operation = this.operation;
    if (!operation?.restoreOf) return;
    // A click on the wallet being restored takes over its source: the
    // abandoned probe must not tear it down under the new login window.
    operation.sourceTaken = operation.restoreOf === walletId;
    operation.abort.abort();
    this.operation = null;
  }

  assertAvailable(): void {
    if (this.disposed) throw disconnected();
    if (this.busy) throw new Error('A native wallet operation is already in progress');
  }

  /**
   * Whether `connect(id)` can reach the vendor without any await. False after
   * the official client was released; a later `prepare` makes it true again.
   */
  isPrepared(id: string): boolean {
    return !this.disposed && this.client !== null && this.registered.has(id);
  }

  /**
   * Whether the official client's page-global hint names `id`. Read only, to
   * accept sessions saved before PartyLayer marked native connections itself.
   * The only write is in {@link disconnect}, which clears a hint naming the
   * wallet the user disconnected.
   */
  legacyHintNames(id: string): boolean {
    try {
      const raw = globalThis.localStorage?.getItem(DISCOVERY_HINT_KEY);
      return !!raw && (JSON.parse(raw) as { providerId?: unknown } | null)?.providerId === id;
    } catch {
      return false;
    }
  }

  private active(): ActiveNative | null {
    if (!this.client) return null;
    const session = (this.client.getActiveSession() as ActiveNative | null) ?? this.restored;
    return session && !this.ended.has(session) ? session : null;
  }

  /** Drop the official client. The next `prepare` rebuilds it. */
  private resetClient(): void {
    this.client?.destroy();
    this.client = null;
    this.initialization = null;
    this.registered = new Set();
    this.restored = null;
  }

  /**
   * End a connection that a newer one replaced: ask its wallet to disconnect
   * (bounded, never awaited by the caller) and then release its transport.
   * Never touches the official client's shared storage hint.
   */
  private retire(session: ActiveNative): void {
    const raw = this.rawProviders.get(session.provider);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SILENT_PROBE_TIMEOUT_MS);
    });
    void Promise.race([
      Promise.resolve().then(() => raw?.request({ method: 'disconnect' })),
      bound,
    ])
      .catch(() => {
        /* Best effort: the replacement connection is already live. */
      })
      .finally(() => {
        clearTimeout(timer);
        // Only the retired wallet: its stored session must not outlive the
        // switch and cost its next connect.
        releaseSource(this.sources.get(session.adapter));
        teardown(session.adapter);
      });
  }

  /** Run during picker preparation, never between a click and provider.connect. */
  async prepare(id: string, source: OfficialProviderAdapter, network: NetworkId): Promise<void> {
    if (this.disposed) throw disconnected();
    this.registrations.set(id, { id, source, network });
    if (!this.initialization) {
      const initialization = (async () => {
        const { DiscoveryClient } = await import('@canton-network/core-wallet-discovery');
        const client = await DiscoveryClient.create({ adapters: [] });
        if (this.disposed) {
          client.destroy();
          return;
        }
        this.client = client;
      })();
      this.initialization = initialization;
      // A failed load (a chunk that could not be fetched while offline, a
      // create() that rejected once) must not stick: forget it so the next
      // prepare or connect loads the discovery client again.
      initialization.catch(() => {
        if (this.initialization === initialization) this.initialization = null;
      });
    }
    await this.initialization;
    if (this.disposed || !this.client) throw disconnected();
    for (const registration of this.registrations.values()) {
      this.client.registerAdapter(this.wrap(registration));
      this.registered.add(registration.id);
    }
  }

  private wrap(registration: Registration): ProviderAdapter {
    const source = registration.source;
    const wrapped: ProviderAdapter = {
      providerId: registration.id,
      name: source.name,
      type:
        source.type === 'desktop' || source.type === 'mobile' || source.type === 'remote'
          ? source.type
          : 'browser',
      icon: source.icon,
      getInfo: () => ({
        providerId: registration.id,
        name: source.name,
        type: 'browser',
        icon: source.icon,
      }),
      detect: () => source.detect(),
      provider: () => this.guard(source.provider() as CIP0103Provider, registration),
      teardown: () => teardown(source),
      restore: async () => {
        const operation = this.operation;
        if (!operation) throw disconnected();
        // A provider without restore can still prove an existing injected session
        // silently. Never send connect() from restoration.
        try {
          const raw = source.restore
            ? await abortable(source.restore(), operation.abort.signal)
            : source.provider();
          if (!raw) return null;
          const provider = raw as CIP0103Provider;
          operation.identity = await readIdentity(provider, registration, operation.abort.signal);
          return this.guard(provider, registration) as ReturnType<ProviderAdapter['provider']>;
        } catch (error) {
          if (!operation.sourceTaken) teardown(source);
          throw error;
        }
      },
    };
    this.sources.set(wrapped, source);
    return wrapped;
  }

  private guard(
    raw: CIP0103Provider,
    registration: Registration
  ): ReturnType<ProviderAdapter['provider']> {
    const isActive = () => this.active()?.provider === provider;
    const provider: CIP0103Provider = {
      request: async <T>(args: Parameters<CIP0103Provider['request']>[0]): Promise<T> => {
        if (this.disposed) throw disconnected();
        if (args.method !== 'connect') {
          if (!isActive()) throw disconnected();
          if (!this.projection && args.method !== 'disconnect') throw disconnected();
          if (
            this.identityRefreshing &&
            ![
              'status',
              'getPrimaryAccount',
              'listAccounts',
              'getActiveNetwork',
              'isConnected',
            ].includes(args.method)
          ) {
            throw new Error('Native wallet identity is being refreshed');
          }
          let result: T;
          try {
            result = await (args.method === 'disconnect' && this.operation
              ? abortable(raw.request<T>(args), this.operation.abort.signal)
              : raw.request<T>(args));
          } catch (error) {
            // Authorization of a ledger/signing method can be narrower than the
            // connection. Only identity-probe refusals or global disconnection
            // retire the session; a rejected write is never replayed.
            if (isActive() && ((IDENTITY_METHODS.includes(args.method) && hasErrorCode(error, IDENTITY_LOSS_CODES)) ||
              hasErrorCode(error, [4900]))) this.invalidate(registration.id);
            throw error;
          }
          if (isActive() && args.method === 'status' && explicitlyDisconnected(result)) {
            this.invalidate(registration.id);
          }
          return result;
        }
        const operation = this.operation;
        if (!operation || operation.abort.signal.aborted) throw disconnected();
        // raw.request is invoked before the first await: hosted wallet popups
        // retain the explicit click's user activation. The windows it opens are
        // recorded so an attempt that ends without a connection can close them.
        const { value: request, opened } = captureWindowOpen(() => raw.request<T>(args));
        try {
          const response = await abortable(request, operation.abort.signal);
          assertConnectionAccepted(response);
          operation.identity = await readIdentity(raw, registration, operation.abort.signal);
          return response;
        } catch (error) {
          // Cancelled, timed out, refused or failed: a window left open could
          // still approve a connection the dApp has given up on. A vendor's own
          // teardown does not always close it.
          closeWindows(opened.windows);
          throw error;
        }
      },
      on: (event, listener) => {
        raw.on(event, listener);
        return provider;
      },
      emit: (event, ...args) => raw.emit(event, ...args),
      removeListener: (event, listener) => {
        raw.removeListener(event, listener);
        return provider;
      },
    };
    this.rawProviders.set(provider, raw);
    return provider as ReturnType<ProviderAdapter['provider']>;
  }

  /**
   * No await precedes the official client's connect call.
   *
   * Switching wallets keeps the current connection alive until the new one is
   * established: the official client replaces its session only on success, so
   * a refused or dismissed switch leaves the previous wallet connected. Only
   * then is the previous wallet disconnected (without awaiting it). The one
   * exception is reconnecting the wallet that is already connected: its vendor
   * provider must start fresh, so the old connection is released at the click.
   */
  connect(id: string, signal?: AbortSignal): Promise<NativeIdentity> {
    this.assertAvailable();
    if (!this.client || !this.registrations.has(id))
      return Promise.reject(new Error('Native wallet was not prepared'));
    const operation: Operation = { abort: new AbortController(), id };
    this.operation = operation;
    const previous = this.active();
    const previousId = this.projection?.id;
    const replaceNow = previous !== null && previous.providerId === id;
    if (replaceNow) {
      this.detach();
      this.projection = null;
      this.restored = null;
      teardown(previous.adapter);
      if (previousId) this.changed(previousId, null);
    }
    const abort = () => {
      operation.abort.abort();
      // The guard refuses this attempt's handshake from now on, so the owner is
      // free at once: a newer click can reach its own wallet inside its
      // gesture instead of waiting for this attempt to unwind.
      if (this.operation === operation) this.operation = null;
    };
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const task = (async () => {
      try {
        await this.client!.connect(id);
        if (operation.abort.signal.aborted || this.disposed || !operation.identity)
          throw disconnected();
        if (previous && !replaceNow) {
          this.detach();
          this.projection = null;
          this.restored = null;
          this.retire(previous);
          if (previousId) this.changed(previousId, null, 'switched');
        }
        this.projection = { id, identity: operation.identity };
        this.attach(id);
        return operation.identity;
      } catch (error) {
        // An attempt aborted while a newer one already started: the newer one
        // owns the official client and the previous session now. Only this
        // attempt's own transport is released, unless the newer attempt reuses it.
        const newer = this.operation !== null && this.operation !== operation ? this.operation : null;
        if (newer) {
          if (newer.id !== id) teardown(this.registrations.get(id)?.source);
          throw error;
        }
        const committed = this.client?.getActiveSession() as ActiveNative | null | undefined;
        const kept = !replaceNow && previous !== null && !this.disposed && this.active() === previous;
        if (!kept) {
          if (previous && !replaceNow) {
            // The official client committed the new wallet before the attempt
            // was abandoned, so the previous connection is gone as well.
            this.detach();
            this.projection = null;
            teardown(previous.adapter);
            if (previousId) this.changed(previousId, null);
          }
          if (committed) {
            // Public destroy clears the official in-memory owner. A later prepare
            // rebuilds it; no private fields or localStorage keys are modified.
            this.resetClient();
          } else {
            this.restored = null;
          }
        }
        teardown(this.registrations.get(id)?.source);
        throw error;
      } finally {
        signal?.removeEventListener('abort', abort);
        if (this.operation === operation) this.operation = null;
      }
    })();
    this.pending = task;
    void task.then(
      () => {
        if (this.pending === task) this.pending = null;
      },
      () => {
        if (this.pending === task) this.pending = null;
      }
    );
    return task;
  }

  /**
   * Restore the wallet PartyLayer saved, through that wallet's own silent
   * restore. The official client's page-global `splice_discovery_client_session`
   * hint is neither read nor cleared: a second DiscoveryClient on the page (for
   * example a direct @canton-network/dapp-sdk client) writes the same key.
   */
  async restore(expected?: {
    id: string;
    partyId: string;
    network: NetworkId;
  }): Promise<{ id: string; identity: NativeIdentity } | null> {
    if (!this.client || this.projection || this.busy || this.disposed) return this.getSession();
    const registration = expected && this.registrations.get(expected.id);
    if (!registration) return null;
    registration.expected = expected;
    const operation: Operation = { abort: new AbortController(), restoreOf: registration.id };
    this.operation = operation;
    const timeout = setTimeout(() => operation.abort.abort(), SILENT_PROBE_TIMEOUT_MS);
    const adapter = this.wrap(registration);
    const task = (async () => {
      try {
        let provider: ActiveNative['provider'] | null = null;
        try {
          provider = (await adapter.restore?.()) ?? null;
        } catch (error) {
          // Only the wallet's own "this session is over" ends the saved session.
          // A wallet that did not answer in time, or could not be reached, is
          // reported as a failure so the caller keeps the session for later.
          if (!operation.abort.signal.aborted && restoreFailureEndsSession(error)) return null;
          throw error;
        }
        if (!provider) return null;
        if (!operation.identity || operation.abort.signal.aborted || this.disposed || !this.client ||
            this.client.getActiveSession()) {
          if (!operation.sourceTaken) teardown(registration.source);
          if (operation.abort.signal.aborted && !this.disposed) throw disconnected();
          return null;
        }
        this.restored = { providerId: registration.id, adapter, provider };
        this.projection = { id: registration.id, identity: operation.identity };
        this.attach(registration.id);
        return this.getSession();
      } finally {
        clearTimeout(timeout);
        delete registration.expected;
        if (this.operation === operation) this.operation = null;
      }
    })();
    this.pending = task;
    try {
      return await task;
    } finally {
      if (this.pending === task) this.pending = null;
    }
  }

  /**
   * The disconnected `statusChanged` payload with which the wallet itself
   * ended the last session, once. The provider facade reports it to the
   * application instead of a status of its own, as the reference SDK forwards
   * the wallet's payload. Null when the session ended any other way.
   */
  takeEndedStatus(): unknown {
    const status = this.endedStatus;
    this.endedStatus = null;
    return status;
  }

  getSession(): { id: string; identity: NativeIdentity } | null {
    if (this.disposed || !this.active() || !this.projection) return null;
    return this.projection;
  }

  getProvider(id?: string): CIP0103Provider {
    if (!this.getSession() || (id && this.projection?.id !== id)) throw disconnected();
    return this.active()!.provider as CIP0103Provider;
  }

  /** A bare signature must not be attributed to an old, eventless primary party. */
  async validateIdentity(id: string, partyId: string, network: NetworkId): Promise<void> {
    const provider = this.getProvider(id);
    const revision = ++this.refreshRevision;
    this.identityRefreshing = true;
    let verified = false;
    try {
      const identity = await this.probe(provider, this.registrations.get(id)!);
      if (revision !== this.refreshRevision || this.getProvider(id) !== provider)
        throw disconnected();
      verified = true;
      this.projection = { id, identity };
      if (
        identity.account.partyId !== partyId ||
        detectNetworkMismatch(network, identity.network)
      ) {
        this.changed(id, identity);
        throw new Error('Wallet identity changed during message signing');
      }
    } catch (error) {
      if (!verified && revision === this.refreshRevision) this.invalidate(id);
      throw error;
    } finally {
      if (revision === this.refreshRevision) this.identityRefreshing = false;
    }
  }

  private async probe(
    provider: CIP0103Provider,
    registration: Registration
  ): Promise<NativeIdentity> {
    const abort = new AbortController();
    this.probes.add(abort);
    const timeout = setTimeout(() => abort.abort(), SILENT_PROBE_TIMEOUT_MS);
    try {
      return await readIdentity(provider, registration, abort.signal);
    } finally {
      clearTimeout(timeout);
      this.probes.delete(abort);
    }
  }

  private detach(): void {
    ++this.refreshRevision;
    this.identityRefreshing = false;
    for (const probe of this.probes) probe.abort();
    this.probes.clear();
    this.unsubscribers.splice(0).forEach((unsubscribe) => {
      try {
        unsubscribe();
      } catch {
        /* Continue cleanup. */
      }
    });
  }

  private attach(id: string): void {
    const provider = this.getProvider(id);
    this.endedStatus = null;
    // The session user the wallet's status events last named.
    let eventUser: string | undefined;
    const update = (payload: unknown, event: string) => {
      if (this.active()?.provider !== provider || this.projection?.id !== id) return;
      if (explicitlyDisconnected(payload) || (Array.isArray(payload) && payload.length === 0)) {
        // The wallet's own words for the end, reported to the application as
        // the reference dApp SDK reports them (see takeEndedStatus).
        if (event === 'statusChanged') this.endedStatus = payload;
        this.invalidate(id);
        return;
      }
      if (event === 'statusChanged') {
        const changes = statusChangesIdentity(payload, this.projection.identity, eventUser);
        const userId = (payload as { session?: { userId?: unknown } | null } | null)?.session?.userId;
        if (typeof userId === 'string') eventUser = userId;
        if (!changes) return;
      }
      const revision = ++this.refreshRevision;
      this.identityRefreshing = true;
      const registration = this.registrations.get(id)!;
      void this.probe(provider, registration).then(
        (identity) => {
          if (revision !== this.refreshRevision || this.projection?.id !== id || this.disposed)
            return;
          this.identityRefreshing = false;
          this.projection = { id, identity };
          this.changed(id, identity);
        },
        () => {
          if (revision === this.refreshRevision) this.invalidate(id);
        }
      );
    };
    for (const event of ['accountsChanged', 'statusChanged']) {
      const listener = (payload: unknown) => update(payload, event);
      provider.on(event, listener);
      this.unsubscribers.push(() => provider.removeListener(event, listener));
    }
  }

  private invalidate(id: string): void {
    if (this.projection?.id !== id) return;
    this.detach();
    this.projection = null;
    const active = this.active();
    teardown(active?.adapter);
    // A connect to another wallet is using the official client right now; it
    // replaces this session when it succeeds, so only mark this one ended.
    if (active && this.operation?.id && this.operation.id !== id) this.ended.add(active);
    else this.resetClient();
    this.changed(id, null);
  }

  /**
   * End the native connection after the application switched to a proprietary
   * integration that is already connected: the wallet is asked to disconnect
   * in the background and its transport is released.
   */
  release(): void {
    this.assertAvailable();
    const id = this.projection?.id;
    const active = this.active();
    this.detach();
    this.projection = null;
    this.resetClient();
    if (active) this.retire(active);
    if (id) this.changed(id, null, 'switched');
  }

  /**
   * End the native connection in this tab only, because another tab of the
   * origin replaced or ended the session. The wallet is NOT asked to
   * disconnect (the other tab may be using that wallet connection) and its
   * stored session is kept; only this tab's listeners and transport go, so a
   * restore of the other tab's wallet can start fresh. Nothing is reported:
   * the caller already ended its session.
   */
  endLocally(): void {
    if (this.disposed || !this.projection) return;
    const active = this.active();
    this.detach();
    this.projection = null;
    teardown(active?.adapter);
    this.resetClient();
  }

  /**
   * Disconnect through the connected wallet's own provider. The official
   * client's `disconnect()` is not used: it clears the page-global session hint
   * even when another DiscoveryClient on the page wrote it.
   *
   * The hint is cleared here only when it names the wallet being disconnected.
   * The official client's `connect()` wrote it for that wallet, and the
   * reference SDK removes it when its user disconnects
   * (@canton-network/core-wallet-discovery 1.21.1 `endSession`). Leaving it would
   * let any DiscoveryClient on the page restore, on the next load, the wallet
   * the user just disconnected. A hint naming another wallet belongs to someone
   * else and is left alone, as everywhere else in this class.
   *
   * The connection always ends locally. When the wallet's revoke call fails the
   * adapter's optional `release()` runs too, and the failure is rethrown for the
   * caller to report; it is not a reason to keep the session.
   */
  disconnect(): Promise<void> {
    if (this.closing) return this.closing;
    this.operation?.abort.abort();
    const task = (async () => {
      await this.pending?.catch(() => {});
      this.detach();
      const id = this.projection?.id;
      this.projection = null;
      const active = this.active();
      const operation: Operation = { abort: new AbortController() };
      this.operation = operation;
      const timeout = setTimeout(() => operation.abort.abort(), SILENT_PROBE_TIMEOUT_MS);
      try {
        if (active) await active.provider.request({ method: 'disconnect' });
      } catch (error) {
        // The wallet could not revoke its session (expired token, unreachable
        // gateway, a hanging call). The connection ends here regardless, so let
        // the wallet drop what it stored as well, as a retired wallet does.
        if (active) releaseSource(this.sources.get(active.adapter));
        throw error;
      } finally {
        clearTimeout(timeout);
        if (active) {
          teardown(active.adapter);
          this.resetClient();
        }
        if (id) clearOwnHint(id);
        this.operation = null;
        if (id) this.changed(id, null);
      }
    })();
    this.closing = task;
    void task.then(
      () => {
        if (this.closing === task) this.closing = null;
      },
      () => {
        if (this.closing === task) this.closing = null;
      }
    );
    return task;
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.operation?.abort.abort();
    this.detach();
    this.projection = null;
    const active = this.active();
    teardown(active?.adapter);
    if (!active && this.operation?.id)
      teardown(this.registrations.get(this.operation.id)?.source);
    this.resetClient();
  }
}

export { nativeOwnerBindings, nativeAdapterCopies } from './native-owner-bindings';
