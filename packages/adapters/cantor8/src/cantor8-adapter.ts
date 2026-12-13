/**
 * Cantor8 (C8) Wallet Adapter
 *
 * Wraps the wallet's OWN SDK, `@cantor8/wallet-connect-sdk` (`C8WalletProvider`),
 * which opens a popup to the hosted Cantor8 wallet and speaks its own popup +
 * `postMessage` protocol.
 *
 * The official SDK uses its own provider and `c8#provider_discovery` event.
 * PartyLayer integrates that provider through this compatibility adapter.
 *
 * What maps to a real SDK method, and what does not:
 * - `connect`  → `C8WalletProvider.connect()` + `getAccounts()` for the party.
 *   An expired or refused stored login is not reused; a closed wallet window
 *   ends the call as USER_REJECTED, a refused one as POPUP_BLOCKED.
 * - `restore` → the SDK's stored login, re-checked with the wallet backend.
 * - `disconnect` → `C8WalletProvider.disconnect()`, and the stored login is removed.
 * - `submitTransaction` → `signAndExecute()` (the SDK fuses sign + execute).
 *   A wallet window closed before it answers ends the call as
 *   SUBMISSION_OUTCOME_UNKNOWN.
 * - tx status → the SDK's `txChanged` event, surfaced as the `events` capability
 *   via `on('txStatus')`, keyed by command id.
 * - session end → the SDK's `disconnected` event (stored login expired, or the
 *   wallet's own disconnect), surfaced as `on('sessionExpired')`.
 * - `signMessage` → `C8WalletProvider.signMessage()` for the connected party. A
 *   wallet window closed before it answers ends the call as USER_REJECTED.
 * - The SDK's networks are `devnet` and `mainnet` only.
 *
 * Reference: `@cantor8/wallet-connect-sdk` (npm, 0.9.0).
 */

import type {
  WalletAdapter,
  AdapterContext,
  AdapterDetectResult,
  AdapterConnectResult,
  AdapterEventName,
  SignMessageParams,
  SubmitTransactionParams,
  Session,
  PersistedSession,
  SignedMessage,
  TxReceipt,
} from '@partylayer/core';
import {
  toWalletId,
  toPartyId,
  toSignature,
  PartyLayerError,
  PopupBlockedError,
  SubmissionOutcomeUnknownError,
  UserRejectedError,
  isCantonUpdateId,
  mapUnknownErrorToPartyLayerError,
  type CapabilityKey,
} from '@partylayer/core';

/**
 * The Cantor8 SDK reports a window the browser refused to open as an
 * initialization failure ("browser blocked the popup window"). Name it: it is
 * neither a user rejection nor a transport failure, and a new click may retry.
 */
function namePopupBlocked(error: unknown, walletId: string, operation: string): unknown {
  const value = error as { code?: unknown; message?: unknown } | null;
  if (value?.code === 'POPUP_BLOCKED' || (typeof value?.message === 'string' && /blocked the popup/i.test(value.message))) {
    return new PopupBlockedError(operation, { walletId });
  }
  // The SDK rejects with "Popup closed before handshake" when the user closes
  // the wallet window before it loads: the user walked away, not a transport fault.
  if (typeof value?.message === 'string' && /popup closed/i.test(value.message)) {
    return new UserRejectedError(operation, { walletId, reason: 'wallet window closed' });
  }
  return error;
}

/** The SDK's stored login (`c8-session` in localStorage). */
const C8_SESSION_KEY = 'c8-session';

interface StoredC8Login {
  partyId?: string;
  hasToken: boolean;
  expired: boolean;
}

