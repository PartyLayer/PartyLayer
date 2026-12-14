/**
 * Console Wallet adapter implementation
 *
 * Uses the official @console-wallet/dapp-sdk which communicates with the
 * Console Wallet browser extension via window.postMessage (local mode) or
 * a relay server via QR code / deep link (remote mode).
 *
 * Connection modes:
 * - 'local'    — Browser extension only (postMessage transport)
 * - 'remote'   — Mobile wallet only (QR code / deep link via relay server)
 * - 'combined' — Auto-detects: extension if installed, otherwise QR/deep link
 *
 * Note: In 'combined' mode, the adapter resolves to 'local' or 'remote'
 * explicitly rather than passing 'combined' to the SDK, because the SDK's
 * combined mode shows its own connector-selection UI which conflicts with
 * PartyLayer's modal.
 *
 * Reference: https://www.npmjs.com/package/@console-wallet/dapp-sdk
 * Wallet Integration Guide: https://docs.digitalasset.com/integrate/devnet/index.html
 */

import type {
  WalletAdapter,
  AdapterContext,
  AdapterDetectResult,
  AdapterConnectResult,
  SignMessageParams,
  SignTransactionParams,
  SubmitTransactionParams,
  SignedMessage,
  SignedTransaction,
  TxReceipt,
  LedgerApiParams,
  LedgerApiResult,
  Session,
  PersistedSession,
  CapabilityKey,
  PartyId,
  TransferIntent,
  TransferResult,
} from '@partylayer/core';
import {
  detectNetworkMismatch,
  normalizeLedgerMethodLower,
  ledgerApiBodyToObject,
  isRecognizedNetwork,
  toTransferIntent,
  jsonRpcError,
} from '@partylayer/core';
import {
  toWalletId,
  toPartyId,
  toSignature,
  isCantonUpdateId,
  SubmissionOutcomeUnknownError,
  WalletNotInstalledError,
  CapabilityNotSupportedError,
  TransportError,
  UserRejectedError,
  mapUnknownErrorToPartyLayerError,
} from '@partylayer/core';
// Lazy, browser-only access to the Console Wallet SDK. A static VALUE import
// would eagerly init the SDK's localforage storage at module load, which throws
// "No available storage method found" on the server (SSR). Loading it lazily on
// first use (client-side) keeps `import '@partylayer/adapter-console'` SSR-safe.
// The `typeof import(...)` below is a TYPE position only (erased at build) and
// does not trigger the eager load.
type ConsoleWalletApi = (typeof import('@console-wallet/dapp-sdk'))['consoleWallet'];

const CONSOLE_LEDGER_NETWORKS = [
  ['devnet', 'CANTON_NETWORK_DEV'],
  ['testnet', 'CANTON_NETWORK_TEST'],
  ['mainnet', 'CANTON_NETWORK'],
] as const;

/**
 * Our own timer won the race against `status()`.
 *
 * A distinct type rather than a plain Error so the caller can tell "we ran out
 * of time" from "the transport said no". Collapsing those two is the entire
 * defect this file works around.
 */
class ConsoleProbeTimeout extends Error {
  constructor() {
    super('Console status() probe exceeded the adapter budget');
    this.name = 'ConsoleProbeTimeout';
  }
}

/**
 * One Console relay per page. The SDK's generic Console mobile path loads
 * Console's SDK 3.x, which keeps its relay session in the same IndexedDB key
 * and draws its QR in the same element as the 2.2.8 this adapter pins, so the
 * two cannot share a page. Each side refuses once the other has loaded; this
 * key tells the generic path that this adapter has.
 */
const VENDOR_KEY = Symbol.for('@partylayer/adapter-console/vendor@1');
const GENERIC_PAGE_KEY = Symbol.for('@partylayer/console-relay-page@1');
/**
 * The relay session itself outlives the page: both SDK versions keep it in the
 * same IndexedDB key, and 2.2.8 picks a stored one up the moment it loads, then
 * sends every call (extension calls too) to the phone. The generic path keeps
 * this localStorage marker set while it may have one stored, and this adapter
 * refuses to load its SDK while it is set.
 *
 * Refusing, rather than deleting the stored session first, is deliberate: the
 * session may be one the user still wants (another tab may be using it, or a
 * later visit may restore it), and only the generic path that paired it can
 * end it properly. Disconnecting Console mobile there clears the marker.
 */
const GENERIC_RELAY_MARKER = 'partylayer:console-mobile:relay-session';

function genericRelayStored(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(GENERIC_RELAY_MARKER) !== null;
  } catch {
    return false;
  }
}

let consoleWalletPromise: Promise<ConsoleWalletApi> | undefined;
function getConsoleWallet(): Promise<ConsoleWalletApi> {
  if (!consoleWalletPromise) {
    const scope = globalThis as unknown as Record<symbol, unknown>;
    if (scope[GENERIC_PAGE_KEY]) {
      return Promise.reject(new Error('Console is in use on this page by the generic Console mobile path; reload to switch.'));
    }
    if (genericRelayStored()) {
      return Promise.reject(new Error(
        'A Console mobile session paired through the generic Console mobile path is stored on this site; disconnect it there before using ConsoleAdapter.',
      ));
    }
    scope[VENDOR_KEY] = true;
    consoleWalletPromise = import('@console-wallet/dapp-sdk').then((m) => m.consoleWallet);
  }
  return consoleWalletPromise;
}

/**
 * Connection target for Console Wallet.
 *
 * - 'local'    — Browser extension only (postMessage)
 * - 'remote'   — Mobile wallet only (QR code / deep link relay)
 * - 'combined' — Auto-detect: extension preferred, mobile fallback (default)
 */
