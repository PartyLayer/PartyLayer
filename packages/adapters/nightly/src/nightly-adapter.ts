/**
 * Nightly Wallet adapter implementation
 *
 * Nightly is a multichain wallet with Canton Network support. This adapter
 * drives the callback interface the wallet injected at window.nightly.canton
 * before it served CIP-0103; extension 1.51.54 serves CIP-0103 through
 * announce discovery and no longer has the methods this adapter submits and
 * transfers with.
 *
 * Reference: https://docs.nightly.app/docs/canton/canton/connect/
 * Template:  https://github.com/nightly-labs/canton-web3-template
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
import { normalizeLedgerMethodLower, ledgerApiBodyToObject, toTransferIntent } from '@partylayer/core';
import {
  toWalletId,
  toPartyId,
  toSignature,
  normalizeWalletReceipt,
  SubmissionOutcomeUnknownError,
  WalletNotInstalledError,
  CapabilityNotSupportedError,
  mapUnknownErrorToPartyLayerError,
  TransportError,
  UserRejectedError,
} from '@partylayer/core';

// ─── Nightly Canton Types ───────────────────────────────────────────────────

/** Sign request response types from Nightly wallet */
enum SignRequestResponseType {
  SIGN_REQUEST_APPROVED = 'sign_request_approved',
  SIGN_REQUEST_REJECTED = 'sign_request_rejected',
  SIGN_REQUEST_ERROR = 'sign_request_error',
}

interface SignRequestResponse {
  type: SignRequestResponseType;
  data:
    | { signature?: string; updateId?: string }
    | { reason: string }
    | { error: string };
}

interface Instrument {
  id: string;
  admin: string;
}

interface TransactionCommand {
  command: unknown;
  disclosedContracts: unknown[];
}

interface CreateTransferCommandParams {
  receiverPartyId: string;
  amount: string;
  instrument: Instrument;
  memo?: string;
  expiryDate?: string;
}

/** The wallet object returned after successful connection */
interface NightlyCantonWallet {
  partyId: string;
  publicKey: string;
  signMessage: (
    message: string,
    onResponse: (response: SignRequestResponse) => void,
  ) => void;
  createTransferCommand: (
    params: CreateTransferCommandParams,
  ) => Promise<TransactionCommand>;
  submitTransactionCommand: (
    transactionCommand: TransactionCommand,
    onResponse: (response: SignRequestResponse) => void,
  ) => void;
  getPendingTransactions: () => Promise<unknown[] | null>;
  getHoldingUtxos: () => Promise<unknown[] | null>;
}

type NightlyLedgerRequest = Pick<LedgerApiParams, 'resource' | 'path' | 'query'> & {
  requestMethod: ReturnType<typeof normalizeLedgerMethodLower>;
  body?: Record<string, unknown>;
};

/** The injected provider at window.nightly.canton */
interface NightlyCantonProvider extends NightlyCantonWallet {
  connect: () => Promise<{ partyId: string; publicKey: string }>;
  disconnect: () => Promise<void>;
  isConnected: () => boolean | Promise<boolean>;
  ledgerApi?: (params: NightlyLedgerRequest) => Promise<unknown>;
  request?: (args: { method: 'ledgerApi'; params: NightlyLedgerRequest }) => Promise<unknown>;
}

function getNightlyProvider(): NightlyCantonProvider | undefined {
  return typeof window === 'undefined' ? undefined : window.nightly?.canton;
}

/**
 * Advertise Ledger API only for a provider that names the method. A generic
 * `request` may reject 'ledgerApi', so its presence alone proves nothing;
 * `ledgerApi()` still tries it when called directly.
 */
function hasLedgerTransport(provider: NightlyCantonProvider | undefined): boolean {
  return typeof provider?.ledgerApi === 'function';
}

function assertNightlyAccount(partyId: PartyId, wallet: NightlyCantonWallet): void {
  if (wallet.partyId !== partyId || getNightlyProvider()?.partyId !== partyId) {
    throw notSubmitted('Nightly wallet account changed. Reconnect the wallet and review the operation again.');
  }
}

/**
 * A failure before anything was handed to the wallet for submission. Marked
 * `submitted: false` so the SDK reports it as definite, not as an unknown
 * outcome.
 */
function notSubmitted(message: string, cause?: unknown): TransportError {
  return new TransportError(message, cause, { walletId: 'nightly', submitted: false });
}

