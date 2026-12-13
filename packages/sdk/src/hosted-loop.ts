/**
 * Loop on the generic discovery path: a hosted profile over the vendor's own
 * CIP-0103 provider (`loop.getCip103Provider()`, `@fivenorth/loop-sdk` 0.18).
 *
 * The generic bridge and the native owner do the rest (connect, restore,
 * events, submission outcomes, command-id memory). This file holds only what
 * is specific to the vendor SDK: one `loop.init` per page, keeping an approved
 * session on teardown, the reviewed wallet hosts, and the typed transfer, which
 * CIP-0103 has no method for.
 *
 * Loop approves over its own WebSocket and posts no window messages, so a
 * closed Loop window is never proof of anything: the factory says so as data
 * (`configureWindowRules(..., { closedWindow: false })`).
 */
import { RejectRequestError, loop } from '@fivenorth/loop-sdk';
import {
  CapabilityNotSupportedError,
  SubmissionOutcomeUnknownError,
  TransportError,
  UserRejectedError,
  detectNetworkMismatch,
  toTransferIntent,
  type NetworkId,
  type OfficialAdapterFactory,
  type OfficialProvider,
  type OfficialProviderAdapter,
  type TransferIntent,
} from '@partylayer/core';
import { configureWindowRules } from './hosted-window';

type LoopNetwork = 'devnet' | 'testnet' | 'mainnet';
type LoopInit = Parameters<typeof loop.init>[0];
/** The vendor's legacy Provider, handed to `onAccept`. */
type LegacyProvider = Parameters<NonNullable<LoopInit['onAccept']>>[0];

/**
 * The vendor's own primary wallet origin per network (`Connection`'s
 * constructor in `@fivenorth/loop-sdk` 0.18). The registry's `networkHosts`
 * for Loop must equal these; a test pins both against the vendor.
 */
export const LOOP_WALLET_HOSTS: Readonly<Record<LoopNetwork, string>> = {
  devnet: 'https://wallet.devnet.looptech.io',
  testnet: 'https://wallet.testnet.looptech.io',
  mainnet: 'https://wallet.looptech.io',
};

/** How long the wallet has to execute a transfer, as the vendor's own default. */
const TRANSFER_TIMEOUT_MS = 300_000;
/** A transfer without an `executeBefore` expires after a day, as the vendor's own default. */
const TRANSFER_EXPIRY_MS = 24 * 60 * 60 * 1000;

interface PageLoop {
  network: LoopNetwork;
  host: string;
  /** The vendor's current legacy Provider, needed only for the typed transfer. */
  legacy(): LegacyProvider | null;
}

/**
 * One `loop.init` per page and vendor singleton: a second init replaces the
 * vendor's connection but keeps its cached CIP-0103 provider, which then fails
 * with 4900. Keyed on a registered symbol so two copies of this module share
 * it. The deprecated `LoopAdapter` keeps its own page key; each side refuses to
 * initialize Loop when the other already has, instead of initializing twice.
 */
const PAGE_KEY = Symbol.for('@partylayer/loop-page@1');
const LEGACY_KEY = Symbol.for('@partylayer/adapter-loop/runtimes@1');
const RELOAD_NETWORK = 'Loop was initialized for another network. Reload the page before changing Loop networks.';
const LEGACY_OWNS_LOOP = 'Loop is in use on this page by the deprecated LoopAdapter; reload to switch.';

function pageMap<T>(key: symbol): WeakMap<object, T> | undefined {
  return (globalThis as unknown as Record<symbol, WeakMap<object, T> | undefined>)[key];
}

/** Accept short names, CAIP-2 ids and known aliases such as `canton:da-devnet`. */
export function loopNetworkOf(network: NetworkId | string): LoopNetwork | undefined {
  return (Object.keys(LOOP_WALLET_HOSTS) as LoopNetwork[]).find((value) => !detectNetworkMismatch(network, value));
}

