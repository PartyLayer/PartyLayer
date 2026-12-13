/**
 * The adapter against Loop 0.18's own CIP-0103 provider.
 *
 * `createLoopCip103Provider` and `createTransactionHandlers` are the vendor's
 * real code (the unbundled dist/cip103 modules of the installed SDK). Only the
 * bridge beneath them, which talks to Loop's servers and WebSocket, is faked. So
 * these tests check the adapter's reading of errors against what the vendor
 * actually raises, and where.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { AdapterContext, PersistedSession, Session } from '@partylayer/core';

const vendor = vi.hoisted(() => ({
  init: vi.fn(), connect: vi.fn(), autoConnect: vi.fn(), logout: vi.fn(), getCip103Provider: vi.fn(),
}));
const dist = dirname(createRequire(import.meta.url).resolve('@fivenorth/loop-sdk'));
const fromVendor = (file: string) => import(/* @vite-ignore */ join(dist, file));
// The adapter's error classes must be the ones the unbundled vendor modules
// throw, as they are in the shipped bundle.
vi.mock('@fivenorth/loop-sdk', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@fivenorth/loop-sdk');
  return { ...actual, ...(await fromVendor('errors.js')), loop: vendor };
});

const context = (): AdapterContext => ({
  network: 'devnet', appName: 'Test application', origin: 'https://dapp.example',
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  registry: { getWallet: vi.fn() }, storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() }, timeout: vi.fn(),
});
const saved = (): PersistedSession => ({
  sessionId: 'session' as Session['sessionId'], walletId: 'loop' as Session['walletId'],
  partyId: 'alice::ns' as Session['partyId'], network: 'devnet', origin: 'https://dapp.example',
  createdAt: Date.now(), capabilitiesSnapshot: ['connect', 'ledgerApi'],
});
const command = { CreateCommand: { templateId: '#pkg:Module:Template', createArguments: {} } };
const vendorAccount = {
  party_id: 'alice::ns', public_key: 'pk',
  cip103: {
    primary: true, partyId: 'alice::ns', publicKey: 'pk', hint: 'alice', namespace: 'ns',
    status: 'allocated', networkId: 'canton:devnet', signingProviderId: 'loop',
  },
};