/**
 * Nightly's error answer to `submitTransactionCommand`. It can come after the
 * wallet signed and sent the command (a ledger or network failure), so it
 * proves nothing about the outcome.
 */
function transactionError(data: unknown, commandId?: string): SubmissionOutcomeUnknownError {
  const reason = (data as { error?: unknown } | null | undefined)?.error;
  return new SubmissionOutcomeUnknownError(
    `Nightly transaction error: ${String(reason)}. It may have been submitted; check the ledger before retrying.`,
    { walletId: 'nightly', ...(commandId ? { commandId } : {}) },
  );
}

declare global {
  interface Window {
    nightly?: {
      canton?: NightlyCantonProvider;
    };
  }
}

// ─── Adapter ────────────────────────────────────────────────────────────────

/**
 * Nightly Wallet adapter
 *
 * @deprecated `@partylayer/sdk`'s default client connects Nightly through the
 * generic CIP-0103 announce path (Canton Mainnet). Extension 1.51.54 no longer
 * has `createTransferCommand` or `submitTransactionCommand`, so this adapter's
 * submit and transfer do not work against it. Remove `NightlyAdapter` from
 * `adapters`/`additionalAdapters`.
 *
 * Implements WalletAdapter interface for Nightly Wallet's Canton support.
 * The wallet injects at window.nightly.canton and provides:
 * - connect/disconnect via Promise
 * - signMessage via callback
 * - transaction commands via callback
 * - session restore via isConnected()
 */
export class NightlyAdapter implements WalletAdapter {
  readonly walletId = toWalletId('nightly');
  readonly name = 'Nightly';

  private wallet: NightlyCantonWallet | null = null;

  getCapabilities(): CapabilityKey[] {
    const capabilities: CapabilityKey[] = [
      'connect',
      'disconnect',
      'restore',
      'signMessage',
      'submitTransaction',
      // Nightly satisfies both halves of the transfer contract:
      // createTransferCommand takes the intent verbatim (instrument AND its
      // admin), and submitTransactionCommand reports an explicit approve or
      // reject and carries the real update id on approval.
      'transfer',
      // No 'events': window.nightly.canton exposes no event subscription, so
      // the adapter has no on() and could deliver no tx or session event.
      'injected',
    ];
    if (hasLedgerTransport(getNightlyProvider())) capabilities.push('ledgerApi');
    return capabilities;
  }

  /**
   * Detect if Nightly wallet extension is installed.
   * Checks for window.nightly.canton provider.
   */
  async detectInstalled(): Promise<AdapterDetectResult> {
    if (typeof window === 'undefined') {
      return {
        installed: false,
        availability: { kind: 'unknown', reason: 'No browser environment' },
        reason: 'Browser environment required',
      };
    }

    if (window.nightly?.canton) {
      return {
        installed: true,
        availability: { kind: 'installed' },
        reason: 'Nightly wallet detected',
      };
    }

    return {
      installed: false,
      availability: { kind: 'not-installed', install: 'https://nightly.app/download' },
      reason:
        'Nightly wallet not detected. Install from https://nightly.app/download',
    };
  }

  /**
   * Connect to Nightly Wallet.
   *
   * Calls window.nightly.canton.connect() which opens the extension
   * popup for user approval.
   */
  async connect(
    ctx: AdapterContext,
    opts?: { timeoutMs?: number; partyId?: PartyId; signal?: AbortSignal },
  ): Promise<AdapterConnectResult> {
    const signal = opts?.signal ?? ctx.abortSignal;
    try {
      // A connect the caller already gave up on opens nothing.
      if (signal?.aborted) throw new Error('Nightly connection was canceled');
      const provider = window.nightly?.canton;
      if (!provider) {
        throw new WalletNotInstalledError(
          this.walletId,
          'Nightly wallet not detected. Install from https://nightly.app/download',
        );
      }

      ctx.logger.debug('Connecting to Nightly Wallet', {
        appName: ctx.appName,
        network: ctx.network,
      });

      // connect() opens the extension popup for approval. When the caller
      // gives up (its deadline or a newer connect), stop waiting; an approval
      // that still arrives is disconnected rather than left half-connected.
      const connecting = Promise.resolve(provider.connect());
      if (signal) {
        let onAbort!: () => void;
        const aborted = new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(new Error('Nightly connection was canceled'));
          signal.addEventListener('abort', onAbort, { once: true });
        });
        try {
          await Promise.race([connecting, aborted]);
        } catch (err) {
          if (signal.aborted) {
            connecting.then(() => provider.disconnect?.(), () => {}).catch(() => {});
          }
          throw err;
        } finally {
          signal.removeEventListener('abort', onAbort);
        }
      } else {
        await connecting;
      }