function ensureInit(network: LoopNetwork, host: string, appName: string): PageLoop {
  const scope = globalThis as unknown as Record<symbol, WeakMap<object, PageLoop> | undefined>;
  const pages = (scope[PAGE_KEY] ??= new WeakMap());
  const page = pages.get(loop);
  if (page) {
    if (page.network !== network || page.host !== host) throw new Error(RELOAD_NETWORK);
    return page;
  }
  if (pageMap<unknown>(LEGACY_KEY)?.has(loop)) throw new Error(LEGACY_OWNS_LOOP);
  let current: LegacyProvider | null = null;
  const created: PageLoop = { network, host, legacy: () => current };
  // Claimed before init: the deprecated LoopAdapter checks this key.
  pages.set(loop, created);
  try {
    loop.init({
      appName, network, walletUrl: host,
      options: { openMode: 'popup', requestSigningMode: 'popup' },
      onAccept: (provider) => { current = provider; },
    });
  } catch (error) {
    pages.delete(loop);
    throw error;
  }
  return created;
}

/** Whether Loop holds an approved session in its own storage (`loop_connect`). */
function approvedSession(): boolean {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem('loop_connect');
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
    return !!saved && ['ticketId', 'sessionId', 'authToken', 'partyId'].every(
      (key) => typeof saved[key] === 'string' && (saved[key] as string).length > 0,
    );
  } catch {
    return false;
  }
}

/**
 * How a failed Loop transaction request is reported. Loop's CIP-0103 provider
 * (`@fivenorth/loop-sdk` 0.18.0) raises 4100 both before it sends anything and
 * after: a server-sent LOGGED_OUT / SESSION_EXPIRED / UNAUTHORIZED /
 * UNAUTHENTICATED answer to a pending request, its own `rejectPendingRequests`
 * when the session ends ("Wallet session ended", "Connect ticket is ...
 * Please reconnect."), or "Session changed during transaction". A 4100 reads as
 * a definite refusal, so after sending it would invite a resubmit of a command
 * that may commit.
 *
 * So for the transaction methods every 4100 is an unknown outcome (-32002),
 * except the messages Loop raises in its account step, before the request is
 * sent (dist/cip103/loop-adapter.js:61,83,86; dist/cip103/transactions.js:17,20;
 * the account bridge in dist/index.js:4508,4511). Those stay definite.
 */
const PRE_DISPATCH_4100 = new Set([
  'Disconnect in progress',
  'No authorized account',
  'Session changed during request',
  'Session changed during account verification',
  'Account identity changed; reconnect required',
  'Account is not allocated',
  'Transaction parties must match the authorized account',
]);
/**
 * -32002 answers Loop gives before sending (dist/cip103/transactions.js:11 and
 * dist/cip103/loop-adapter.js:27). Nothing was sent, so they are not unknown
 * outcomes: the command id stays free to end definitively.
 */
const PRE_DISPATCH_32002 = new Set([
  'Another transaction is awaiting completion',
  'Account metadata unavailable; the wallet backend requires CIP-0103 support', // full vendor message
]);
const TRANSACTION_METHODS = new Set(['prepareExecute', 'prepareExecuteAndWait']);
const wrapped = new WeakMap<object, OfficialProvider>();

/** Map a failed Loop transaction request by where it failed (see PRE_DISPATCH_4100). */
function loopTransactionError(error: unknown, commandId?: string): unknown {
  const e = error as { code?: unknown; message?: unknown } | null;
  const message = typeof e?.message === 'string' ? e.message : '';
  if (e?.code === -32002 && PRE_DISPATCH_32002.has(message)) {
    return new TransportError(`Loop did not send it: ${message}`, error,
      { walletId: 'loop', stage: 'prepare', submitted: false });
  }
  if (e?.code !== 4100 || PRE_DISPATCH_4100.has(message)) return error;
  return Object.assign(new Error(`Loop session ended after sending (${message})`), {
    code: -32002, data: { delivered: true, ...(commandId ? { commandId } : {}) }, cause: error,
  });
}