describe('Loop adapter on the vendor CIP-0103 provider', () => {
  let Adapter: typeof import('./loop-adapter').LoopAdapter;
  let errors: Record<string, new (...args: never[]) => Error>;
  let legacy: Record<string, unknown>;
  let bridge: Record<string, ReturnType<typeof vi.fn>>;
  let account: () => Promise<unknown>;
  let adapter: InstanceType<typeof Adapter>;

  const submit = (commandId: string) =>
    adapter.submitTransaction(context(), saved(), { signedTx: { commands: [command], commandId } }).catch(error => error);

  beforeEach(async () => {
    // No vi.resetModules(): the mocked SDK must keep exporting the same error
    // classes the vendor modules throw. The adapter's page state is the global
    // runtime, cleared here.
    vi.resetAllMocks();
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('@partylayer/adapter-loop/runtimes@1')];
    localStorage.clear();
    legacy = { party_id: 'alice::ns', public_key: 'pk', getAccount: vi.fn().mockResolvedValue({}) };
    account = async () => vendorAccount;
    errors = await fromVendor('errors.js');
    const { createLoopCip103Provider } = await fromVendor('cip103/loop-adapter.js');
    bridge = {
      restore: vi.fn(async () => {}),
      account: vi.fn(() => account()),
      providerStatus: vi.fn(async () => ({ network_id: 'canton:devnet', signing_provider_id: 'loop', is_network_connected: true })),
      connect: vi.fn(async () => { vendor.init.mock.calls[0][0].onAccept(legacy); }),
      disconnect: vi.fn(async () => {}),
      submitTransaction: vi.fn(),
      ledgerApi: vi.fn(),
      signMessage: vi.fn(),
      onSessionChanged: vi.fn(),
    };
    vendor.getCip103Provider.mockReturnValue(createLoopCip103Provider({ walletUrl: 'https://wallet.example', ...bridge }));
    Adapter = (await import('./loop-adapter')).LoopAdapter;
    adapter = new Adapter();
    await adapter.connect(context());
  });

  // ── Loop's ledger health check is advisory ──

  it.each([
    ['fails', () => Promise.reject(new Error('Provider status unavailable'))],
    ['reports the ledger unreachable', async () => ({
      network_id: 'canton:devnet', signing_provider_id: 'loop', is_network_connected: false, network_reason: 'ledger down',
    })],
  ])('restores and connects while the health check %s', async (_name, status) => {
    bridge.providerStatus.mockImplementation(status);
    const restored = new Adapter();
    expect(await restored.restore(context(), saved())).toMatchObject({ partyId: 'alice::ns' });
    await expect(new Adapter().connect(context())).resolves.toMatchObject({ partyId: 'alice::ns' });
    expect(vendor.logout).not.toHaveBeenCalled();
    expect(bridge.disconnect).not.toHaveBeenCalled();
  });

  it('still refuses to restore a session Loop no longer authorizes', async () => {
    account = async () => null;
    expect(await new Adapter().restore(context(), saved())).toBeNull();
  });

  // ── Loop's signed event ──

  it('reports Loop\'s signed event as signed, with its signature', async () => {
    const events = vi.fn(); adapter.on('txStatus', events);
    bridge.submitTransaction.mockImplementationOnce(async (_payload: unknown, progress: (data: unknown) => boolean) => {
      progress({ status: 'signed', signature: 'sig', party: 'alice::ns', signed_by: 'ns' });
      return new Promise(() => {});
    });
    void submit('cmd-sign');
    await vi.waitFor(() => expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'signed' })));
    expect(events).toHaveBeenCalledWith(expect.objectContaining({
      status: 'signed', commandId: 'cmd-sign', payload: { signature: 'sig', signedBy: 'ns', party: 'alice::ns' },
    }));
    expect(events.mock.calls.map(([event]) => event.status)).toEqual(['pending', 'signed']);
  });

  // ── One adapter instance shared by several clients ──

  it('lets a second restore on the same adapter join the first instead of answering null', async () => {
    let release: (() => void) | undefined;
    bridge.restore.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const shared = new Adapter();
    const first = shared.restore(context(), saved());
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const second = shared.restore(context(), { ...saved(), sessionId: 'other-client' as Session['sessionId'] });
    release?.();
    await expect(first).resolves.toMatchObject({ partyId: 'alice::ns', sessionId: 'session' });
    await expect(second).resolves.toMatchObject({ partyId: 'alice::ns', sessionId: 'other-client' });
  });

  it('does not join a restore of a different party', async () => {
    let release: (() => void) | undefined;
    bridge.restore.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const shared = new Adapter();
    const first = shared.restore(context(), saved());
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(await shared.restore(context(), { ...saved(), partyId: 'bob::ns' as Session['partyId'] })).toBeNull();
    release?.();
    await expect(first).resolves.toMatchObject({ partyId: 'alice::ns' });
  });

  // ── Failures before anything is sent are definite ──

  it.each([
    ['a session check that fails with 503', 'Session verification failed with status 503.'],
    ['an invalid session check response', 'Invalid session verification response.'],
    ['a fetch that fails (Chromium)', 'Failed to fetch'],
    ['a fetch that fails (WebKit)', 'Load failed'],
  ])('reports %s in the account step as a preparation failure', async (_name, message) => {
    account = async () => { throw message.includes('etch') || message === 'Load failed' ? new TypeError(message) : new Error(message); };
    const error = await submit('cmd-account');
    expect(bridge.submitTransaction).not.toHaveBeenCalled();
    expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false, transactionStatus: 'failed' } });
    expect(error.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it.each([
    'Not connected.',
    'Failed to reconnect to ticket server.',
    'Cannot reconnect without a known ticket.',
    'SDK not connected. Call connect() and wait for acceptance first.',
  ])('reports "%s" from the send step as a preparation failure', async message => {
    bridge.submitTransaction.mockRejectedValueOnce(new Error(message));
    const error = await submit('cmd-send');
    expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false } });
    expect(error.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it('keeps any other failure after the request started as an unknown outcome', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RequestTimeoutError(300_000 as never));
    expect(await submit('cmd-timeout')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-timeout' } });
    bridge.submitTransaction.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await submit('cmd-other')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-other' } });
  });

  // The vendor raises PopupClosedError when the window is closed and no
  // `signed` frame has arrived yet. The signature travels through Loop's server
  // to this page's WebSocket, separately from the window, so the window can be
  // closed after signing before the frame arrives. That does not prove the
  // command was not signed; Loop itself reports it as -32002, not 4001.
  it('keeps a closed signing window as an unknown outcome', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(new errors.PopupClosedError());
    expect(await submit('cmd-closed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-closed' } });
  });

  // ── A command id that Loop refuses because this page already used it ──

  it('reports a retry of a command refused before signing as a preparation failure, without sending it', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RejectRequestError('User rejected' as never));
    expect(await submit('cmd-refused')).toMatchObject({ code: 'USER_REJECTED', details: { submitted: false } });
    const retry = await submit('cmd-refused');
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
    expect(retry).toMatchObject({
      details: { stage: 'prepare', submitted: false, reusedCommandId: 'cmd-refused' },
      message: expect.stringMatching(/new command id/),
    });
    expect(retry.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it('reports a retry of a command that failed before it was sent as a preparation failure', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(new Error('Failed to reconnect to ticket server.'));
    expect(await submit('cmd-unsent')).toMatchObject({ details: { stage: 'prepare', submitted: false } });
    expect(await submit('cmd-unsent')).toMatchObject({ details: { stage: 'prepare', reusedCommandId: 'cmd-unsent' } });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps a retry of a command whose outcome is unknown as unknown', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RequestTimeoutError(300_000 as never));
    expect(await submit('cmd-maybe')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(await submit('cmd-maybe')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-maybe' } });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps an id unknown once any call with it may have committed, even if a later call fails before sending', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(new errors.RequestTimeoutError(300_000 as never));
    expect(await submit('cmd-mixed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    // Fails in the account step, before Loop checks the id: definite for this call only.
    account = async () => { throw new Error('Session verification failed with status 503.'); };
    expect(await submit('cmd-mixed')).toMatchObject({ details: { stage: 'prepare', submitted: false } });
    account = async () => vendorAccount;
    expect(await submit('cmd-mixed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-mixed' } });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
  });

  // A server `reject_request` after the send can carry any code: Loop maps
  // `DISCONNECTED` to 4900 (dist/index.js:2529). Only Loop's own validation
  // messages prove the request was never sent.
  it.each([
    ['DISCONNECTED after signing', true, () => new errors.RejectRequestError('Wallet app disconnected' as never, 'DISCONNECTED' as never)],
    ['a numeric 4900 after signing', true, () => Object.assign(new Error('Wallet app disconnected'), { code: 4900 })],
    ['DISCONNECTED with no progress frame', false, () => new errors.RejectRequestError('Wallet app disconnected' as never, 'DISCONNECTED' as never)],
    ['a server -32602 with no progress frame', false, () => Object.assign(new Error('bad command'), { code: -32602 })],
    ['a server 4200 with no progress frame', false, () => Object.assign(new Error('unsupported'), { code: 4200 })],
    ['a validation message after signing', true, () => Object.assign(new Error('Invalid provider request'), { code: -32600 })],
  ])('keeps %s as an unknown outcome, never a preparation failure', async (_name, signed, failure) => {
    bridge.submitTransaction.mockImplementationOnce(async (_payload: unknown, progress: (data: unknown) => boolean) => {
      if (signed) progress({ status: 'signed', signature: 'sig', party: 'alice::ns', signed_by: 'ns' });
      throw failure();
    });
    const error = await submit('cmd-disc');
    expect(error).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-disc' } });
    expect(error.details.stage).toBeUndefined();
    // The id may have committed, so a retry stays unknown and is not sent.
    expect(await submit('cmd-disc')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(bridge.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps Loop\'s own reinitialized-provider refusal a preparation failure', async () => {
    bridge.submitTransaction.mockRejectedValueOnce(
      Object.assign(new Error('Loop was reinitialized; reload before using this provider'), { code: 4900 }),
    );
    const error = await submit('cmd-reinit');
    expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false } });
    expect(error.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
  });

  it('keeps a retry after a signed-then-refused command unknown', async () => {
    bridge.submitTransaction.mockImplementationOnce(async (_payload: unknown, progress: (data: unknown) => boolean) => {
      progress({ status: 'signed', signature: 'sig', party: 'alice::ns', signed_by: 'ns' });
      throw new errors.RejectRequestError('rejected after signing' as never);
    });
    expect(await submit('cmd-signed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(await submit('cmd-signed')).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });
  // ── Typed transfer and message signing, through Loop's own legacy Provider ──

  describe('legacy Provider calls', () => {
    const PREPARED = {
      actAs: ['alice::ns'], readAs: ['alice::ns'], synchronizerId: 'sync::1',
      commands: [{ ExerciseCommand: { templateId: '#t:M:T', choice: 'TransferFactory_Transfer' } }],
      disclosedContracts: [], packageIdSelectionPreference: [],
    };
    const UPDATE_ID = `1220${'d'.repeat(64)}`;
    const intent = { receiver: 'bob::ns', amount: '1', instrumentId: { id: 'Amulet', admin: 'dso::ns' } };
    let ws: { readyState: number; send: ReturnType<typeof vi.fn> };
    let connection: { ws: typeof ws | null; prepareTransfer: ReturnType<typeof vi.fn>; reconnect: ReturnType<typeof vi.fn> };
    let popup: { closed: boolean };
    let provider: { handleResponse: (message: unknown) => void; rejectPendingRequests: (code: string, message: string) => void };
    let quiet: Array<{ mockRestore: () => void }>;

    beforeEach(async () => {
      const { Provider } = await fromVendor('provider.js');
      ws = { readyState: WebSocket.OPEN, send: vi.fn() };
      connection = { ws, prepareTransfer: vi.fn().mockResolvedValue(PREPARED), reconnect: vi.fn() };
      popup = { closed: false };
      provider = new Provider({
        connection, party_id: 'alice::ns', public_key: 'pk', auth_token: 'token', hooks: { onRequestStart: () => popup },
      });
      (adapter as unknown as { currentProvider: unknown }).currentProvider = provider;
      // Loop's Provider logs every frame and failure to the console.
      quiet = [vi.spyOn(console, 'log').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      for (const spy of quiet) spy.mockRestore();
    });

    /** Start a transfer and wait until Loop has written it to the WebSocket. */
    const start = async () => {
      const outcome = adapter.requestTransfer(context(), saved() as Session, intent as never).catch(error => error);
      for (let i = 0; i < 20 && ws.send.mock.calls.length === 0; i++) await vi.advanceTimersByTimeAsync(0);
      const request = ws.send.mock.calls.length ? JSON.parse(ws.send.mock.calls[0][0]) : undefined;
      return { outcome, request };
    };
    const reply = async (message: Record<string, unknown>) => {
      provider.handleResponse(message);
      await vi.advanceTimersByTimeAsync(300);
    };

    it('returns the update id once the wallet commits, and sends the prepared command with a command id', async () => {
      const { outcome, request } = await start();
      expect(request).toMatchObject({ type: 'run_transaction', payload: { ...PREPARED, execution_mode: 'wait', commandId: expect.any(String) } });
      const commandId = request.payload.commandId;
      await reply({ request_id: request.request_id, type: 'transaction_completed', payload: {
        command_id: commandId, update_id: UPDATE_ID, update_data: { updateId: UPDATE_ID, offset: 9 }, status: 'succeeded',
      } });
      expect(await outcome).toEqual({ updateId: UPDATE_ID, commandId, completionOffset: 9, partyId: 'alice::ns' });
      expect(ws.send).toHaveBeenCalledTimes(1);
    });

    it('reports a timeout after the wallet received the transfer as an unknown outcome, never TIMEOUT', async () => {
      const { outcome, request } = await start();
      await vi.advanceTimersByTimeAsync(300_000);
      const error = await outcome;
      expect(error).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: request.payload.commandId } });
      expect(ws.send).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the signing window is closed', async () => { popup.closed = true; await vi.advanceTimersByTimeAsync(300); }],
      ['Loop ends the session', async () => { provider.rejectPendingRequests('SESSION_EXPIRED', 'Wallet session ended'); await vi.advanceTimersByTimeAsync(300); }],
    ])('reports an unknown outcome when %s after sending', async (_name, end) => {
      const { outcome, request } = await start();
      await end();
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: request.payload.commandId } });
    });

    it('reports the wallet refusing before signing as USER_REJECTED', async () => {
      const events = vi.fn(); adapter.on('txStatus', events);
      const { outcome, request } = await start();
      await reply({ request_id: request.request_id, type: 'reject_request', payload: { message: 'User rejected the request' } });
      expect(await outcome).toMatchObject({
        code: 'USER_REJECTED', details: { submitted: false, transactionStatus: 'rejected', commandId: request.payload.commandId },
      });
      expect(events).toHaveBeenCalledWith(expect.objectContaining({ status: 'rejected', commandId: request.payload.commandId }));
    });

    it('reports a refusal after a signed frame as an unknown outcome', async () => {
      const { outcome, request } = await start();
      provider.handleResponse({ type: 'transaction_progress', payload: { request_id: request.request_id, status: 'signed' } });
      await reply({ request_id: request.request_id, type: 'reject_request', payload: { message: 'Submission failed' } });
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: request.payload.commandId } });
    });

    it.each([
      ['a string', 'sig-string', 'sig-string'],
      ['an object', { signature: 'sig-object' }, 'sig-object'],
    ])('returns the message signature when Loop answers with %s', async (_name, answer, expected) => {
      const signing = adapter.signMessage(context(), saved() as Session, { message: 'hello' });
      for (let i = 0; i < 20 && ws.send.mock.calls.length === 0; i++) await vi.advanceTimersByTimeAsync(0);
      const request = JSON.parse(ws.send.mock.calls[0][0]);
      expect(request).toMatchObject({ type: 'sign_raw_message', payload: 'hello' });
      await reply({ request_id: request.request_id, type: 'sign_raw_message_response', payload: answer });
      await expect(signing).resolves.toMatchObject({ signature: expected, partyId: 'alice::ns', message: 'hello' });
    });

    it('refuses a message signature answer without a signature', async () => {
      const signing = adapter.signMessage(context(), saved() as Session, { message: 'hello' }).catch(error => error);
      for (let i = 0; i < 20 && ws.send.mock.calls.length === 0; i++) await vi.advanceTimersByTimeAsync(0);
      const request = JSON.parse(ws.send.mock.calls[0][0]);
      await reply({ request_id: request.request_id, type: 'sign_raw_message_response', payload: { status: 'ok' } });
      expect(await signing).toMatchObject({ message: expect.stringMatching(/invalid message signature/) });
    });

    it('reports a failed preparation as a preparation failure, without contacting the wallet', async () => {
      connection.prepareTransfer.mockRejectedValueOnce(new Error('Insufficient balance'));
      const { outcome } = await start();
      expect(await outcome).toMatchObject({ details: { stage: 'prepare', submitted: false }, message: expect.stringMatching(/Insufficient balance/) });
      expect(ws.send).not.toHaveBeenCalled();
    });

    it('reports a WebSocket that cannot reconnect as a preparation failure', async () => {
      ws.readyState = WebSocket.CLOSED;
      connection.reconnect.mockRejectedValueOnce(new Error('Failed to reconnect to ticket server.'));
      const { outcome } = await start();
      const error = await outcome;
      expect(error).toMatchObject({ details: { stage: 'prepare', submitted: false } });
      expect(error.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
      expect(ws.send).not.toHaveBeenCalled();
    });
  });
});