/** Read the SDK's stored login. Null when there is none or it cannot be read. */
function readStoredLogin(): StoredC8Login | null {
  try {
    const raw = window.localStorage.getItem(C8_SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { accounts?: Array<{ partyId?: unknown; authToken?: unknown }>; expireAt?: unknown } | null;
    const first = Array.isArray(value?.accounts) ? value!.accounts[0] : undefined;
    return {
      ...(typeof first?.partyId === 'string' ? { partyId: first.partyId } : {}),
      hasToken: typeof first?.authToken === 'string' && first.authToken.length > 0,
      expired: typeof value?.expireAt === 'number' && value.expireAt <= Date.now(),
    };
  } catch {
    return null;
  }
}

function removeStoredLogin(): void {
  try {
    window.localStorage.removeItem(C8_SESSION_KEY);
  } catch {
    /* storage unavailable: nothing stored to remove */
  }
}

/** How long a closed wallet window may still deliver an answer already in flight. */
const CLOSED_WINDOW_GRACE_MS = 500;
const WINDOW_POLL_MS = 300;
/** Longest wait for the SDK to drop a call whose window was refused (its loop ticks every 300 ms). */
const BLOCKED_SETTLE_MS = 1_000;
/** Ledger pages read when looking for a confirmed transfer's update id. */
const LEDGER_LOOKUP_PAGES = 4;
const LEDGER_LOOKUP_PAGE_SIZE = 500;
/** Submissions remembered for correlating the SDK's status events. */
const MAX_TRACKED_SUBMISSIONS = 256;

interface TrackedSubmission {
  partyId: string;
  /** Ledger head read just after the wallet window opened; the commit lies after it. */
  head: Promise<number | undefined>;
}

// Lazy, SSR-safe access to the wallet's own SDK: the provider touches `window`
// (it opens a popup), so the import is deferred to first use, mirroring the
// Console adapter. `@cantor8/wallet-connect-sdk` has zero dependencies.
type C8Module = typeof import('@cantor8/wallet-connect-sdk');
type C8WalletProviderInstance = InstanceType<C8Module['C8WalletProvider']>;

let c8ModulePromise: Promise<C8Module> | null = null;
function loadC8(): Promise<C8Module> {
  if (!c8ModulePromise) {
    c8ModulePromise = import('@cantor8/wallet-connect-sdk');
  }
  return c8ModulePromise;
}

/** The only networks the Cantor8 SDK constructor accepts. */
type C8Network = 'devnet' | 'mainnet';

/**
 * The shape `submitTransaction` expects in `params.signedTx`: the Cantor8 SDK's
 * `signAndExecute` input. The caller owns this shape (passthrough).
 */
export interface Cantor8SubmitPayload {
  note?: string;
  partyId: string;
  commandId: string;
  commandsJson: string;
  disclosedContracts?: string;
}

/** Tear an SDK provider down: rejects its pending calls, closes its window, drops its login. */
async function teardown(provider: C8WalletProviderInstance): Promise<void> {
  try {
    await provider.disconnect();
  } catch {
    /* already gone */
  }
}

/**
 * Call `start`, seeing the window the SDK opens inside it. The SDK opens its
 * window synchronously within the call, so the window it gets is observed here
 * without reading SDK internals. A window the browser refused is handed to the
 * SDK as a stand-in that reports closed right after the call: the SDK then fails
 * the call cleanly ("Popup closed before handshake") instead of throwing on its
 * own null check and leaving a rejection unhandled.
 */
function openThrough<T>(start: () => Promise<T>): { pending: Promise<T>; blocked: boolean; win: Window | null } {
  const seen: { opened: boolean; win: Window | null } = { opened: false, win: null };
  let standIn: { closed: boolean } | undefined;
  const open = window.open;
  const wrapper = function (...args: Parameters<typeof window.open>) {
    const win = open.apply(window, args);
    seen.opened = true;
    seen.win = win;
    if (win) return win;
    standIn = { closed: false };
    return Object.assign(standIn, {
      close() {
        standIn!.closed = true;
      },
      focus() {},
      postMessage() {},
    }) as unknown as Window;
  } as typeof window.open;
  // Swap the property, not just its value: restoring the exact descriptor leaves
  // the page's own window.open (or another library's wrapper) as it was.
  const own = Object.getOwnPropertyDescriptor(window, 'open');
  let swapped = false;
  try {
    Object.defineProperty(window, 'open', { value: wrapper, configurable: true, writable: true });
    swapped = true;
  } catch {
    /* not replaceable here: the call still runs, unobserved */
  }
  let pending: Promise<T>;
  try {
    pending = start();
  } finally {
    if (swapped) {
      if (own) Object.defineProperty(window, 'open', own);
      else delete (window as { open?: unknown }).open;
    }
  }
  if (standIn) standIn.closed = true;
  return { pending, blocked: seen.opened && !seen.win, win: seen.win };
}

/**
 * Wait (bounded) for the SDK to fail a call whose window was refused. Its
 * handshake loop notices the closed stand-in on its next tick; until then the
 * request is still queued, and a window opened by a new call in the meantime
 * would deliver it.
 */
async function settleBlocked(pending: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    pending.then(() => undefined, () => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, BLOCKED_SETTLE_MS);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Settle with `pending`, or end it when the wallet window closes or `signal`
 * aborts. The SDK never watches its window once the handshake is done (its
 * close watcher is never started, and a request to a closed window is dropped
 * without an error), so without this a closed window leaves the call pending
 * forever. A closed window gets a short grace period: an answer the wallet sent
 * just before closing may still be queued. `onGiveUp` runs before the call
 * rejects with the error.
 */
function untilWindowCloses<T>(
  pending: Promise<T>,
  win: Window | null | undefined,
  closed: () => Error,
  opts: { signal?: AbortSignal; aborted?: () => Error; onGiveUp?: () => Promise<void> } = {},
): Promise<T> {
  const { signal } = opts;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      if (poll !== undefined) clearInterval(poll);
      if (grace !== undefined) clearTimeout(grace);
      signal?.removeEventListener('abort', onAbort);
      outcome();
    };
    const giveUp = (error: Error) => {
      pending.catch(() => {
        /* superseded by `error` */
      });
      finish(() => {
        void (opts.onGiveUp?.() ?? Promise.resolve()).finally(() => reject(error));
      });
    };
    const onAbort = () => giveUp(opts.aborted?.() ?? closed());
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.then((value) => finish(() => resolve(value)), (error: unknown) => finish(() => reject(error)));
    if (win) {
      poll = setInterval(() => {
        if (!win.closed || grace !== undefined) return;
        grace = setTimeout(() => giveUp(closed()), CLOSED_WINDOW_GRACE_MS);
      }, WINDOW_POLL_MS);
    }
  });
}