export type ConsoleConnectionTarget = 'local' | 'remote' | 'combined';

/**
 * Console Wallet adapter configuration
 */
export interface ConsoleAdapterConfig {
  /**
   * Connection target mode.
   *
   * - 'local'    — Extension only. Fails if extension is not installed.
   * - 'remote'   — Mobile only. Shows QR code / deep link flow.
   * - 'combined' — (Default) Tries extension, falls back to QR/deep link.
   */
  target?: ConsoleConnectionTarget;
}

/**
 * Resolve the transport label for error context and diagnostics.
 *
 * Returns a value compatible with the core error context transport type:
 * 'injected' | 'popup' | 'deeplink' | 'remote' | undefined
 *
 * For 'combined' mode with no active connection, returns undefined since
 * the actual transport is not yet determined.
 */
function resolveTransportLabel(
  target: ConsoleConnectionTarget,
  activeTransport: 'injected' | 'remote' | null,
): 'injected' | 'remote' | 'deeplink' | undefined {
  if (activeTransport) return activeTransport;
  if (target === 'local') return 'injected';
  if (target === 'remote') return 'remote';
  // Combined: transport not determined until connect succeeds
  return undefined;
}

/**
 * Base64-encode a message's UTF-8 bytes. Ported byte-for-byte from the generic
 * announce adapter's `toBase64Message` (packages/sdk/src/announce-adapter.ts) so
 * the encoding is identical to the live-validated Console signMessage call.
 */
function toBase64Message(message: string): string {
  const bytes = new TextEncoder().encode(message);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * How long to wait for the wallet's `executed` tx event after the user has
 * approved a transfer, before giving up and throwing.
 *
 * The wait exists because Console's `submitCommands` response does not carry an
 * update id — only the `txChanged` stream does. Timing out throws rather than
 * returning a partial result: a transfer with no update id is not a transfer we
 * can report as done.
 */
const TRANSFER_EXECUTION_TIMEOUT_MS = 120_000;

/** A Console `txChanged` event, narrowed to the fields the adapter reads. */
interface ConsoleTxEvent {
  status: string;
  commandId?: string;
  payload?: {
    signature?: string;
    updateId?: string;
    completionOffset?: number;
  };
}

/**
 * Correlates one `submitCommands` call with its `executed` event on the shared
 * `txChanged` stream.
 *
 * Console's `submitCommands` resolves with `{ status, signature }` and no
 * command id, while the update id arrives separately on `txChanged`. The link
 * between them is the signature: the `signed` event carries the same signature
 * string the call returns, and its `commandId` then identifies the `executed`
 * event to wait for.
 *
 * Events are buffered from before the call is made, because `signed` can arrive
 * before `submitCommands` resolves.
 */
class ConsoleTransferWaiter {
  private readonly buffer: ConsoleTxEvent[] = [];
  private commandId?: string;
  /** Whether the command id came from this call's own signature (not the fallback). */
  private bySignature = false;
  private settled = false;
  private resolveFn?: (value: ConsoleTxEvent) => void;
  private rejectFn?: (err: Error) => void;

  /** Feed one event from the shared stream. */
  accept(event: ConsoleTxEvent): void {
    if (this.settled) return;
    this.buffer.push(event);
    if (this.commandId) this.scanForTerminal();
  }

  /**
   * Called once `submitCommands` has resolved. Resolves the command id from the
   * signature, then settles as soon as the terminal event is present.
   */
  correlate(signature: string | undefined): void {
    if (this.settled) return;

    if (signature) {
      const signed = this.buffer.find(
        (e) => e.status === 'signed' && e.payload?.signature === signature,
      );
      if (signed?.commandId) {
        this.commandId = signed.commandId;
        this.bySignature = true;
      }
    }

    if (!this.commandId) {
      // Fallback: if exactly one command was seen on the stream during this
      // call's window, it is unambiguously ours. With more than one in flight
      // we refuse rather than guess — attributing another transfer's update id
      // to this one would be worse than failing.
      const ids = [...new Set(this.buffer.map((e) => e.commandId).filter(Boolean))];
      if (ids.length === 1) this.commandId = ids[0];
    }

    if (!this.commandId) {
      // The wallet approved and signed: the transfer may have been submitted.
      this.reject(
        new SubmissionOutcomeUnknownError(
          'Console Wallet did not report a command id for this transfer, so its update id cannot be identified. '
          + 'The transfer may still have been submitted; check the wallet before retrying.',
          { walletId: 'console' },
        ),
      );
      return;
    }

    this.scanForTerminal();
  }

  /** The terminal event for this transfer, or a rejection. */
  promise(): Promise<ConsoleTxEvent> {
    return new Promise<ConsoleTxEvent>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
    });
  }

  /** The command id this transfer was correlated to, once known. */
  get correlatedCommandId(): string | undefined {
    return this.commandId;
  }

  reject(err: Error): void {
    if (this.settled) return;
    this.settled = true;
    this.rejectFn?.(err);
  }

  private scanForTerminal(): void {
    const terminal = this.buffer.find(
      (e) => e.commandId === this.commandId && (e.status === 'executed' || e.status === 'failed'),
    );
    if (!terminal) return;
    this.settled = true;
    if (terminal.status === 'failed') {
      const commandId = this.commandId!;
      this.rejectFn?.(this.bySignature
        // The wallet's own verdict for the command this call signed: a definite
        // failure, reported once as tx:status failed.
        ? new TransportError(`Console Wallet reported the transfer failed (commandId ${commandId}).`, undefined, {
          walletId: 'console', transactionStatus: 'failed', commandId,
        })
        // Matched by the fallback (the only command seen while waiting), not by
        // this call's signature: the failure may belong to another attempt, so
        // it proves nothing about this one.
        : new SubmissionOutcomeUnknownError(
          `Console Wallet reported a failure for command ${commandId}, which could not be tied to this transfer's signature. `
          + 'The transfer may still have been submitted; check the wallet before retrying.',
          { walletId: 'console', commandId },
        ));
      return;
    }
    this.resolveFn?.(terminal);
  }
}

