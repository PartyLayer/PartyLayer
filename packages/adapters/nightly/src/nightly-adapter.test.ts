/**
 * Nightly adapter unit tests.
 *
 * Nightly injects a CUSTOM, non-CIP-0103 provider at `window.nightly.canton`
 * with a callback-based signing API (see docs/wallet-cip0103-matrix.md and
 * https://docs.nightly.app/docs/canton/canton/connect/). These tests mock
 * that injected interface — no live wallet is involved — and pin:
 *   - detectInstalled (present / absent / no-window)
 *   - connect (success + not-installed)
 *   - signMessage callback handling (approved / rejected / error)
 *   - signTransaction → CapabilityNotSupportedError (sign+submit are fused)
 *   - submitTransaction callback handling (approved / rejected / error)
 *   - restore (connected / disconnected / expired)
 *   - ledgerApi runtime-probe (ledgerApi method / request method / neither)
 *   - the declared capability set, and the capabilities it cannot satisfy
 *
 * window globals are installed via vi.stubGlobal, mirroring the Send adapter's
 * test harness (the repo's vitest environment is 'node', so there is no window
 * by default).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CapabilityNotSupportedError,
  TransportError,
  UserRejectedError,
  WalletNotInstalledError,
  toPartyId,
  toSessionId,
  toWalletId,
  type AdapterContext,
  type CapabilityKey,
  type Session,
} from '@partylayer/core';
import { NightlyAdapter } from './nightly-adapter';
// Canton update ids are SHA-256 multihashes: 1220 + 64 hex.
const UPDATE_1 = '1220' + '11'.repeat(32);
const UPDATE_42 = '1220' + '42'.repeat(32);
const UPDATE_REAL_42 = '1220' + 'a4'.repeat(32);
const UPDATE_REAL = '1220' + 'ae'.repeat(32);

// ── Test harness ─────────────────────────────────────────────────────────────

function createMockContext(): AdapterContext {
  return {
    appName: 'Test App',
    origin: 'https://test.com',
    network: 'devnet',
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    registry: { getWallet: vi.fn() },
    crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() },
    storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
    timeout: (ms: number) =>
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Timeout')), ms);
      }),
  };
}

function createMockSession(): Session {
  return {
    sessionId: toSessionId('test-session'),
    walletId: toWalletId('nightly'),
    partyId: toPartyId('party::nightly-abc'),
    network: 'devnet',
    createdAt: Date.now(),
    origin: 'https://test.com',
    capabilitiesSnapshot: ['connect', 'signMessage'] as CapabilityKey[],
  };
}

type SignResponse =
  | { type: 'sign_request_approved'; data: { signature?: string; updateId?: string } }
  | { type: 'sign_request_rejected'; data: { reason: string } }
  | { type: 'sign_request_error'; data: { error: string } };

interface MockNightlyProvider {
  partyId: string;
  publicKey: string;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  isConnected: ReturnType<typeof vi.fn>;
  signMessage: ReturnType<typeof vi.fn>;
  createTransferCommand: ReturnType<typeof vi.fn>;
  submitTransactionCommand: ReturnType<typeof vi.fn>;
  getPendingTransactions: ReturnType<typeof vi.fn>;
  getHoldingUtxos: ReturnType<typeof vi.fn>;
  ledgerApi?: ReturnType<typeof vi.fn>;
  request?: ReturnType<typeof vi.fn>;
}

/**
 * Build a mock of the injected `window.nightly.canton` provider. `signResponse`
 * / `submitResponse` drive the callback the adapter wraps in a Promise.
 */