/**
 * Cantor8 adapter configuration.
 */
export interface Cantor8AdapterConfig {
  /** dApp URL passed to the Cantor8 SDK popup handshake. Defaults to `ctx.origin`. */
  dappUrl?: string;
}

/**
 * Cantor8 Wallet Adapter.
 */
export class Cantor8Adapter implements WalletAdapter {
  readonly walletId = toWalletId('cantor8');
  readonly name = 'Cantor8';

  private readonly config: Cantor8AdapterConfig;
  private provider: C8WalletProviderInstance | null = null;
  private providerOff: (() => void) | null = null;
  private readonly txHandlers = new Set<(payload: unknown) => void>();
  private readonly submissions = new Map<string, TrackedSubmission>();
  private readonly expiryHandlers = new Set<(payload: unknown) => void>();
  /**
   * The wallet window the SDK last opened. The SDK reuses an open window for
   * the next request without calling `window.open`, so a call may not see it.
   */
  private walletWindow: Window | null = null;

  constructor(config: Cantor8AdapterConfig = {}) {
    this.config = config;
  }

  getCapabilities(): CapabilityKey[] {
    return ['connect', 'disconnect', 'restore', 'signMessage', 'submitTransaction', 'events', 'popup'];
  }

  /** The SDK supports devnet and mainnet only; anything else fails at connect. */
  private mapNetwork(network: string): C8Network {
    if (network === 'devnet') return 'devnet';
    if (network === 'mainnet') return 'mainnet';
    throw new Error(
      `Cantor8 does not support the "${network}" network (supported: devnet, mainnet).`,
    );
  }