/**
 * Console Wallet adapter
 *
 * Implements WalletAdapter interface for Console Wallet using the official
 * dApp SDK. Supports browser extension (local), mobile QR/deep link (remote),
 * and auto-detection (combined) connection modes.
 *
 * The SDK handles transport internally:
 * - Local: window.postMessage to Chrome extension
 * - Remote: HTTP relay via consolewallet.io with QR code / deep link
 * - Combined: tries extension first, shows connector choice if unavailable
 */
export class ConsoleAdapter implements WalletAdapter {
  readonly walletId = toWalletId('console');
  readonly name = 'Console Wallet';

  private readonly target: ConsoleConnectionTarget;

  /**
   * Tracks which transport was actually used for the current connection.
   * Set during connect(), cleared on disconnect().
   * - 'injected' — connected via browser extension
   * - 'remote'   — connected via relay (QR/deep link)
   * - null       — not connected
   */
  private activeTransport: 'injected' | 'remote' | null = null;
  private connectionRevision = 0;

  /** In-flight transfer waiters fed by the single shared txChanged subscription. */
  private readonly transferWaiters = new Set<ConsoleTransferWaiter>();

  /** Whether the shared txChanged subscription has been installed (once only). */
  private txStreamAttached = false;

  /** `on('txStatus')` handlers fed by the same shared txChanged subscription. */
  private readonly txHandlers = new Set<(payload: unknown) => void>();

  /** `on('connect' | 'disconnect')` handlers fed by one shared status subscription. */
  private readonly statusHandlers = new Set<(payload: unknown) => void>();

  /** Whether the shared connection-status subscription has been installed. */
  private statusStreamAttached = false;

  constructor(config: ConsoleAdapterConfig = {}) {
    this.target = config.target ?? 'combined';
  }

  getCapabilities(): CapabilityKey[] {
    const base: CapabilityKey[] = [
      'connect',
      'disconnect',
      'restore',
      'signMessage',
      'submitTransaction',
      'ledgerApi',
      // Console satisfies both halves of the transfer contract: submitCommands
      // takes a typed transfer and prompts the user for an explicit approval,
      // and the txChanged stream carries the real ledger update id.
      'transfer',
      'events',
    ];

    switch (this.target) {
      case 'local':
        return [...base, 'injected'];
      case 'remote':
        return [...base, 'deeplink', 'remoteSigner'];
      case 'combined':
        return [...base, 'injected', 'deeplink', 'remoteSigner'];
    }
  }