      // After connect, the provider itself acts as the wallet
      this.wallet = provider;
      const partyId = toPartyId(provider.partyId);

      ctx.logger.info('Connected to Nightly Wallet', {
        partyId: provider.partyId,
      });

      return {
        partyId,
        session: {
          walletId: this.walletId,
          // The Nightly provider does not report the connected network → not
          // wallet-reported, so network-mismatch detection is limited for this
          // adapter (echoes the requested ctx.network).
          network: ctx.network,
          createdAt: Date.now(),
          metadata: {
            publicKey: provider.publicKey,
          },
        },
        capabilities: this.getCapabilities(),
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'connect',
        transport: 'injected',
        details: { origin: ctx.origin, network: ctx.network },
      });
    }
  }

  /**
   * Disconnect from Nightly Wallet.
   */
  async disconnect(ctx: AdapterContext, _session: Session): Promise<void> {
    try {
      await window.nightly?.canton?.disconnect();
    } catch (err) {
      ctx.logger.warn('Error during Nightly wallet disconnect', err);
    }
    this.wallet = null;
  }

  /**
   * Restore session — check if Nightly is still connected.
   */
  async restore(
    ctx: AdapterContext,
    persisted: PersistedSession,
  ): Promise<Session | null> {
    try {
      if (typeof window === 'undefined') return null;

      if (persisted.expiresAt && Date.now() >= persisted.expiresAt) {
        return null;
      }

      const provider = window.nightly?.canton;
      if (!provider) return null;

      // Connection alone does not establish that the saved account is still active.
      if (typeof provider.isConnected !== 'function' || await provider.isConnected() !== true ||
          provider.partyId !== persisted.partyId || getNightlyProvider()?.partyId !== persisted.partyId) return null;

      this.wallet = provider;
      ctx.logger.debug('Restored Nightly Wallet session', { partyId: provider.partyId });
      const capabilitiesSnapshot: CapabilityKey[] = persisted.capabilitiesSnapshot.filter(capability => capability !== 'ledgerApi');
      if (hasLedgerTransport(provider)) capabilitiesSnapshot.push('ledgerApi');
      return {
        ...persisted,
        walletId: this.walletId,
        capabilitiesSnapshot,
        metadata: { ...persisted.metadata, publicKey: provider.publicKey },
      };
    } catch (err) {
      ctx.logger.warn('Failed to restore Nightly wallet session', err);
      return null;
    }
  }

  /**
   * Sign a message.
   *
   * Nightly uses a callback-based signMessage API — we wrap it
   * in a Promise for the WalletAdapter interface.
   */
  async signMessage(
    ctx: AdapterContext,
    session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    try {
      const wallet = this.wallet;
      if (!wallet) {
        throw new Error('Not connected to Nightly Wallet');
      }
      assertNightlyAccount(session.partyId, wallet);

      ctx.logger.debug('Signing message with Nightly Wallet', {
        sessionId: session.sessionId,
        messageLength: params.message.length,
      });

      const signature = await new Promise<string>((resolve, reject) => {
        wallet.signMessage(params.message, (response) => {
          if (response.type === SignRequestResponseType.SIGN_REQUEST_APPROVED) {
            const data = response.data as { signature?: unknown };
            // An approval without a signature is not a signature.
            if (typeof data?.signature !== 'string' || !data.signature.trim()) {
              reject(new TransportError('Nightly approved the request but returned no signature', undefined, { walletId: 'nightly' }));
              return;
            }
            resolve(data.signature);
          } else if (
            response.type === SignRequestResponseType.SIGN_REQUEST_REJECTED
          ) {
            const data = response.data as { reason: string };
            reject(new UserRejectedError('signMessage', { walletId: 'nightly', originalMessage: data.reason }));
          } else {
            const data = response.data as { error: string };
            reject(new Error(`Sign error: ${data.error}`));
          }
        });
      });

      assertNightlyAccount(session.partyId, wallet);
      return {
        signature: toSignature(signature),
        partyId: session.partyId,
        message: params.message,
        nonce: params.nonce,
        domain: params.domain,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'signMessage',
        transport: 'injected',
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Sign a transaction — not supported standalone.
   *
   * Nightly combines signing and submission via submitTransactionCommand.
   */
  async signTransaction(
    _ctx: AdapterContext,
    _session: Session,
    _params: SignTransactionParams,
  ): Promise<SignedTransaction> {
    throw new CapabilityNotSupportedError(
      this.walletId,
      'signTransaction — Nightly combines signing and submission. Use submitTransaction instead.',
    );
  }

  /**
   * Submit a transaction.
   *
   * Nightly uses callback-based submitTransactionCommand.
   * The signedTx should be a TransactionCommand object created via
   * createTransferCommand or createTransactionChoiceCommand.
   */
  async submitTransaction(
    ctx: AdapterContext,
    session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    try {
      const wallet = this.wallet;
      if (!wallet) {
        throw notSubmitted('Not connected to Nightly Wallet');
      }
      assertNightlyAccount(session.partyId, wallet);

      ctx.logger.debug('Submitting transaction with Nightly Wallet', {
        sessionId: session.sessionId,
      });

      const txCommand = params.signedTx as TransactionCommand;
      const requested = (params.signedTx as { commandId?: unknown } | null | undefined)?.commandId;
      const commandId = typeof requested === 'string' ? requested : undefined;

      const result = await new Promise<{ signature?: string; updateId?: string }>(
        (resolve, reject) => {
          wallet.submitTransactionCommand(txCommand, (response) => {
            if (
              response.type === SignRequestResponseType.SIGN_REQUEST_APPROVED
            ) {
              resolve(
                response.data as { signature?: string; updateId?: string },
              );
            } else if (
              response.type === SignRequestResponseType.SIGN_REQUEST_REJECTED
            ) {
              const data = response.data as { reason: string };
              reject(new UserRejectedError('submitTransaction', { walletId: 'nightly', originalMessage: data.reason }));
            } else {
              reject(transactionError(response.data, commandId));
            }
          });
        },
      );

      // Approval and a signature are not ledger identifiers. The shared receipt
      // contract keeps a real update id, the app's command id, and otherwise
      // returns an unconfirmed acknowledgement.
      return normalizeWalletReceipt(result, {
        commandId,
        walletId: this.walletId,
      });
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'submitTransaction',
        transport: 'injected',
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Request a typed transfer.
   *
   * Nightly's own provider takes the intent almost verbatim:
   * `createTransferCommand` accepts the receiving party, the amount, and the
   * instrument WITH its administering party, then `submitTransactionCommand`
   * puts it in front of the user and reports an explicit approve or reject. The
   * wallet builds the command; PartyLayer builds nothing.
   *
   * On approval the wallet returns the real `updateId`. If it does not, this
   * throws — the pre-existing `submitTransaction` path falls back to a
   * signature and then to a generated string, and that fallback is exactly what
   * this method must not do.
   */
  async requestTransfer(
    ctx: AdapterContext,
    session: Session,
    intent: TransferIntent,
  ): Promise<TransferResult> {
    // Defensive: the client narrows before calling, but an adapter can be driven
    // directly, and the allowlist is what keeps a caller-supplied option away
    // from the wallet.
    const safe = toTransferIntent(intent);
    const memo = this.nightlyMemoFor(safe);

    try {
      const wallet = this.wallet;
      if (!wallet) {
        throw notSubmitted('Not connected to Nightly Wallet');
      }
      assertNightlyAccount(session.partyId, wallet);

      ctx.logger.debug('Requesting transfer via Nightly Wallet', {
        sessionId: session.sessionId,
      });

      let command: TransactionCommand;
      try {
        command = await wallet.createTransferCommand({
          receiverPartyId: safe.receiver,
          amount: safe.amount,
          instrument: { id: safe.instrumentId.id, admin: safe.instrumentId.admin },
          ...(memo === undefined ? {} : { memo }),
          ...(safe.executeBefore === undefined ? {} : { expiryDate: safe.executeBefore }),
        });
      } catch (err) {
        // Building the command submits nothing; only submitTransactionCommand does.
        throw notSubmitted(`Nightly could not build the transfer: ${(err as Error)?.message ?? err}`, err);
      }

      assertNightlyAccount(session.partyId, wallet);
      const approved = await new Promise<{ signature?: string; updateId?: string }>(
        (resolve, reject) => {
          wallet.submitTransactionCommand(command, (response) => {
            if (response.type === SignRequestResponseType.SIGN_REQUEST_APPROVED) {
              resolve(response.data as { signature?: string; updateId?: string });
            } else if (response.type === SignRequestResponseType.SIGN_REQUEST_REJECTED) {
              const data = response.data as { reason: string };
              // Nightly names the outcome in its protocol, so throw the typed
              // error here rather than encoding it in prose and relying on the
              // core mapper to recognise the word "rejected" — that coupling is
              // what made every wallet-side refusal look like a user cancelling.
              reject(new UserRejectedError('submitTransaction', { walletId: 'nightly', originalMessage: data.reason }));
            } else {
              reject(transactionError(response.data));
            }
          });
        },
      );

      // The wallet has approved and submitted. No account check here: one that
      // throws now would discard the update id and report a committed transfer
      // as failed, inviting a duplicate. The pre-submit checks above guard what
      // the user approves.
      const receipt = normalizeWalletReceipt(approved, { walletId: this.walletId });
      if (!receipt.updateId) {
        throw new SubmissionOutcomeUnknownError(
          'Nightly Wallet approved the transfer but supplied no ledger update id; its outcome is unknown. Reconcile before retrying.',
          { walletId: this.walletId, ...(receipt.reportedUpdateId ? { reportedUpdateId: receipt.reportedUpdateId } : {}) },
        );
      }
      return {
        updateId: receipt.updateId,
        partyId: session.partyId,
      };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'requestTransfer',
        transport: 'injected',
        details: { sessionId: session.sessionId },
      });
    }
  }

  /**
   * Nightly's `memo` is a single string while a `TransferIntent.meta` is a map.
   * Accept an absent/empty map, or exactly `{ memo }`; refuse anything else so
   * metadata is never silently dropped from what the user approves.
   */
  private nightlyMemoFor(intent: TransferIntent): string | undefined {
    const meta = intent.meta;
    if (!meta) return undefined;
    const keys = Object.keys(meta);
    if (keys.length === 0) return undefined;
    if (keys.length === 1 && keys[0] === 'memo') return meta.memo;
    throw new CapabilityNotSupportedError(
      this.walletId,
      `transfer — Nightly carries a single "memo" string, not a metadata map; `
      + `intent.meta has [${keys.join(', ')}]`,
    );
  }

  /**
   * Proxy a Ledger API request through the Nightly Wallet.
   *
   * Recent Nightly providers may expose a dedicated ledgerApi or a generic
   * request method. Inspect the injected transport before forwarding a call.
   */
  async ledgerApi(
    ctx: AdapterContext,
    session: Session,
    params: LedgerApiParams,
  ): Promise<LedgerApiResult> {
    try {
      const provider = getNightlyProvider();

      if (!provider) {
        throw new Error('Not connected to Nightly Wallet');
      }

      assertNightlyAccount(session.partyId, provider);
      // Nightly is a CIP-0103 RPC wallet — canonical dApp API shape: lower-case
      // verb + an OBJECT body. The SDK boundary accepts both cases + a string
      // body, so normalize here.
      const requestMethod = normalizeLedgerMethodLower(params.requestMethod);
      const body = ledgerApiBodyToObject(params.body);

      ctx.logger.debug('Proxying ledger API request via Nightly Wallet', {
        sessionId: session.sessionId,
        requestMethod,
        resource: params.resource,
      });

      const request: NightlyLedgerRequest = {
        requestMethod,
        resource: params.resource,
        ...(body !== undefined ? { body } : {}),
        ...(params.path !== undefined ? { path: params.path } : {}),
        ...(params.query !== undefined ? { query: params.query } : {}),
      };
      let result: unknown;
      if (typeof provider.ledgerApi === 'function') {
        result = await provider.ledgerApi(request);
      } else if (typeof provider.request === 'function') {
        result = await provider.request({ method: 'ledgerApi', params: request });
      } else {
        throw new CapabilityNotSupportedError(
          this.walletId,
          'ledgerApi — update Nightly Wallet to a version that supports CIP-0103 ledgerApi',
        );
      }
      assertNightlyAccount(session.partyId, provider);
      const response = result !== null && typeof result === 'object' && 'response' in result
        ? result.response : result;
      return { response: typeof response === 'string' ? response : JSON.stringify(response) };
    } catch (err) {
      throw mapUnknownErrorToPartyLayerError(err, {
        walletId: this.walletId,
        phase: 'ledgerApi',
        transport: 'injected',
        details: { sessionId: session.sessionId },
      });
    }
  }
}