  /**
   * Cantor8 is a HOSTED POPUP wallet: connect() opens the wallet at
   * wallet.dev.digik.cantor8.tech (devnet) or wallet.cantor8.tech (mainnet)
   * through the SDK's C8WalletProvider. Nothing of Cantor8 runs in THIS page, so
   * there is nothing here to detect.
   *
   * The SDK's discovery protocol has two sides. `announceC8Provider(get)` is the
   * DISPATCH side, called by a wallet that lives in the page to advertise a
   * provider factory; `onC8ProviderDiscovered(cb)` is the SUBSCRIBE side, called
   * by a dApp to hear such an announcement. A hosted popup on another origin never
   * calls `announceC8Provider` in our page, so subscribing and waiting for the
   * `c8#provider_discovery` event can only ever time out. That is precisely what
   * the previous strategy did, and it reported Cantor8 permanently unavailable,
   * which hid it from the picker.
   *
   * The right model is the gateway contract the official ProviderAdapter path uses
   * (see GenericDiscoveryAdapter.detectInstalled): a gateway is reachable wherever
   * it can be opened, so detect reports available and the REAL availability check
   * happens at connect(), when the popup opens. Walley, a popup wallet on that
   * generic path, works in our demos for exactly this reason.
   *
   * This is the SECOND detection strategy to be wrong here, both from the same
   * root cause: inferring the wallet's shape without the wallet in hand. First a
   * user-agent sniff mislabeled this desktop popup as a mobile wallet; then the
   * announcement wait assumed an in-page announcer that a hosted popup never
   * provides. Do not reintroduce a probe that depends on something being in the
   * page. If a future in-page Cantor8 ever announces over `c8#provider_discovery`,
   * it may be adopted as a fast path, but it must NEVER be the condition for
   * availability.
   *
   * detect still LOADS the SDK (the pre-fix detect did too; only its announcement
   * wait was wrong). This is deliberate warming, not detection: a bespoke adapter
   * does not get the SDK's popup-safe fast-path (that is for GenericDiscoveryAdapter),
   * so connect() reaches window.open only after awaits. detect runs at picker
   * render, off the click gesture, so the dynamic import resolves before the user
   * clicks; connect()'s `await loadC8()` is then a resolved microtask instead of a
   * cold import that would defer window.open past the gesture and let the browser
   * block the popup.
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    if (typeof window === 'undefined') {
      return {
        installed: false,
        availability: { kind: 'unknown', reason: 'No browser environment' },
        reason: 'Browser environment required',
      };
    }
    // Warm the SDK module (see the warming note above). A load failure is not
    // fatal to availability; it surfaces at connect() where the real work happens.
    try {
      await loadC8();
    } catch {
      /* ignore; connect() surfaces a genuine SDK load failure */
    }
    // Cantor8 is a HOSTED web wallet, not an extension: connecting opens a tab
    // on cantor8.tech. Answering `installed: true` put a ready-looking tile in
    // the picker for software that was never on the machine.
    return {
      installed: false,
      availability: { kind: 'no-local-install' },
      reason: 'Opens cantor8.tech in a new tab — nothing is installed locally',
    };
  }

  /**
   * Connect through the wallet window.
   *
   * The SDK reuses its stored login (`c8-session`) without opening a window. An
   * expired stored login is removed first, and a stored login the wallet backend
   * no longer accepts is dropped and the window opened, so a connect never
   * silently resolves as an account the user cannot use.
   *
   * The SDK never watches the window once it has loaded, so closing it would
   * leave this call pending; the adapter watches it and rejects with
   * USER_REJECTED. `opts.signal` tears the window and transport down.
   */
  async connect(
    ctx: AdapterContext,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<AdapterConnectResult> {
    try {
      if (opts?.signal?.aborted) throw new UserRejectedError('connect', { walletId: String(this.walletId) });
      const { C8WalletProvider } = await loadC8();
      const network = this.mapNetwork(ctx.network);
      const create = () => new C8WalletProvider({
        dappName: ctx.appName,
        dappUrl: this.config.dappUrl ?? ctx.origin,
        network,
      });
      const stored = readStoredLogin();
      if (stored?.expired) await this.forgetLogin(create);
      const reusing = stored !== null && !stored.expired && stored.hasToken;

      this.releaseProvider();
      this.walletWindow = null;
      let attempt = await this.connectProvider(create(), opts?.signal);
      if (!attempt.partyId && reusing && attempt.loginDropped && !opts?.signal?.aborted) {
        // The wallet backend refused the stored login and the SDK dropped it:
        // ask the wallet instead, in its window.
        attempt = await this.connectProvider(create(), opts?.signal);
      }
      if (attempt.error !== undefined) throw attempt.error;
      const partyId = attempt.partyId;
      if (!partyId) throw new Error('Cantor8 returned no account after connect');
      return {
        partyId: toPartyId(partyId),
        session: {
          walletId: this.walletId,
          // Cantor8's connect carries no network → echo the requested one.
          network: ctx.network,
          createdAt: Date.now(),
        },
        capabilities: this.getCapabilities(),
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(namePopupBlocked(err, String(this.walletId), 'connect'), {
        walletId: this.walletId,
        phase: 'connect',
        transport: 'popup',
      });
    }
  }

  /**
   * Run the SDK connect on `provider` and read the connected party. The
   * provider is installed when it yields a party and torn down otherwise;
   * `loginDropped` says whether the SDK's stored login was gone before that.
   */
  private async connectProvider(
    provider: C8WalletProviderInstance,
    signal: AbortSignal | undefined,
  ): Promise<{ partyId?: string; error?: unknown; loginDropped: boolean }> {
    let outcome: { partyId?: string; error?: unknown };
    try {
      await this.watchWindow(provider, () => provider.connect(), signal);
      const { accounts } = await provider.getAccounts();
      outcome = { partyId: accounts?.[0]?.partyId || undefined };
    } catch (error) {
      outcome = { error };
    }
    if (outcome.partyId) {
      this.installProvider(provider);
      return { partyId: outcome.partyId, loginDropped: false };
    }
    const loginDropped = readStoredLogin() === null;
    await teardown(provider);
    return { ...outcome, loginDropped };
  }

  /**
   * Run the SDK connect and settle with it, but also settle when the wallet
   * window closes (USER_REJECTED) or `signal` aborts; either tears the provider
   * down, which closes the window and removes the transport's listeners.
   */
  private watchWindow(
    provider: C8WalletProviderInstance,
    start: () => Promise<void>,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const walletId = String(this.walletId);
    const { pending, blocked, win } = openThrough(start);
    if (blocked) {
      pending.catch(() => {
        /* superseded by POPUP_BLOCKED */
      });
      return Promise.reject(new PopupBlockedError('connect', { walletId }));
    }
    if (win) this.walletWindow = win;
    return untilWindowCloses(
      pending,
      win,
      () => new UserRejectedError('connect', { walletId, reason: 'wallet window closed' }),
      {
        signal,
        aborted: () => new UserRejectedError('connect', { walletId, reason: 'cancelled' }),
        // Tearing the provider down closes the window and removes the transport's listeners.
        onGiveUp: () => teardown(provider),
      },
    );
  }

  /** The window a request just opened, else the still-open window the SDK reuses. */
  private requestWindow(opened: Window | null): Window | null {
    if (opened) this.walletWindow = opened;
    const win = this.walletWindow;
    return win && !win.closed ? win : null;
  }

  /**
   * Remove the SDK's stored login, both in localStorage and in the SDK's
   * in-memory copy (loaded once per page), so its connect cannot reuse it.
   */
  private async forgetLogin(create: () => C8WalletProviderInstance): Promise<void> {
    // Remove the stored copy first: a provider built over a stored login starts
    // re-validating it in the background.
    removeStoredLogin();
    await teardown(create());
  }

  private installProvider(provider: C8WalletProviderInstance): void {
    this.releaseProvider();
    this.provider = provider;
    const offTx = provider.on('txChanged', (event) => {
      void this.forwardTxChanged(provider, event);
    });
    // The SDK reports the end of its session as `disconnected`: the stored
    // login's expiry ("authToken expired") or the wallet saying so. Our own
    // disconnect releases the provider (and this listener) first, so anything
    // heard here ended outside PartyLayer.
    const offEnded = provider.on('disconnected', (event) => {
      if (this.provider !== provider) return;
      this.releaseProvider();
      this.submissions.clear();
      this.walletWindow = null;
      const reason = typeof event?.reason === 'string' ? event.reason : undefined;
      for (const handler of [...this.expiryHandlers]) {
        try {
          handler({ walletId: String(this.walletId), ...(reason ? { reason } : {}) });
        } catch {
          /* a listener's failure is its own */
        }
      }
    });
    this.providerOff = () => {
      for (const off of [offTx, offEnded]) {
        try {
          off();
        } catch {
          /* ignore */
        }
      }
    };
  }

  private releaseProvider(): C8WalletProviderInstance | null {
    const provider = this.provider;
    this.providerOff?.();
    this.providerOff = null;
    this.provider = null;
    return provider;
  }

  /**
   * Restore after a reload: only when the SDK's stored login is for the saved
   * party, has not expired, and the wallet backend still accepts it. No window
   * opens. Anything else returns null, and a dead login is removed.
   */
  async restore(ctx: AdapterContext, persisted: PersistedSession): Promise<Session | null> {
    if (typeof window === 'undefined') return null;
    if (persisted.network !== ctx.network) return null;
    let network: C8Network;
    try {
      network = this.mapNetwork(persisted.network);
    } catch {
      return null;
    }
    const stored = readStoredLogin();
    if (!stored || !stored.hasToken || stored.partyId !== String(persisted.partyId)) return null;
    let provider: C8WalletProviderInstance | undefined;
    try {
      const { C8WalletProvider } = await loadC8();
      const create = () => new C8WalletProvider({
        dappName: ctx.appName,
        dappUrl: this.config.dappUrl ?? ctx.origin,
        network,
      });
      if (stored.expired) {
        await this.forgetLogin(create);
        return null;
      }
      provider = create();
      // getAccounts re-reads the account from the wallet backend with the stored
      // token; the SDK drops the login when the backend refuses it (401).
      const { accounts } = await provider.getAccounts();
      const live = readStoredLogin();
      if (accounts?.[0]?.partyId !== String(persisted.partyId) || !live || live.expired) {
        await teardown(provider);
        if (live?.expired) removeStoredLogin();
        return null;
      }
      this.walletWindow = null;
      this.installProvider(provider);
      return { ...persisted, walletId: this.walletId };
    } catch {
      if (provider) await teardown(provider);
      return null;
    }
  }

  /**
   * Disconnect, and remove the SDK's stored login. After a reload there may be
   * no provider in this page, but the login is still stored and would otherwise
   * be reused by the next connect.
   */
  async disconnect(ctx: AdapterContext, session: Session): Promise<void> {
    const provider = this.releaseProvider();
    this.submissions.clear();
    this.walletWindow = null;
    if (provider) {
      await teardown(provider);
      removeStoredLogin();
      return;
    }
    if (typeof window === 'undefined') return;
    removeStoredLogin();
    try {
      const { C8WalletProvider } = await loadC8();
      await teardown(new C8WalletProvider({
        dappName: ctx.appName,
        dappUrl: this.config.dappUrl ?? ctx.origin,
        network: this.mapNetwork(session.network ?? ctx.network),
      }));
    } catch {
      /* the stored login is already removed */
    }
  }

  /** Bind the direct SDK signature to the same connected account before and after approval. */
  async signMessage(
    _ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    try {
      const provider = this.provider;
      if (!provider) throw new PartyLayerError('Cantor8 wallet is disconnected', 'SESSION_EXPIRED');
      const assertAccount = async () => {
        const { accounts } = await provider.getAccounts();
        if (this.provider !== provider || accounts?.[0]?.partyId !== session.partyId) {
          throw new PartyLayerError('Cantor8 account has changed. Reconnect to sign.', 'SESSION_EXPIRED');
        }
      };

      await assertAccount();
      const signing = openThrough(() => provider.signMessage(params.message, session.partyId));
      if (signing.blocked) {
        await settleBlocked(signing.pending);
        throw new PopupBlockedError('signMessage', { walletId: String(this.walletId) });
      }
      // Closing the window ends the request: no signature was given.
      const signature = await untilWindowCloses(
        signing.pending,
        this.requestWindow(signing.win),
        () => new UserRejectedError('signMessage', { walletId: String(this.walletId), reason: 'wallet window closed' }),
      );
      await assertAccount();
      if (typeof signature !== 'string' || !signature.trim()) {
        throw new Error('Cantor8 returned an invalid message signature');
      }
      return {
        signature: toSignature(signature),
        partyId: session.partyId,
        message: params.message,
        nonce: params.nonce,
        domain: params.domain,
      };
    } catch (error) {
      throw mapUnknownErrorToPartyLayerError(namePopupBlocked(error, String(this.walletId), 'signMessage'), {
        walletId: this.walletId,
        phase: 'signMessage',
        transport: 'popup',
      });
    }
  }

  /**
   * Submit a transaction through the SDK's `signAndExecute` (sign + execute
   * fused; the wallet has no separate sign step). `params.signedTx` is passed
   * through: the caller owns its shape, which must be a {@link Cantor8SubmitPayload}.
   *
   * The SDK's `signAndExecute` resolves with no id; Cantor8 delivers the
   * on-ledger txId and status asynchronously via the `txChanged` event (surfaced
   * through `on('txStatus')`). The receipt is therefore keyed on the
   * caller-supplied `commandId`; the confirmed ledger id arrives on the event
   * stream. A live run against the real wallet is required to confirm
   * end-to-end execution.
   */
  async submitTransaction(
    _ctx: AdapterContext,
    _session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    try {
      const provider = this.provider;
      if (!provider) {
        throw new Error('Not connected to Cantor8');
      }
      const input = params.signedTx as Cantor8SubmitPayload;
      if (
        !input ||
        typeof input.commandId !== 'string' ||
        typeof input.commandsJson !== 'string' ||
        typeof input.partyId !== 'string'
      ) {
        throw new Error(
          'Cantor8 submitTransaction requires signedTx to be the SDK signAndExecute '
            + 'input { note?, partyId, commandId, commandsJson, disclosedContracts? }.',
        );
      }
      const executing = openThrough(() => provider.signAndExecute({
        note: input.note ?? '',
        partyId: input.partyId,
        commandId: input.commandId,
        commandsJson: input.commandsJson,
        disclosedContracts: input.disclosedContracts ?? '',
      }));
      if (executing.blocked) {
        // Nothing reached the wallet: the request is posted only after its window
        // loads. Wait until the SDK has dropped it, so a retry cannot revive it.
        await settleBlocked(executing.pending);
        throw new PopupBlockedError('submitTransaction', { walletId: String(this.walletId) });
      }
      this.trackSubmission(provider, input.commandId, input.partyId);
      // A window closed during a transaction proves nothing: the wallet may
      // already have signed and executed it.
      await untilWindowCloses(
        executing.pending,
        this.requestWindow(executing.win),
        () => new SubmissionOutcomeUnknownError(
          'Cantor8 window closed before answering; the transaction may have executed. Check the ledger before retrying.',
          { walletId: String(this.walletId), commandId: input.commandId },
        ),
      );
      // signAndExecute returns no ledger id; retain commandId only for correlation.
      // The status arrives via the txChanged event (see on()).
      return {
        submittedAt: Date.now(),
        commandId: input.commandId,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(namePopupBlocked(err, String(this.walletId), 'submitTransaction'), {
        walletId: this.walletId,
        phase: 'submitTransaction',
        transport: 'popup',
      });
    }
  }

  /**
   * Remember a submission so the SDK's status events for it can be resolved:
   * its party, and the ledger head just after the wallet window opened (the
   * commit can only come after it).
   */
  private trackSubmission(provider: C8WalletProviderInstance, commandId: string, partyId: string): void {
    const head = Promise.resolve()
      .then(() => provider.getLedgerUpdates({ partyId, limit: 1 }))
      .then((page) => {
        const offset = page?.bounds?.headOffset;
        return typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 ? offset : undefined;
      })
      .catch(() => undefined);
    this.submissions.delete(commandId);
    this.submissions.set(commandId, { partyId, head });
    if (this.submissions.size > MAX_TRACKED_SUBMISSIONS) {
      this.submissions.delete(this.submissions.keys().next().value as string);
    }
  }

  /**
   * Forward the wallet's transaction-status stream as the `txStatus` event.
   *
   * The SDK's `txChanged` carries `{ txId, status }` where `txId` is the
   * transfer's command id (the SDK reads `/api/transfer/status?command_id=…`
   * with it) and `status` is `pending`, `confirmed` or `failed`:
   * - `pending` is forwarded as `pending`.
   * - `confirmed` is the wallet backend's word, not a ledger update id. The
   *   adapter looks the command up in the party's ledger updates (Scanner) and
   *   reports `committed` with the update id it finds; otherwise `submitted`.
   * - `failed` is also what the SDK emits when the status endpoint answers 404,
   *   which only means "not indexed yet". It is forwarded only when a fresh
   *   status read says `failed`.
   * `sessionExpired` fires when the SDK ends its session on its own (the
   * stored login expired, or the wallet reported a disconnect).
   * Any other event name is a no-op. Returns an unsubscribe function.
   */
  on(event: AdapterEventName, handler: (payload: unknown) => void): () => void {
    const handlers = event === 'txStatus' ? this.txHandlers : event === 'sessionExpired' ? this.expiryHandlers : undefined;
    if (!handlers) {
      return () => {
        /* nothing subscribed */
      };
    }
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  }

  private emitTx(payload: Record<string, unknown>): void {
    for (const handler of [...this.txHandlers]) {
      try {
        handler(payload);
      } catch {
        /* a listener's failure is its own */
      }
    }
  }

  private async forwardTxChanged(
    provider: C8WalletProviderInstance,
    event: { txId?: unknown; status?: unknown },
  ): Promise<void> {
    const commandId = typeof event.txId === 'string' && event.txId ? event.txId : undefined;
    const walletStatus = typeof event.status === 'string' ? event.status : undefined;
    if (!commandId || !walletStatus) return;
    const tracked = this.submissions.get(commandId);
    const base = { txId: commandId, commandId, walletStatus };
    switch (walletStatus) {
      case 'pending':
        this.emitTx({ ...base, status: 'pending' });
        return;
      case 'confirmed': {
        const updateId = tracked ? await findUpdateId(provider, commandId, tracked) : undefined;
        this.emitTx(updateId ? { ...base, status: 'committed', updateId } : { ...base, status: 'submitted' });
        return;
      }
      case 'failed': {
        let failed = false;
        try {
          const check = await provider.checkTxStatusById({
            txId: commandId,
            ...(tracked ? { partyId: tracked.partyId } : {}),
          });
          failed = check?.status === 'failed';
        } catch {
          // Unreadable (including 404): not proof of failure. Say nothing.
        }
        if (failed) this.emitTx({ ...base, status: 'failed' });
        return;
      }
      default:
        return;
    }
  }
}

/**
 * Find the ledger update for `commandId` among the party's updates after the
 * head read at submission. Only a node naming this command id and carrying a
 * Canton update id counts. Bounded; undefined when not found.
 */
async function findUpdateId(
  provider: C8WalletProviderInstance,
  commandId: string,
  tracked: TrackedSubmission,
): Promise<string | undefined> {
  try {
    const head = await tracked.head;
    if (head === undefined) return undefined;
    let cursor = `${head}:-1`;
    for (let page = 0; page < LEDGER_LOOKUP_PAGES; page += 1) {
      const result = await provider.getLedgerUpdates({ partyId: tracked.partyId, cursor, limit: LEDGER_LOOKUP_PAGE_SIZE });
      const node = result?.nodes?.find((item) => item.commandId === commandId && isCantonUpdateId(item.updateId));
      if (node) return node.updateId;
      if (!result || result.complete || !result.nextCursor || result.nextCursor === cursor) return undefined;
      cursor = result.nextCursor;
    }
  } catch {
    /* Scanner unavailable: no proof */
  }
  return undefined;
}
