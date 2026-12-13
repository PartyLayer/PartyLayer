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
const RELOAD = 'Loop was initialized for another network. Reload the page before changing Loop networks.';

interface PageLoop {
  network: LoopNetwork;
  host?: string;
  /** The vendor's current legacy Provider, needed only for the typed transfer. */
  legacy(): LegacyProvider | null;
}

/**
 * One `loop.init` per page and vendor singleton: a second init replaces the
 * vendor's connection but keeps its cached CIP-0103 provider, which then fails
 * with 4900. Keyed on a registered symbol so two copies of this module (or a
 * client that still uses the deprecated `LoopAdapter`) share it.
 */
const PAGE_KEY = Symbol.for('@partylayer/loop-page@1');
const LEGACY_KEY = Symbol.for('@partylayer/adapter-loop/runtimes@1');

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
  let page = pages.get(loop);
  if (!page) {
    // The deprecated LoopAdapter initialized Loop on this page already.
    const legacy = pageMap<{ network?: string; legacy?: LegacyProvider | null }>(LEGACY_KEY)?.get(loop);
    if (legacy?.network) {
      page = { network: legacy.network as LoopNetwork, legacy: () => legacy.legacy ?? null };
      pages.set(loop, page);
    }
  }
  if (page) {
    if (page.network !== network || (page.host !== undefined && page.host !== host)) throw new Error(RELOAD);
    return page;
  }
  let current: LegacyProvider | null = null;
  const created: PageLoop = { network, host, legacy: () => current };
  loop.init({
    appName, network, walletUrl: host,
    options: { openMode: 'popup', requestSigningMode: 'popup' },
    onAccept: (provider) => { current = provider; },
  });
  pages.set(loop, created);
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
 * Loop's CIP-0103 provider reports two endings of a transaction it already
 * sent as 4100, which reads as a definite "not authorized" refusal:
 *
 * - the session ended while the request was pending (`rejectPendingRequests`
 *   rejects only requests registered for sending, with SESSION_EXPIRED, which
 *   the vendor maps to 4100);
 * - the session changed after the wallet answered ("Session changed during
 *   transaction").
 *
 * Either way the wallet may hold the command, so the outcome is unknown.
 * Every other 4100 (no account, wrong parties, a disconnect in progress) is
 * raised before anything is sent and stays definite.
 */
const ENDED_AFTER_SEND = /^(?:Wallet session ended|Session changed during transaction|Connect ticket is \S+\. Please reconnect\.)$/;
const TRANSACTION_METHODS = new Set(['prepareExecute', 'prepareExecuteAndWait']);
const wrapped = new WeakMap<object, OfficialProvider>();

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
          const e = error as { code?: unknown; message?: unknown } | null;
          if (e?.code !== 4100 || typeof e.message !== 'string' || !ENDED_AFTER_SEND.test(e.message)) throw error;
          const commandId = (args.params as { commandId?: unknown } | undefined)?.commandId;
          throw Object.assign(new Error(`Loop session ended after sending (${e.message})`), {
            code: -32002, data: { delivered: true, ...(typeof commandId === 'string' ? { commandId } : {}) }, cause: error,
          });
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
    // The wallet's own `reject_request` before any `signed` frame. Loop also
    // rejects pending requests itself when its session ends (SESSION_EXPIRED);
    // the wallet may hold the request then.
    if (!signed && error instanceof RejectRequestError && code !== 'SESSION_EXPIRED') {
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
    throw Object.assign(new Error(`Loop reported the transfer failed: ${reason}`), { code: -32003, data: { commandId: reported } });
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