function withSentOutcomes(provider: OfficialProvider): OfficialProvider {
  let guarded = wrapped.get(provider);
  if (!guarded) {
    guarded = {
      request: (args: { method: string; params?: unknown }) => {
        // The vendor call starts synchronously, inside the caller's gesture.
        let response: Promise<unknown>;
        try { response = Promise.resolve(provider.request(args)); } catch (error) { return Promise.reject(error); }
        if (!TRANSACTION_METHODS.has(args?.method)) return response;
        return response.catch((error: unknown) => {
          const commandId = (args.params as { commandId?: unknown } | undefined)?.commandId;
          throw loopTransactionError(error, typeof commandId === 'string' ? commandId : undefined);
        });
      },
      on: (event, listener) => provider.on(event, listener),
      emit: (event, ...args) => provider.emit(event, ...args),
      removeListener: (event, listener) => provider.removeListener(event, listener),
    };
    wrapped.set(provider, guarded);
  }
  return guarded;
}

/** Codes Loop uses when it, or its server, ends the session (dist/index.js:2094-2099, :4725, :4831). */
const SESSION_ENDED_CODES = new Set(['SESSION_EXPIRED', 'LOGGED_OUT', 'UNAUTHORIZED', 'UNAUTHENTICATED']);

function logout(): void {
  try { loop.logout(); } catch { /* Local cleanup only. */ }
}

function newCommandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `partylayer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Loop carries one memo string; refuse any other metadata instead of dropping it. */
function memoOf(intent: TransferIntent): string | undefined {
  const keys = Object.keys(intent.meta ?? {});
  if (keys.length === 0) return undefined;
  if (keys.length === 1 && keys[0] === 'memo') return intent.meta!.memo;
  throw new CapabilityNotSupportedError('loop',
    `transfer meta other than "memo" (${keys.join(', ')})`);
}

function notSent(message: string, cause?: unknown): TransportError {
  return new TransportError(`Loop could not prepare the transfer: ${message}`, cause,
    { walletId: 'loop', stage: 'prepare', submitted: false, transactionStatus: 'failed' });
}

/**
 * The typed transfer, in the vendor's own two steps (`Provider.transfer`), run
 * separately so the outcome says which one failed:
 *
 * 1. `connection.prepareTransfer` builds the command on Loop's backend. A
 *    failure here sent nothing to the wallet.
 * 2. `submitCip103Transaction` sends it in wait mode with a fresh command id.
 *    The wallet's refusal before a `signed` frame is a refusal; a `failed`
 *    result is a ledger rejection (-32003); everything else, including a closed
 *    window or an ended session, may have committed and is an unknown outcome.
 *
 * Committed only with a Canton update id; the client enforces that.
 */
async function requestTransfer(
  page: PageLoop,
  intent: TransferIntent,
  context: { partyId: string },
): Promise<{ updateId?: string; commandId?: string; completionOffset?: number }> {
  const safe = toTransferIntent(intent);
  const memo = memoOf(safe);
  const provider = page.legacy();
  if (!provider || provider.party_id !== context.partyId) throw notSent('Loop has no session for this party');
  let prepared: Awaited<ReturnType<LegacyProvider['connection']['prepareTransfer']>>;
  try {
    prepared = await provider.connection.prepareTransfer(provider.getAuthToken(), {
      recipient: safe.receiver,
      amount: safe.amount,
      instrument: { instrument_id: safe.instrumentId.id, instrument_admin: safe.instrumentId.admin },
      requested_at: new Date().toISOString(),
      execute_before: safe.executeBefore ?? new Date(Date.now() + TRANSFER_EXPIRY_MS).toISOString(),
      ...(memo === undefined ? {} : { memo }),
    });
  } catch (error) {
    throw notSent(error instanceof Error ? error.message : String(error), error);
  }

  const commandId = newCommandId();
  let signed = false;
  let answer: unknown;
  try {
    answer = await provider.submitCip103Transaction({
      commands: prepared.commands,
      commandId,
      actAs: prepared.actAs,
      readAs: prepared.readAs,
      disclosedContracts: prepared.disclosedContracts,
      synchronizerId: prepared.synchronizerId,
      packageIdSelectionPreference: prepared.packageIdSelectionPreference,
    } as Parameters<LegacyProvider['submitCip103Transaction']>[0], (progress) => {
      const status = (progress as { status?: unknown } | null)?.status;
      if (status === 'signed') signed = true;
      return status === 'succeeded' || status === 'failed';
    }, TRANSFER_TIMEOUT_MS);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const message = error instanceof Error ? error.message : String(error);
    // The wallet's own `reject_request` before any `signed` frame. A session
    // that ends while the request is pending (Loop's SESSION_EXPIRED, or a
    // server-sent LOGGED_OUT / UNAUTHORIZED, which arrives as UnauthorizedError)
    // is no refusal: the wallet may hold the request then.
    if (!signed && error instanceof RejectRequestError && !SESSION_ENDED_CODES.has(String(code))) {
      throw new UserRejectedError('requestTransfer', {
        walletId: 'loop', commandId, submitted: false, transactionStatus: 'rejected', originalMessage: message,
      });
    }
    throw new SubmissionOutcomeUnknownError(
      `Loop transfer ${commandId} outcome unknown (${message}); confirm on the ledger, do not resubmit.`,
      { walletId: 'loop', commandId }, error,
    );
  }
  const result = (answer && typeof answer === 'object' ? answer : {}) as {
    command_id?: unknown; update_id?: unknown; update_data?: { offset?: unknown }; status?: unknown;
    error?: { error_message?: unknown };
  };
  const reported = typeof result.command_id === 'string' && result.command_id ? result.command_id : commandId;
  if (result.status === 'failed') {
    const reason = typeof result.error?.error_message === 'string' ? result.error.error_message : 'no reason given';
    // The command id goes in the message only. The generic bridge maps a hook's
    // -32003 without a command id on purpose: it cannot tell this profile from
    // any other wallet adapter, and a definite failure attributed by a
    // wallet-named id could end another command that may have committed.
    throw Object.assign(new Error(`Loop reported transfer ${reported} failed: ${reason}`), { code: -32003, data: { commandId: reported } });
  }
  const offset = result.update_data?.offset;
  return {
    ...(typeof result.update_id === 'string' ? { updateId: result.update_id } : {}),
    commandId: reported,
    ...(typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 ? { completionOffset: offset } : {}),
  };
}

/**
 * The Loop profile for `network`. Loop is initialized lazily, on the first
 * `provider()` or `restore()`, never at load or picker warm-up.
 */
export function createLoopHostedFactory(network: NetworkId, appName: string): OfficialAdapterFactory {
  const loopNetwork = loopNetworkOf(network);
  if (!loopNetwork) throw new Error('Loop supports Canton Devnet, Testnet and Mainnet');
  return configureWindowRules({
    providerId: 'loop',
    name: '5N Loop',
    create(host: string): OfficialProviderAdapter {
      const page = () => ensureInit(loopNetwork, host, appName);
      const provider = () => {
        page();
        return withSentOutcomes(loop.getCip103Provider() as unknown as OfficialProvider);
      };
      return {
        providerId: 'loop',
        name: '5N Loop',
        type: 'mobile',
        detect: async () => typeof window !== 'undefined',
        provider,
        // The vendor restores its stored session silently on the first identity call.
        restore: async () => provider(),
        /**
         * An abandoned or failed attempt closes Loop's QR and drops a ticket the
         * user never approved. An approved session survives: a timeout, an
         * abort or a destroyed client must not sign the user out.
         */
        teardown() {
          if (pageMap<PageLoop>(PAGE_KEY)?.get(loop) && !approvedSession()) logout();
        },
        /** The revoke failed or the wallet was retired: no local authorization survives. */
        release: () => { if (pageMap<PageLoop>(PAGE_KEY)?.get(loop)) logout(); },
        requestTransfer: (intent, context) => requestTransfer(page(), intent, context),
      } as OfficialProviderAdapter;
    },
  }, { closedWindow: false });
}