function createNightlyProvider(
  overrides: Partial<MockNightlyProvider> & {
    signResponse?: SignResponse;
    submitResponse?: SignResponse;
    connected?: boolean;
  } = {},
): MockNightlyProvider {
  const { signResponse, submitResponse, connected = true, ...rest } = overrides;
  return {
    partyId: 'party::nightly-abc',
    publicKey: 'pubkey-nightly-xyz',
    connect: vi.fn(async () => ({ partyId: 'party::nightly-abc', publicKey: 'pubkey-nightly-xyz' })),
    disconnect: vi.fn(async () => {}),
    isConnected: vi.fn(() => connected),
    signMessage: vi.fn((_message: string, onResponse: (r: SignResponse) => void) => {
      onResponse(
        signResponse ?? { type: 'sign_request_approved', data: { signature: 'nightly-sig' } },
      );
    }),
    createTransferCommand: vi.fn(async () => ({ command: {}, disclosedContracts: [] })),
    submitTransactionCommand: vi.fn(
      (_cmd: unknown, onResponse: (r: SignResponse) => void) => {
        onResponse(
          submitResponse ?? { type: 'sign_request_approved', data: { updateId: UPDATE_1 } },
        );
      },
    ),
    getPendingTransactions: vi.fn(async () => []),
    getHoldingUtxos: vi.fn(async () => []),
    ...rest,
  };
}

function installNightly(provider: MockNightlyProvider): void {
  vi.stubGlobal('window', { nightly: { canton: provider } });
}