  /**
   * Detect if Console Wallet is available.
   *
   * - local:    checks for browser extension via postMessage
   * - remote:   always available (SDK provides QR/deep link flow)
   * - combined: always available (extension preferred, mobile fallback)
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    if (typeof window === 'undefined') {
      return {
        installed: false,
        availability: { kind: 'unknown', reason: 'No browser environment' },
        reason: 'Browser environment required',
      };
    }

    // 'local' target: extension-only — answer matches the postMessage probe.
    if (this.target === 'local') {
      return this.detectExtension();
    }

    // 'remote' target: QR / deep-link only — there is no local install to
    // detect. Report `installed: false` so the picker accurately reflects
    // "extension not present"; connect() handles the QR / deep-link flow
    // when invoked. The contract is: detectInstalled() answers "is the
    // local install present?", not "is the wallet reachable somehow?".
    if (this.target === 'remote') {
      return {
        installed: false,
        // The contract this adapter already documented, now expressible: there
        // IS no local install on the remote target, which is different from an
        // extension being absent.
        availability: { kind: 'no-local-install' },
        reason:
          'Console Wallet (remote target): no local install — connect() opens QR / deep link flow',
      };
    }

    // 'combined' target: extension is the primary medium. If the extension
    // is present, that's an unambiguous "installed: true". If absent, we
    // report `false` even though the QR fallback would still work at
    // connect() time. This keeps the green-dot/grey-dot UX truthful for
    // users who read "Ready" as "extension installed". The fallback flow
    // remains intact: connect() in combined mode falls through to remote
    // (QR) when checkExtensionAvailability() reports notInstalled — see
    // the connect() implementation below.
    return this.detectExtension();
  }

  /**
   * Connect to Console Wallet.
   *
   * Passes the configured target to the SDK which handles transport selection:
   * - local: opens extension popup for user approval
   * - remote: shows QR code modal for mobile wallet scanning
   * - combined: tries extension, shows connector choice if unavailable
   */
  async connect(
    ctx: AdapterContext,
    options?: { timeoutMs?: number; partyId?: PartyId; preferInstalled?: boolean; signal?: AbortSignal },
  ): Promise<AdapterConnectResult> {
    if (options?.signal?.aborted) throw new UserRejectedError('connection');
    const revision = ++this.connectionRevision;
    const isCurrent = () => revision === this.connectionRevision && !options?.signal?.aborted;
    const assertCurrent = () => {
      if (!isCurrent()) throw new UserRejectedError('connection');
    };
    const transportLabel = resolveTransportLabel(this.target, null);

    try {
      const wallet = await getConsoleWallet();
      assertCurrent();
      // Resolve the effective SDK target.
      // We never pass 'combined' to the SDK because its combined mode shows
      // a connector-selection UI inside #console-wallet-connect-placeholder
      // which conflicts with our modal. Instead, we detect the extension
      // ourselves and pick 'local' or 'remote' explicitly.
      let effectiveTarget: 'local' | 'remote';

      if (this.target === 'local') {
        const availability = await wallet.checkExtensionAvailability();
        if (availability.status !== 'installed') {
          throw new WalletNotInstalledError(
            this.walletId,
            'Console Wallet extension not detected. Install from https://consolewallet.io',
          );
        }
        effectiveTarget = 'local';
      } else if (this.target === 'remote') {
        effectiveTarget = 'remote';
      } else {
        // Combined: detect extension and pick the right path.
        // If preferInstalled is explicitly false (e.g. "Try mobile" fallback),
        // force remote mode regardless of extension availability.
        if (options?.preferInstalled === false) {
          effectiveTarget = 'remote';
        } else {
          let extensionAvailable = false;
          try {
            const availability = await wallet.checkExtensionAvailability();
            extensionAvailable = availability.status === 'installed';
          } catch {
            extensionAvailable = false;
          }
          effectiveTarget = extensionAvailable ? 'local' : 'remote';
        }
      }

      ctx.logger.debug('Connecting to Console Wallet', {
        appName: ctx.appName,
        origin: ctx.origin,
        network: ctx.network,
        target: this.target,
        effectiveTarget,
      });

      // Connect with the resolved target — always 'local' or 'remote', never 'combined'
      assertCurrent();
      const connectResult = await wallet.connect({
        name: ctx.appName,
        icon: ctx.origin ? `${ctx.origin}/favicon.ico` : undefined,
        target: effectiveTarget,
      });
      assertCurrent();

      ctx.logger.debug('Console Wallet connect result', connectResult);

      if (!connectResult.isConnected) {
        throw new Error(
          connectResult.reason || 'Console Wallet connection was rejected',
        );
      }

      // Get primary account for party ID
      const account = await wallet.getPrimaryAccount();
      assertCurrent();
      // Never invent a party id. A session carrying a fabricated party is not a
      // degraded session, it is a broken one: every later call acts as a party
      // that does not exist, and the failure surfaces far from its cause.
      if (!account?.partyId) {
        throw new Error(
          'Console Wallet returned no party id from getPrimaryAccount, so there is no account to connect.',
        );
      }
      const partyIdStr = account.partyId;

      // Get active network. Trust the wallet-reported network ONLY when it is a
      // RECOGNIZED Canton network; otherwise fall back to the dApp's configured
      // ctx.network. Mirrors the generic announce adapter (announce-adapter.ts)
      // and isRecognizedNetwork's own doc (core/src/network.ts): an UNRECOGNIZED
      // value must NOT override ctx.network. The current Console extension reports
      // the environment-agnostic label "CANTON_NETWORK" (normalizes to
      // "canton:CANTON_NETWORK" ∉ KNOWN_CAIP2), which would otherwise trip a
      // false NetworkMismatchError in the SDK's network guard.
      let networkId = ctx.network;
      try {
        const network = await wallet.getActiveNetwork();
        const reported = network?.id;
        networkId =
          [reported, ctx.network].find(
            (n): n is string => typeof n === 'string' && isRecognizedNetwork(n),
          ) ?? ctx.network;
      } catch {
        // Network query failed — use context network
      }
      assertCurrent();

      // Get status for provider info
      let providerId: string | undefined;
      let providerType: string | undefined;
      try {
        const status = await wallet.status();
        providerId = status.provider?.id;
        providerType = status.provider?.providerType;
      } catch {
        // Status query optional
      }

      // The vendor SDK has no per-request cancellation API. Once an attempt
      // is retired, its eventual result cannot replace the active transport.
      assertCurrent();
      const transport = effectiveTarget === 'local' ? 'injected' : 'remote';
      this.activeTransport = transport;
      ctx.logger.debug('Console Wallet active transport', {
        target: this.target,
        activeTransport: transport,
      });

      return {
        partyId: toPartyId(partyIdStr),
        session: {
          walletId: this.walletId,
          network: networkId,
          createdAt: Date.now(),
          metadata: {
            transport,
            ...(providerId ? { providerId } : {}),
            ...(providerType ? { providerType } : {}),
          },
        },
        capabilities: this.getCapabilities(),
      };
    } catch (err) {
      assertCurrent();
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'connect',
        transport: transportLabel,
        details: { origin: ctx.origin, network: ctx.network, target: this.target },
      });
    }
  }

  /**
   * Disconnect from Console Wallet.
   *
   * The SDK's disconnect() handles cleanup for both local and remote sessions,
   * including clearing any persisted relay session from IndexedDB.
   */
  async disconnect(ctx: AdapterContext, session: Session): Promise<void> {
    const revision = ++this.connectionRevision;
    try {
      await (await getConsoleWallet()).disconnect();
      ctx.logger.debug('Disconnected from Console Wallet', {
        sessionId: session.sessionId,
        transport: this.activeTransport,
      });
    } catch (err) {
      ctx.logger.warn('Error during Console Wallet disconnect', err);
    } finally {
      if (this.connectionRevision === revision) this.activeTransport = null;
    }
  }

  /**
   * Restore session — verify wallet is still connected, on the saved account
   * and network.
   *
   * For local mode: checks extension availability and connection status.
   * For remote/combined mode: checks connection status via isConnected(),
   * which internally checks both extension and persisted relay sessions.
   * Then the wallet's primary account must be the saved party, and a recognised
   * network it reports must be the saved network; otherwise null.
   */
  async restore(
    ctx: AdapterContext,
    persisted: PersistedSession,
  ): Promise<Session | null> {
    const revision = this.connectionRevision;
    try {
      if (persisted.expiresAt && Date.now() >= persisted.expiresAt) {
        return null;
      }

      const transportFromSession = persisted.metadata?.transport;

      if (this.target === 'local' || transportFromSession === 'injected') {
        // Local mode or session was created via extension — verify extension
        const availability =
          await (await getConsoleWallet()).checkExtensionAvailability();
        if (availability.status !== 'installed') return null;
      }

      // isConnected() checks both extension and relay session state
      const connectStatus = await (await getConsoleWallet()).isConnected();
      if (!connectStatus.isConnected) {
        ctx.logger.debug(
          'Console Wallet not connected, cannot restore',
          { target: this.target, transportFromSession },
        );
        return null;
      }

      // The wallet must still be on the saved account and network. Otherwise a
      // signature it makes as another account would carry the saved party.
      const wallet = await getConsoleWallet();
      const account = await wallet.getPrimaryAccount();
      if (account?.partyId !== String(persisted.partyId)) {
        ctx.logger.debug('Console Wallet account changed, cannot restore', { target: this.target });
        return null;
      }
      let reported: unknown;
      try {
        reported = (await wallet.getActiveNetwork())?.id;
      } catch {
        // Unreadable network: as in connect(), the saved network stands.
      }
      // Only a recognised network label can contradict the saved one, the same
      // rule connect() uses to accept a reported network.
      if (typeof reported === 'string' && isRecognizedNetwork(reported) && detectNetworkMismatch(persisted.network, reported)) {
        ctx.logger.debug('Console Wallet network changed, cannot restore', { target: this.target });
        return null;
      }

      // Restore active transport from session metadata
      let transport: 'injected' | 'remote';
      if (transportFromSession === 'injected' || transportFromSession === 'remote') {
        transport = transportFromSession;
      } else if (this.target === 'local') {
        transport = 'injected';
      } else if (this.target === 'remote') {
        transport = 'remote';
      } else {
        // Combined: infer from extension availability
        try {
          const availability =
            await (await getConsoleWallet()).checkExtensionAvailability();
          transport = availability.status === 'installed' ? 'injected' : 'remote';
        } catch {
          transport = 'remote';
        }
      }

      if (this.connectionRevision !== revision) return null;
      this.activeTransport = transport;
      ctx.logger.debug('Restored Console Wallet session', {
        sessionId: persisted.sessionId,
        partyId: persisted.partyId,
        transport,
      });

      return { ...persisted, walletId: this.walletId };
    } catch (err) {
      ctx.logger.warn('Failed to restore Console Wallet session', err);
      return null;
    }
  }

  /**
   * Sign a message. Encodes the message as base64 for the SDK.
   *
   * LIVE-VERIFIED against the real Console extension (provider lpnf…): Console
   * signs a base64-encoded message; the prior `{ message: { hex } }` shape was
   * superseded. The dapp-sdk's `SignMessageRequest.message` is `{ hex } | { base64 }`
   * (dapp-sdk types/signed.type.d.ts), so we pass the SDK's base64 form
   * `{ message: { base64 } }` (no metaData, matching the validated call).
   *
   * Works identically for both local and remote transports — the SDK routes
   * the request to the correct transport internally.
   */
  async signMessage(
    ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    const transport = resolveTransportLabel(this.target, this.activeTransport);

    try {
      ctx.logger.debug('Signing message with Console Wallet', {
        sessionId: session.sessionId,
        messageLength: params.message.length,
        transport,
      });

      // Base64-encode the message and send the SDK's base64 form
      // `{ message: { base64 } }` with NO metaData (the live-validated shape).
      const result: unknown = await (await getConsoleWallet()).signMessage({
        message: { base64: toBase64Message(params.message) },
      });

      // Response: the dapp-sdk wrapper returns the signature as a string
      // (SignedMessageResponse = string | undefined). Read defensively (mirrors
      // the generic adapter) so a `{ signature }` shape also normalizes.
      const sig =
        typeof result === 'string'
          ? result
          : (result as { signature?: unknown } | null)?.signature ?? '';

      if (typeof sig !== 'string' || sig.trim().length === 0) {
        throw new TransportError('Console Wallet returned an invalid message signature');
      }

      return {
        signature: toSignature(sig),
        partyId: session.partyId,
        message: params.message,
        nonce: params.nonce,
        domain: params.domain,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'signMessage',
        transport,
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Sign-only is unsupported: the vendor API always signs and submits.
   */
  async signTransaction(
    _ctx: AdapterContext,
    _session: Session,
    _params: SignTransactionParams,
  ): Promise<SignedTransaction> {
    // submitCommands signs AND sends; a sign-only request must never call it.
    throw new CapabilityNotSupportedError(this.walletId, 'signTransaction');
  }

  /**
   * Submit a transaction. Uses submitCommands with waitForFinalization.
   */
  async submitTransaction(
    ctx: AdapterContext,
    session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    const transport = resolveTransportLabel(this.target, this.activeTransport);

    try {
      ctx.logger.debug('Submitting transaction with Console Wallet', {
        sessionId: session.sessionId,
        transport,
      });

      const txData = params.signedTx as Parameters<ConsoleWalletApi['submitCommands']>[0];
      const wallet = await getConsoleWallet();
      const rawCommandId = (txData as unknown as { commandId?: unknown } | null)?.commandId;
      const commandId = typeof rawCommandId === 'string' && rawCommandId ? rawCommandId : undefined;
      let result: Awaited<ReturnType<ConsoleWalletApi['submitCommands']>>;
      try {
        result = await wallet.submitCommands({
          ...txData,
          waitForFinalization: 5000,
        });
      } catch (err) {
        // The wallet had the commands. Only its explicit refusal (4001) is
        // definite; any other error, a text that reads like a refusal
        // included, says nothing about the ledger.
        const mapped = mapUnknownErrorToPartyLayerError(err, { walletId: this.walletId, phase: 'submitTransaction', transport });
        if (jsonRpcError(err)?.code === 4001 || mapped.code === 'SUBMISSION_OUTCOME_UNKNOWN') throw mapped;
        throw new SubmissionOutcomeUnknownError(
          'Console Wallet did not report the outcome of the submission. It may still commit; confirm it on the ledger and do not resubmit.',
          { walletId: this.walletId, ...(commandId ? { commandId } : {}), originalCode: mapped.code, originalMessage: mapped.message },
          err,
        );
      }

      // SignSendResponse.status is the acknowledgement; its optional signature
      // is not a ledger transaction/update id. Confirmation arrives separately.
      // `status: false` does not say whether the user declined or the ledger
      // refused after signing, so it is an unknown outcome, never a failure.
      if (!result || typeof result !== 'object' || result.status !== true) {
        throw new SubmissionOutcomeUnknownError(
          'Console Wallet returned no successful submission acknowledgement. It may still commit; confirm it on the ledger and do not resubmit.',
          { walletId: this.walletId, ...(commandId ? { commandId } : {}), reason: 'no_acknowledgement' },
        );
      }
      return { submittedAt: Date.now() };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'submitTransaction',
        transport,
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Proxy a Ledger API request through the Console Wallet.
   *
   * Console Wallet is CIP-0103 compliant and exposes ledgerApi via its SDK.
   * Works through both local and remote transports.
   */
  async ledgerApi(
    ctx: AdapterContext,
    session: Session,
    params: LedgerApiParams,
  ): Promise<LedgerApiResult> {
    const transport = resolveTransportLabel(this.target, this.activeTransport);

    try {
      // The generic CIP-0103 request uses a lowercase verb and structured
      // arguments. The pinned SDK's direct method uses the wallet proxy DTO.
      const requestMethod = normalizeLedgerMethodLower(params.requestMethod);
      const body = ledgerApiBodyToObject(params.body);

      ctx.logger.debug('Proxying ledger API request via Console Wallet', {
        sessionId: session.sessionId,
        requestMethod,
        resource: params.resource,
        transport,
      });

      // The Console Wallet SDK may expose ledgerApi directly or via a generic
      // request() method (CIP-0103 standard).
      const wallet = (await getConsoleWallet()) as unknown as {
        ledgerApi?: (p: {
          requestMethod: 'GET' | 'POST';
          resource: string;
          network: typeof CONSOLE_LEDGER_NETWORKS[number][1];
          body?: string;
          query?: string;
          path?: string;
        }) => Promise<unknown>;
        request?: (args: {
          method: string;
          params?: unknown;
        }) => Promise<unknown>;
      };

      if (typeof wallet.ledgerApi === 'function' && (requestMethod === 'get' || requestMethod === 'post')) {
        const network = CONSOLE_LEDGER_NETWORKS.find(([id]) => !detectNetworkMismatch(id, session.network))?.[1];
        if (!network) throw new CapabilityNotSupportedError(this.walletId, 'ledgerApi on this network');
        const result = await wallet.ledgerApi({
          requestMethod: requestMethod === 'get' ? 'GET' : 'POST',
          resource: params.resource,
          network,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          ...(params.query === undefined ? {} : { query: JSON.stringify(params.query) }),
          ...(params.path === undefined ? {} : { path: JSON.stringify(params.path) }),
        });
        const response = result as { response?: string } | string;
        return {
          response:
            typeof response === 'string'
              ? response
              : (response?.response ?? JSON.stringify(response)),
        };
      }

      if (typeof wallet.request === 'function') {
        const result = await wallet.request({
          method: 'ledgerApi',
          params: {
            requestMethod,
            resource: params.resource,
            ...(body === undefined ? {} : { body }),
            ...(params.query === undefined ? {} : { query: params.query }),
            ...(params.path === undefined ? {} : { path: params.path }),
          },
        });
        const response = result as { response?: string } | string;
        return {
          response:
            typeof response === 'string'
              ? response
              : (response?.response ?? JSON.stringify(response)),
        };
      }

      if (typeof wallet.ledgerApi === 'function') {
        throw new CapabilityNotSupportedError(this.walletId, `ledgerApi HTTP method ${params.requestMethod}`);
      }
      throw new CapabilityNotSupportedError(
        this.walletId,
        'ledgerApi — update Console Wallet extension to a version that supports CIP-0103 ledgerApi',
      );
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'ledgerApi',
        transport,
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Request a typed transfer.
   *
   * Maps the intent onto Console's `submitCommands` (the SDK's sign-and-send),
   * which is itself a typed transfer: the WALLET builds the command, shows the
   * user the recipient, token, amount and memo, takes their approval, signs and
   * submits. PartyLayer never builds a command and never sees a prepared
   * transaction.
   *
   * The update id comes from the `txChanged` stream, not from the call's return
   * value — `SignSendResponse` carries only `{ status, signature }`. See
   * {@link ConsoleTransferWaiter} for how the two are correlated. Once the
   * wallet has approved, a transfer that cannot be tied to a Canton update id
   * (no command id, no executed event in time, or an executed event without a
   * `1220…` update id) throws SUBMISSION_OUTCOME_UNKNOWN: it may have
   * committed, so it must not be resent.
   *
   * Two intent fields Console cannot carry are refused rather than dropped:
   * an absent `executeBefore` (its `expireDate` is required and PartyLayer will
   * not invent a deadline the user would then be shown) and a `meta` map with
   * anything other than a single `memo` key (its `memo` is one string). Silently
   * discarding either would make the confirmation the user approves untrue.
   */
  async requestTransfer(
    ctx: AdapterContext,
    session: Session,
    intent: TransferIntent,
  ): Promise<TransferResult> {
    const transport = resolveTransportLabel(this.target, this.activeTransport);
    // Defensive: the client narrows before calling, but an adapter can be driven
    // directly, and the allowlist is the guarantee that no caller-supplied
    // option reaches the wallet.
    const safe = toTransferIntent(intent);

    if (!safe.executeBefore) {
      throw new CapabilityNotSupportedError(
        this.walletId,
        'transfer — Console Wallet requires an explicit deadline; set intent.executeBefore (ISO 8601)',
      );
    }

    const memo = this.consoleMemoFor(safe);

    try {
      ctx.logger.debug('Requesting transfer via Console Wallet', {
        sessionId: session.sessionId,
        transport,
      });

      const waiter = new ConsoleTransferWaiter();
      const detach = this.attachTransferWaiter(waiter);
      const terminal = waiter.promise();
      // Buffer from before the call: `signed` can arrive before the call resolves.
      const timer = setTimeout(
        () => {
          const commandId = waiter.correlatedCommandId;
          waiter.reject(
            new SubmissionOutcomeUnknownError(
              `Console Wallet did not report an executed transfer within ${TRANSFER_EXECUTION_TIMEOUT_MS}ms. `
              + 'The transfer may still be in flight; check the wallet before retrying.',
              { walletId: String(this.walletId), ...(commandId ? { commandId } : {}) },
            ),
          );
        },
        TRANSFER_EXECUTION_TIMEOUT_MS,
      );

      try {
        const response = await (await getConsoleWallet()).submitCommands({
          // The acting party is the session's, never the caller's.
          from: String(session.partyId),
          to: safe.receiver,
          token: safe.instrumentId.id,
          amount: safe.amount,
          expireDate: safe.executeBefore,
          ...(memo === undefined ? {} : { memo }),
        });

        if (response?.status === false && !response.signature) {
          // The wallet answered no and signed nothing: nothing was submitted.
          throw new UserRejectedError('requestTransfer', { walletId: String(this.walletId), submitted: false });
        }
        if (!response || response.status !== true) {
          // No answer, or a refusal that still carries a signature: the
          // command may have been signed and sent.
          throw new SubmissionOutcomeUnknownError(
            'Console Wallet did not confirm the transfer. It may still have been submitted; check the wallet before retrying.',
            { walletId: String(this.walletId) },
          );
        }

        waiter.correlate(response.signature);
        const executed = await terminal;

        const updateId = executed.payload?.updateId;
        if (!isCantonUpdateId(updateId)) {
          // Never substitute a command id, a signature, or a generated string.
          // Only a Canton update id proves the commit; the wallet says it
          // executed, so the outcome is unknown, never a failure to resend on.
          throw new SubmissionOutcomeUnknownError(
            updateId
              ? 'Console Wallet reported the transfer executed but its update id is not a Canton update id.'
              : 'Console Wallet reported the transfer executed but supplied no update id.',
            {
              walletId: String(this.walletId),
              ...(executed.commandId ? { commandId: executed.commandId } : {}),
            },
          );
        }

        return {
          updateId,
          commandId: executed.commandId,
          completionOffset: executed.payload?.completionOffset,
          partyId: session.partyId,
        };
      } finally {
        clearTimeout(timer);
        detach();
      }
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'requestTransfer',
        transport,
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Console's `memo` is a single string while a `TransferIntent.meta` is a map.
   * Accept an absent/empty map, or exactly `{ memo }`; refuse anything else so
   * metadata is never silently dropped from what the user approves.
   */
  private consoleMemoFor(intent: TransferIntent): string | undefined {
    const meta = intent.meta;
    if (!meta) return undefined;
    const keys = Object.keys(meta);
    if (keys.length === 0) return undefined;
    if (keys.length === 1 && keys[0] === 'memo') return meta.memo;
    throw new CapabilityNotSupportedError(
      this.walletId,
      `transfer — Console Wallet carries a single "memo" string, not a metadata map; `
      + `intent.meta has [${keys.join(', ')}]`,
    );
  }

  /**
   * Register a waiter on the shared `txChanged` stream, returning a detach fn.
   *
   * The stream is subscribed ONCE per adapter. The SDK's `onTxStatusChanged`
   * adds a `window` message listener and returns no unsubscribe, so subscribing
   * per transfer would leak a listener on every call.
   */
  private attachTransferWaiter(waiter: ConsoleTransferWaiter): () => void {
    this.transferWaiters.add(waiter);
    this.attachTxStream();
    return () => this.transferWaiters.delete(waiter);
  }

  /** Install the single vendor txChanged subscription; it cannot be removed. */
  private attachTxStream(): void {
    if (this.txStreamAttached) return;
    this.txStreamAttached = true;
    void getConsoleWallet().then((cw) =>
      cw.onTxStatusChanged((txEvent) => {
        for (const w of [...this.transferWaiters]) w.accept(txEvent as unknown as ConsoleTxEvent);
        for (const h of [...this.txHandlers]) h(txEvent);
      }),
    );
  }

  /** Install the single vendor connection-status subscription; it cannot be removed. */
  private attachStatusStream(): void {
    if (this.statusStreamAttached) return;
    this.statusStreamAttached = true;
    void getConsoleWallet().then((cw) =>
      cw.onConnectionStatusChanged((status) => {
        for (const h of [...this.statusHandlers]) h(status);
      }),
    );
  }

  /**
   * Subscribe to wallet events.
   *
   * The vendor's `onConnectionStatusChanged` / `onTxStatusChanged` add a
   * `window` listener and return no way to remove it. So each stream is
   * subscribed once per adapter and fanned out to a local handler set; the
   * returned unsubscribe removes the handler from that set, which is what stops
   * delivery (and the retention of the handler) when a session unbinds.
   */
  on(
    event: 'connect' | 'disconnect' | 'sessionExpired' | 'txStatus' | 'error',
    handler: (payload: unknown) => void,
  ): () => void {
    if (typeof window === 'undefined') return () => {};

    switch (event) {
      case 'connect':
      case 'disconnect': {
        // Wrap so the same handler subscribed twice is removed independently.
        const entry = (payload: unknown) => handler(payload);
        this.statusHandlers.add(entry);
        this.attachStatusStream();
        return () => { this.statusHandlers.delete(entry); };
      }

      case 'txStatus': {
        const entry = (payload: unknown) => handler(payload);
        this.txHandlers.add(entry);
        this.attachTxStream();
        return () => { this.txHandlers.delete(entry); };
      }

      default:
        return () => {};
    }
  }

  /**
   * Budget for our own confirming `status()` probe.
   *
   * The vendor's `checkExtensionAvailability()` allows 1000ms, which is shorter
   * than the 5000ms its own underlying `status()` allows, so on a cold MV3
   * service-worker start the outer budget fires first. 2500ms is the compromise:
   * long enough that a waking extension answers, short enough that a genuinely
   * absent one does not stall the picker. Deliberately OUR constant — the
   * vendor's is not configurable.
   */
  private static readonly CONFIRM_PROBE_MS = 2500;

  /**
   * Check extension availability.
   *
   * WHY THIS IS NOT JUST `checkExtensionAvailability()`.
   *
   * Read from the vendor's published source (@console-wallet/dapp-sdk,
   * dist/esm/requests/checkAvailability.js — byte-identical in 2.2.8, 2.2.9 and
   * 2.2.10-beta.1, so this is current behaviour and not a bug in flight):
   *
   *   - On its 1000ms timeout it sets a module-level cache to
   *     `{ status: 'notInstalled' }` and its outer `catch` RETURNS that value.
   *     It never throws. A timed-out probe is therefore indistinguishable from
   *     a genuine absence in its return value.
   *   - That cache is module-level with no invalidation and no reset export, so
   *     ONE slow probe marks the extension absent for the life of the page.
   *   - Its type admits no third state: `AvailabilityStatus = 'installed' |
   *     'notInstalled'`. The vendor cannot express "did not answer in time", so
   *     no amount of reading its result will recover the distinction.
   *
   * This adapter previously handled the timeout in a `catch`, which the vendor
   * never triggers, so the `unknown` branch added for exactly this case was
   * unreachable and the adapter reported a confident "not installed" derived
   * from a timeout. Its test passed only because it mocked a rejection.
   *
   * The recovery is `status()`, which the SDK also exports: it is NOT cached and
   * it rejects rather than resolving a verdict. So a `notInstalled` answer is
   * treated as unproven and confirmed with one bounded `status()` probe.
   */
  private async detectExtension(): Promise<AdapterDetectResult> {
    let sdk: Awaited<ReturnType<typeof getConsoleWallet>>;
    try {
      sdk = await getConsoleWallet();
    } catch {
      return {
        installed: false,
        availability: { kind: 'unknown', reason: 'Console SDK failed to load' },
        reason: 'Console Wallet SDK could not be loaded.',
      };
    }

    let status: string | undefined;
    let currentVersion: string | undefined;
    try {
      const availability = await sdk.checkExtensionAvailability();
      status = availability.status;
      currentVersion = availability.currentVersion;
    } catch {
      // Not reachable via the vendor's timeout (it resolves), but the call is
      // still a promise we do not own. Absence is not established either way.
      return {
        installed: false,
        availability: { kind: 'unknown', reason: 'Availability probe threw' },
        reason: 'Console Wallet extension not responding.',
      };
    }

    if (status === 'installed') {
      return {
        installed: true,
        availability: { kind: 'installed' },
        reason: `Console Wallet detected${currentVersion ? ` (v${currentVersion})` : ''}`,
      };
    }

    // `notInstalled` is not proof — it is also what a 1000ms timeout returns,
    // and what the poisoned cache returns forever after. Confirm it with an
    // uncached probe under our own budget. Not memoised on our side, on purpose:
    // caching a negative is the defect being fixed, and a user can install the
    // extension without reloading.
    try {
      await this.confirmByStatus(sdk);
      return {
        installed: true,
        availability: { kind: 'installed' },
        reason:
          'Console Wallet detected on a confirming probe (the SDK availability check timed out first).',
      };
    } catch (err) {
      if (err instanceof ConsoleProbeTimeout) {
        return {
          installed: false,
          availability: {
            kind: 'unknown',
            reason: `Extension did not answer within ${ConsoleAdapter.CONFIRM_PROBE_MS}ms`,
          },
          reason: 'Console Wallet extension not responding. Ensure it is installed and enabled.',
        };
      }
      return {
        installed: false,
        availability: { kind: 'not-installed', install: 'https://consolewallet.io' },
        reason: 'Console Wallet extension not detected. Install from https://consolewallet.io',
      };
    }
  }

  /**
   * One `status()` call, bounded by our own timer.
   *
   * Three outcomes, which is one more than the vendor can express: it resolves
   * (the extension answered — it is there), it rejects (the extension or the
   * transport said no — treat as absent), or our timer wins (we know nothing,
   * and must say so rather than inventing absence).
   */
  private async confirmByStatus(
    sdk: Awaited<ReturnType<typeof getConsoleWallet>>,
  ): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        sdk.status(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new ConsoleProbeTimeout()), ConsoleAdapter.CONFIRM_PROBE_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