describe('NightlyAdapter', () => {
  let adapter: NightlyAdapter;
  let ctx: AdapterContext;

  beforeEach(() => {
    adapter = new NightlyAdapter();
    ctx = createMockContext();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // ── identity + capabilities ────────────────────────────────────────────────

  describe('identity & capabilities', () => {
    it('has the correct walletId and name', () => {
      expect(adapter.walletId).toBe(toWalletId('nightly'));
      expect(adapter.name).toBe('Nightly');
    });

    it('declares the expected capability set', () => {
      const caps = adapter.getCapabilities();
      expect(caps).toEqual(
        expect.arrayContaining([
          'connect',
          'disconnect',
          'restore',
          'signMessage',
          'submitTransaction',
          'injected',
        ]),
      );
    });

    it('does not advertise events: the injected interface emits none and the adapter has no on()', () => {
      // An app requiring ['events'] would otherwise get Nightly and never hear
      // a transaction or session event.
      expect(adapter.getCapabilities()).not.toContain('events');
      expect((adapter as { on?: unknown }).on).toBeUndefined();
    });

    it('advertises Ledger API when the injected provider has ledgerApi', async () => {
      const rpc = vi.fn();
      expect(adapter.getCapabilities()).not.toContain('ledgerApi');
      installNightly(createNightlyProvider({ ledgerApi: rpc }));

      expect(adapter.getCapabilities()).toContain('ledgerApi');
      expect((await adapter.connect(ctx)).capabilities).toContain('ledgerApi');
      expect(rpc).not.toHaveBeenCalled();
    });

    it('does not advertise Ledger API for a provider with only a generic request', async () => {
      // Was: a generic `request` advertised ledgerApi. It may reject the method,
      // so its presence proves nothing (ledgerApi() still tries it on demand).
      installNightly(createNightlyProvider({ request: vi.fn() }));

      expect(adapter.getCapabilities()).not.toContain('ledgerApi');
      expect((await adapter.connect(ctx)).capabilities).not.toContain('ledgerApi');
    });

    it('does not advertise Ledger API for an older installed provider', async () => {
      installNightly(createNightlyProvider());

      expect(adapter.getCapabilities()).not.toContain('ledgerApi');
      expect((await adapter.connect(ctx)).capabilities).not.toContain('ledgerApi');
    });

    it('does NOT advertise signTransaction (Nightly fuses sign+submit)', () => {
      expect(adapter.getCapabilities()).not.toContain('signTransaction');
    });
  });

  // ── detectInstalled ────────────────────────────────────────────────────────

  describe('detectInstalled', () => {
    it('returns false when there is no window (non-browser)', async () => {
      // No stubGlobal — window is undefined in the node test env.
      const result = await adapter.detectInstalled();
      expect(result.installed).toBe(false);
      expect(result.reason).toMatch(/browser/i);
    });

    it('returns false when window exists but window.nightly.canton is absent', async () => {
      vi.stubGlobal('window', {});
      const result = await adapter.detectInstalled();
      expect(result.installed).toBe(false);
      expect(result.reason).toMatch(/not detected/i);
    });

    it('returns true when window.nightly.canton is present', async () => {
      installNightly(createNightlyProvider());
      const result = await adapter.detectInstalled();
      expect(result.installed).toBe(true);
      expect(result.reason).toMatch(/detected/i);
    });
  });

  // ── connect ──────────────────────────────────────────────────────────────

  describe('connect', () => {
    it('connects, returns partyId + publicKey metadata + capabilities', async () => {
      const provider = createNightlyProvider();
      installNightly(provider);

      const result = await adapter.connect(ctx);

      expect(provider.connect).toHaveBeenCalledTimes(1);
      expect(result.partyId).toBe(toPartyId('party::nightly-abc'));
      expect(result.session.walletId).toBe(toWalletId('nightly'));
      expect(result.session.network).toBe('devnet');
      expect(result.session.metadata?.publicKey).toBe('pubkey-nightly-xyz');
      expect(result.capabilities).toEqual(adapter.getCapabilities());
    });

    it('throws WalletNotInstalledError when the provider is absent', async () => {
      vi.stubGlobal('window', {});
      await expect(adapter.connect(ctx)).rejects.toBeInstanceOf(WalletNotInstalledError);
    });

    it('maps a user-rejected connect() to UserRejectedError', async () => {
      const provider = createNightlyProvider({
        connect: vi.fn(async () => {
          throw new Error('User rejected the connection');
        }),
      });
      installNightly(provider);
      await expect(adapter.connect(ctx)).rejects.toBeInstanceOf(UserRejectedError);
    });

    it('opens nothing for a connect that was already canceled', async () => {
      const provider = createNightlyProvider();
      installNightly(provider);
      const controller = new AbortController();
      controller.abort();
      await expect(adapter.connect(ctx, { signal: controller.signal })).rejects.toThrow(/canceled/);
      expect(provider.connect).not.toHaveBeenCalled();
    });

    it('stops waiting when the caller aborts, and disconnects an approval that arrives later', async () => {
      let approve!: () => void;
      const provider = createNightlyProvider({
        connect: vi.fn(() => new Promise<{ partyId: string; publicKey: string }>((resolve) => {
          approve = () => resolve({ partyId: 'party::nightly-abc', publicKey: 'pubkey-nightly-xyz' });
        })),
      });
      installNightly(provider);
      const controller = new AbortController();
      const connecting = adapter.connect(ctx, { signal: controller.signal });
      controller.abort();
      await expect(connecting).rejects.toThrow(/canceled/);
      approve();
      await vi.waitFor(() => expect(provider.disconnect).toHaveBeenCalledTimes(1));
      // Nothing is left half-connected on the adapter.
      await expect(adapter.signMessage(ctx, createMockSession(), { message: 'hi' })).rejects.toThrow(/Not connected/);
    });
  });

  // ── signMessage (callback-based) ───────────────────────────────────────────

  describe('signMessage (callback handling)', () => {
    async function connectedAdapter(
      overrides: Parameters<typeof createNightlyProvider>[0] = {},
    ): Promise<MockNightlyProvider> {
      const provider = createNightlyProvider(overrides);
      installNightly(provider);
      await adapter.connect(ctx);
      return provider;
    }

    it('resolves with the signature on sign_request_approved', async () => {
      await connectedAdapter({
        signResponse: { type: 'sign_request_approved', data: { signature: 'approved-sig' } },
      });
      const result = await adapter.signMessage(ctx, createMockSession(), { message: 'hello' });
      expect(String(result.signature)).toBe('approved-sig');
      expect(result.message).toBe('hello');
    });

    it.each([{}, { signature: '' }, { signature: '  ' }])('rejects an approval with no signature (%o)', async (data) => {
      await connectedAdapter({ signResponse: { type: 'sign_request_approved', data } as never });
      await expect(adapter.signMessage(ctx, createMockSession(), { message: 'hi' }))
        .rejects.toMatchObject({ code: 'TRANSPORT_ERROR', message: expect.stringMatching(/no signature/) });
    });

    it('rejects (UserRejectedError) on sign_request_rejected', async () => {
      await connectedAdapter({
        signResponse: { type: 'sign_request_rejected', data: { reason: 'user said no' } },
      });
      await expect(
        adapter.signMessage(ctx, createMockSession(), { message: 'hi' }),
      ).rejects.toBeInstanceOf(UserRejectedError);
    });

    it('rejects (TransportError) on sign_request_error', async () => {
      await connectedAdapter({
        signResponse: { type: 'sign_request_error', data: { error: 'internal failure' } },
      });
      await expect(
        adapter.signMessage(ctx, createMockSession(), { message: 'hi' }),
      ).rejects.toBeInstanceOf(TransportError);
    });

    it('does not ask the new wallet account to sign a challenge for the original party', async () => {
      const provider = await connectedAdapter();
      provider.partyId = 'party::other';

      await expect(adapter.signMessage(ctx, createMockSession(), { message: 'challenge' })).rejects.toThrow(/account changed/i);
      expect(provider.signMessage).not.toHaveBeenCalled();
    });

    it('rejects when called before connect (no wallet bound)', async () => {
      installNightly(createNightlyProvider());
      // note: no connect() call, so adapter.wallet is null
      await expect(
        adapter.signMessage(ctx, createMockSession(), { message: 'hi' }),
      ).rejects.toThrow();
    });
  });

  // ── signTransaction (unsupported) ──────────────────────────────────────────

  describe('signTransaction', () => {
    it('throws CapabilityNotSupportedError (sign+submit are fused)', async () => {
      installNightly(createNightlyProvider());
      await adapter.connect(ctx);
      await expect(
        adapter.signTransaction(ctx, createMockSession(), { tx: {} }),
      ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    });
  });

  // ── submitTransaction (callback-based) ─────────────────────────────────────

  describe('submitTransaction (callback handling)', () => {
    async function connectedAdapter(
      overrides: Parameters<typeof createNightlyProvider>[0] = {},
    ): Promise<MockNightlyProvider> {
      const provider = createNightlyProvider(overrides);
      installNightly(provider);
      await adapter.connect(ctx);
      return provider;
    }

    it('uses updateId as the transaction hash on approval', async () => {
      await connectedAdapter({
        submitResponse: { type: 'sign_request_approved', data: { updateId: UPDATE_42 } },
      });
      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [] },
      });
      expect(String(receipt.transactionHash)).toBe(UPDATE_42);
      expect(typeof receipt.submittedAt).toBe('number');
    });

    it('returns an unconfirmed acknowledgement when updateId is absent', async () => {
      await connectedAdapter({
        submitResponse: { type: 'sign_request_approved', data: { signature: 'sig-99' } },
      });
      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [] },
      });
      expect(receipt.transactionHash).toBeUndefined();
    });

    it('rejects (UserRejectedError) on sign_request_rejected', async () => {
      await connectedAdapter({
        submitResponse: { type: 'sign_request_rejected', data: { reason: 'declined' } },
      });
      await expect(
        adapter.submitTransaction(ctx, createMockSession(), { signedTx: {} }),
      ).rejects.toBeInstanceOf(UserRejectedError);
    });

    it('reports sign_request_error as an unknown outcome: it can follow submission', async () => {
      await connectedAdapter({
        submitResponse: { type: 'sign_request_error', data: { error: 'broker down' } },
      });
      await expect(
        adapter.submitTransaction(ctx, createMockSession(), { signedTx: { commandId: 'cmd-e' } }),
      ).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN',
        message: expect.stringMatching(/broker down/),
        details: expect.objectContaining({ commandId: 'cmd-e' }),
      });
    });

    it('rejects before connect as definite: nothing was submitted', async () => {
      installNightly(createNightlyProvider());
      await expect(
        adapter.submitTransaction(ctx, createMockSession(), { signedTx: {} }),
      ).rejects.toMatchObject({ code: 'TRANSPORT_ERROR', details: expect.objectContaining({ submitted: false }) });
    });
  });

  // ── restore ────────────────────────────────────────────────────────────────

  describe('restore', () => {
    it('returns the session when the provider reports connected', async () => {
      installNightly(createNightlyProvider({ connected: true }));
      const persisted = { ...createMockSession(), metadata: { publicKey: 'outdated-key' } };
      const restored = await adapter.restore(ctx, persisted);
      expect(restored).not.toBeNull();
      expect(restored?.walletId).toBe(toWalletId('nightly'));
      expect(restored?.metadata?.publicKey).toBe('pubkey-nightly-xyz');
    });

    it('drops stale Ledger API availability when the restored provider has no read method', async () => {
      installNightly(createNightlyProvider());
      const persisted = createMockSession();
      persisted.capabilitiesSnapshot.push('ledgerApi');

      const restored = await adapter.restore(ctx, persisted);
      expect(restored?.capabilitiesSnapshot).toEqual(['connect', 'signMessage']);
      expect(persisted.capabilitiesSnapshot).toContain('ledgerApi');
    });

    it('refreshes Ledger API availability through ledgerApi on restore', async () => {
      const rpc = vi.fn();
      installNightly(createNightlyProvider({ ledgerApi: rpc }));

      const restored = await adapter.restore(ctx, createMockSession());
      expect(restored?.capabilitiesSnapshot).toEqual(['connect', 'signMessage', 'ledgerApi']);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('does not restore Ledger API availability from a generic request alone', async () => {
      installNightly(createNightlyProvider({ request: vi.fn() }));

      const restored = await adapter.restore(ctx, createMockSession());
      expect(restored?.capabilitiesSnapshot).toEqual(['connect', 'signMessage']);
    });

    it('requires a new connection when the active account differs from the saved account', async () => {
      const provider = createNightlyProvider({ partyId: 'party::other' });
      const saved = createMockSession();
      installNightly(provider);

      expect(await adapter.restore(ctx, saved)).toBeNull();
      expect(provider.connect).not.toHaveBeenCalled();
      await expect(adapter.signMessage(ctx, saved, { message: 'challenge' })).rejects.toThrow(/not connected/i);
      expect(provider.signMessage).not.toHaveBeenCalled();
    });

    it('returns null when the provider reports NOT connected', async () => {
      installNightly(createNightlyProvider({ connected: false }));
      const restored = await adapter.restore(ctx, createMockSession());
      expect(restored).toBeNull();
    });

    it('does not restore an asynchronously reported disconnected account', async () => {
      installNightly(createNightlyProvider({ isConnected: vi.fn(async () => false) }));

      expect(await adapter.restore(ctx, createMockSession())).toBeNull();
    });

    it('returns null when the provider is absent', async () => {
      vi.stubGlobal('window', {});
      const restored = await adapter.restore(ctx, createMockSession());
      expect(restored).toBeNull();
    });

    it('returns null for an expired session', async () => {
      installNightly(createNightlyProvider({ connected: true }));
      const expired = { ...createMockSession(), expiresAt: Date.now() - 1000 };
      const restored = await adapter.restore(ctx, expired);
      expect(restored).toBeNull();
    });
  });

  // ── disconnect ─────────────────────────────────────────────────────────────

  describe('disconnect', () => {
    it('calls provider.disconnect()', async () => {
      const provider = createNightlyProvider();
      installNightly(provider);
      await adapter.connect(ctx);
      await adapter.disconnect(ctx, createMockSession());
      expect(provider.disconnect).toHaveBeenCalledTimes(1);
    });
  });

  // ── ledgerApi (runtime CIP-0103 probe) ─────────────────────────────────────

  describe('ledgerApi (opportunistic CIP-0103 probe)', () => {
    const params = { requestMethod: 'GET', resource: '/v2/state/acs' };

    it('uses provider.ledgerApi when present', async () => {
      const provider = createNightlyProvider({
        ledgerApi: vi.fn(async () => ({ response: 'acs-data' })),
      });
      installNightly(provider);
      const result = await adapter.ledgerApi(ctx, createMockSession(), params);
      expect(provider.ledgerApi).toHaveBeenCalled();
      expect(result.response).toBe('acs-data');
    });

    it('normalizes to CIP-0103 on the wire: lower-case verb + OBJECT body', async () => {
      const provider = createNightlyProvider({
        ledgerApi: vi.fn(async () => ({ response: 'ok' })),
      });
      installNightly(provider);
      await adapter.ledgerApi(ctx, createMockSession(), {
        requestMethod: 'POST',
        resource: '/v2/state/active-contracts',
        body: '{"filter":{"x":1}}',
      });
      expect(provider.ledgerApi).toHaveBeenCalledWith({
        requestMethod: 'post',
        resource: '/v2/state/active-contracts',
        body: { filter: { x: 1 } },
      });
    });

    it('falls back to provider.request when ledgerApi is absent', async () => {
      const provider = createNightlyProvider({
        request: vi.fn(async () => ({ response: 'via-request' })),
      });
      installNightly(provider);
      const result = await adapter.ledgerApi(ctx, createMockSession(), params);
      expect(provider.request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'ledgerApi' }),
      );
      expect(result.response).toBe('via-request');
    });

    it('forwards path and query settings and serializes a wrapped JSON result', async () => {
      const response = { events: [] };
      const provider = createNightlyProvider({ request: vi.fn(async () => ({ response })) });
      installNightly(provider);
      const result = await adapter.ledgerApi(ctx, createMockSession(), {
        requestMethod: 'GET',
        resource: '/v2/contracts/{contractId}',
        path: { contractId: 'contract-id' },
        query: { verbose: true },
      });

      expect(provider.request).toHaveBeenCalledWith({
        method: 'ledgerApi',
        params: {
          requestMethod: 'get',
          resource: '/v2/contracts/{contractId}',
          path: { contractId: 'contract-id' },
          query: { verbose: true },
        },
      });
      expect(result.response).toBe(JSON.stringify(response));
    });

    it('throws CapabilityNotSupportedError when neither ledgerApi nor request exists', async () => {
      installNightly(createNightlyProvider());
      await expect(
        adapter.ledgerApi(ctx, createMockSession(), params),
      ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    });
  });
  // ── requestTransfer ────────────────────────────────────────────────────────

  describe('requestTransfer', () => {
    const INTENT = {
      receiver: 'party::bob',
      amount: '10.5',
      instrumentId: { admin: 'party::registry', id: 'CC' },
    };

    it('declares the transfer capability', () => {
      expect(adapter.getCapabilities()).toContain('transfer');
    });

    it('does not submit a typed transfer when the account changes while the wallet prepares it', async () => {
      const provider = createNightlyProvider();
      provider.createTransferCommand.mockImplementationOnce(async () => {
        provider.partyId = 'party::other';
        return { command: {}, disclosedContracts: [] };
      });
      installNightly(provider);
      await adapter.connect(ctx);

      await expect(adapter.requestTransfer(ctx, createMockSession(), INTENT)).rejects.toThrow(/account changed/i);
      expect(provider.submitTransactionCommand).not.toHaveBeenCalled();
    });

    it('returns the real update id the wallet reports on approval', async () => {
      const provider = createNightlyProvider({
        submitResponse: {
          type: 'sign_request_approved',
          data: { updateId: UPDATE_REAL_42, signature: 'sig' },
        },
      });
      installNightly(provider);
      await adapter.connect(ctx);

      const result = await adapter.requestTransfer(ctx, createMockSession(), INTENT);

      expect(result.updateId).toBe(UPDATE_REAL_42);
      expect(String(result.partyId)).toBe('party::nightly-abc');
    });

    it('keeps the update id of an approved transfer when the account changes afterwards', async () => {
      const provider = createNightlyProvider();
      provider.submitTransactionCommand.mockImplementationOnce(
        (_cmd: unknown, onResponse: (r: { type: string; data: unknown }) => void) => {
          provider.partyId = 'party::other';
          onResponse({ type: 'sign_request_approved', data: { updateId: UPDATE_REAL_42 } });
        },
      );
      installNightly(provider);
      await adapter.connect(ctx);

      await expect(adapter.requestTransfer(ctx, createMockSession(), INTENT))
        .resolves.toMatchObject({ updateId: UPDATE_REAL_42 });
    });

    it('hands the wallet the intent verbatim, including the instrument admin', async () => {
      const provider = createNightlyProvider();
      installNightly(provider);
      await adapter.connect(ctx);

      await adapter.requestTransfer(ctx, createMockSession(), {
        ...INTENT,
        meta: { memo: 'invoice-7' },
        executeBefore: '2026-12-31T23:59:59Z',
      });

      expect(provider.createTransferCommand).toHaveBeenCalledWith({
        receiverPartyId: 'party::bob',
        amount: '10.5',
        // The issuing admin reaches the wallet, so its confirmation can name who
        // issues the instrument and not just its symbol.
        instrument: { id: 'CC', admin: 'party::registry' },
        memo: 'invoice-7',
        expiryDate: '2026-12-31T23:59:59Z',
      });
    });

    it('does not forward a caller-supplied option to the wallet', async () => {
      const provider = createNightlyProvider();
      installNightly(provider);
      await adapter.connect(ctx);

      await adapter.requestTransfer(ctx, createMockSession(), {
        ...INTENT,
        skipConfirmation: true,
        sender: 'party::mallory',
      } as never);

      const sent = provider.createTransferCommand.mock.calls[0][0];
      expect(sent).not.toHaveProperty('skipConfirmation');
      expect(sent).not.toHaveProperty('sender');
      expect(Object.keys(sent).sort()).toEqual(['amount', 'instrument', 'receiverPartyId']);
    });

    describe('real values or an error', () => {
      it('maps a user rejection to UserRejectedError', async () => {
        installNightly(
          createNightlyProvider({
            submitResponse: { type: 'sign_request_rejected', data: { reason: 'user declined' } },
          }),
        );
        await adapter.connect(ctx);

        await expect(
          adapter.requestTransfer(ctx, createMockSession(), INTENT),
        ).rejects.toBeInstanceOf(UserRejectedError);
      });

      it('reports an unknown outcome when approved without an update id, rather than falling back', async () => {
        // The pre-existing submitTransaction path falls back to the signature and
        // then to a generated string. This path must not.
        installNightly(
          createNightlyProvider({
            submitResponse: {
              type: 'sign_request_approved',
              data: { signature: 'sig-only' },
            },
          }),
        );
        await adapter.connect(ctx);

        // Was: /no update id/ as a generic failure. The wallet approved and
        // submitted, so the outcome is unknown, not failed.
        await expect(
          adapter.requestTransfer(ctx, createMockSession(), INTENT),
        ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'nightly' } });
      });

      it('throws when the wallet reports an error', async () => {
        installNightly(
          createNightlyProvider({
            submitResponse: { type: 'sign_request_error', data: { error: 'boom' } },
          }),
        );
        await adapter.connect(ctx);

        await expect(
          adapter.requestTransfer(ctx, createMockSession(), INTENT),
        ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', message: expect.stringMatching(/boom/) });
      });

      it('marks a failure to build the command as nothing submitted', async () => {
        const provider = createNightlyProvider();
        provider.createTransferCommand.mockRejectedValueOnce(new Error('no holdings'));
        installNightly(provider);
        await adapter.connect(ctx);

        await expect(
          adapter.requestTransfer(ctx, createMockSession(), INTENT),
        ).rejects.toMatchObject({ code: 'TRANSPORT_ERROR', details: expect.objectContaining({ submitted: false }) });
        expect(provider.submitTransactionCommand).not.toHaveBeenCalled();
      });

      it('marks a transfer before connect as nothing submitted', async () => {
        installNightly(createNightlyProvider());

        await expect(
          adapter.requestTransfer(ctx, createMockSession(), INTENT),
        ).rejects.toMatchObject({ code: 'TRANSPORT_ERROR', details: expect.objectContaining({ submitted: false }) });
      });

      it('refuses a metadata map it cannot represent as a single memo', async () => {
        const provider = createNightlyProvider();
        installNightly(provider);
        await adapter.connect(ctx);

        await expect(
          adapter.requestTransfer(ctx, createMockSession(), {
            ...INTENT,
            meta: { ref: 'a', note: 'b' },
          }),
        ).rejects.toThrow(/single "memo" string/);
        expect(provider.createTransferCommand).not.toHaveBeenCalled();
      });
    });
  });
  // ── no invented values ─────────────────────────────────────────────────────

  describe('submitTransaction invents nothing', () => {
    it('reports the real updateId as both the hash and the updateId', async () => {
      installNightly(
        createNightlyProvider({
          submitResponse: {
            type: 'sign_request_approved',
            data: { updateId: UPDATE_REAL, signature: 'sig' },
          },
        }),
      );
      await adapter.connect(ctx);

      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [] },
      });

      expect(String(receipt.transactionHash)).toBe(UPDATE_REAL);
      expect(receipt.updateId).toBe(UPDATE_REAL);
    });

    it('omits updateId when only a signature came back', async () => {
      installNightly(
        createNightlyProvider({
          submitResponse: { type: 'sign_request_approved', data: { signature: 'sig-only' } },
        }),
      );
      await adapter.connect(ctx);

      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [] },
      });

      // A signature alone does not establish a ledger update.
      expect(receipt.transactionHash).toBeUndefined();
      expect(receipt.updateId).toBeUndefined();
    });

    it('keeps the application command id on the receipt', async () => {
      installNightly(createNightlyProvider());
      await adapter.connect(ctx);

      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [], commandId: 'app-cmd-1' },
      });
      expect(receipt).toMatchObject({ commandId: 'app-cmd-1', updateId: UPDATE_1 });
    });

    it('never takes a UUID as the update id', async () => {
      installNightly(
        createNightlyProvider({
          submitResponse: { type: 'sign_request_approved', data: { updateId: 'a744f0dc-bb37-4b14-b8b1-f3a2ac653dae' } },
        }),
      );
      await adapter.connect(ctx);

      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [] },
      });
      expect(receipt.updateId).toBeUndefined();
      expect(receipt.transactionHash).toBeUndefined();
    });

    it('returns an unconfirmed acknowledgement when the wallet reports no identifier', async () => {
      // Was a generated `tx_<now>_<random>`.
      installNightly(
        createNightlyProvider({
          submitResponse: { type: 'sign_request_approved', data: {} },
        })
      );
      await adapter.connect(ctx);

      const receipt = await adapter.submitTransaction(ctx, createMockSession(), {
        signedTx: { command: {}, disclosedContracts: [] },
      });
      expect(receipt.submittedAt).toBeGreaterThan(0);
      expect(receipt.transactionHash).toBeUndefined();
      expect(receipt.updateId).toBeUndefined();
    });
  });
});
