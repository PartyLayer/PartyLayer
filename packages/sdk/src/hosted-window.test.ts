// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider } from '@partylayer/core';
import { mapUnknownErrorToPartyLayerError } from '@partylayer/core';
import { walleyHostedAdapterFactory } from './hosted-walley';
import { guardHostedProvider } from './hosted-window';
import { cauriHostedAdapterFactory } from './hosted-cauri';
import { createSupanovaHostedAdapter } from './hosted-supanova';
import { createOneSwapHostedAdapter } from './hosted-wallet-profiles';
import { NativeConnectionOwner } from './native-owner';
import { submitViaPrepareExecute } from './prepare-execute';

function fakeWindow() {
  return {
    closed: false,
    postMessage: vi.fn(),
    focus: vi.fn(),
    location: { href: '', replace: vi.fn() },
    close() { this.closed = true; },
  };
}
type FakeWindow = ReturnType<typeof fakeWindow>;

function post(source: FakeWindow, origin: string, data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { source: source as unknown as Window, origin, data }));
}

function rpc(results: Record<string, (params: unknown) => unknown>) {
  const methods: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params?: unknown };
    methods.push(method);
    const handler = results[method];
    const result = handler ? handler(params) : null;
    if (result && typeof result === 'object' && 'error' in (result as object)) return Response.json({ jsonrpc: '2.0', ...(result as object) });
    return Response.json({ jsonrpc: '2.0', result });
  }));
  return methods;
}

let popup: FakeWindow;
let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  popup = fakeWindow();
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  vi.stubGlobal('EventSource', class { addEventListener() {} close() {} });
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('blocked approval windows are POPUP_BLOCKED for every hosted wallet', () => {
  const cases: [string, () => CIP0103Provider, string][] = [
    ['walley', () => walleyHostedAdapterFactory.create('https://dev.walley.cc').provider() as CIP0103Provider, 'walley'],
    ['cauri', () => cauriHostedAdapterFactory.create('https://devnet.cauri.cc').provider() as CIP0103Provider, 'cauri'],
    ['supanova', () => createSupanovaHostedAdapter('devnet').create('https://connect-devnet.supanova.app').provider() as CIP0103Provider, 'supanova'],
    ['oneswap', () => createOneSwapHostedAdapter({ walletUrl: 'https://devnet.oneswap.cc', networkId: 'canton:devnet', walletId: 'oneswap' }).provider() as CIP0103Provider, 'oneswap'],
  ];
  it.each(cases)('%s', async (_name, provider, walletId) => {
    rpc({});
    open.mockReturnValue(null);
    await expect(provider().request({ method: 'connect' })).rejects.toMatchObject({
      code: 'POPUP_BLOCKED', details: { walletId, operation: 'connect' },
    });
  });
});

describe('a connect window closed before approval ends the attempt promptly as a cancellation', () => {
  it.each([
    ['walley', 'https://dev.walley.cc', () => walleyHostedAdapterFactory.create('https://dev.walley.cc')],
    ['cauri', 'https://devnet.cauri.cc', () => cauriHostedAdapterFactory.create('https://devnet.cauri.cc')],
    ['supanova', 'https://connect-devnet.supanova.app', () => createSupanovaHostedAdapter('canton:devnet').create('https://connect-devnet.supanova.app')],
  ])('%s', async (name, _origin, create) => {
    rpc({
      connect: () => name === 'cauri'
        ? { isConnected: false, userUrl: 'https://devnet.cauri.cc/dapp/connect/s1', sessionToken: 't' }
        : { userUrl: 'https://connect-devnet.supanova.app/approve?requestId=r1' },
    });
    const owner = new NativeConnectionOwner();
    try {
      await owner.prepare(name, create(), 'devnet');
      const started = Date.now();
      const attempt = owner.connect(name);
      await vi.waitFor(() => expect(open).toHaveBeenCalled());
      popup.close();
      await expect(attempt).rejects.toMatchObject({ code: expect.stringMatching(/USER_REJECTED/) }).catch(async () => {
        await expect(attempt).rejects.toMatchObject({ code: 4001 });
      });
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(owner.busy).toBe(false);
    } finally {
      owner.destroy();
    }
  });

  it('OneSwap reports the closed window as a user cancellation, not a transport error', async () => {
    vi.useFakeTimers();
    const provider = createOneSwapHostedAdapter({ walletUrl: 'https://devnet.oneswap.cc', networkId: 'canton:devnet' }).provider() as CIP0103Provider;
    const attempt = provider.request({ method: 'connect' });
    const check = expect(attempt).rejects.toMatchObject({ code: 4001 });
    popup.close();
    await vi.advanceTimersByTimeAsync(600);
    await check;
  });
});

describe('transactions the wallet may have received are never reported as rejected', () => {
  const params = { commandId: 'cmd-app', commands: [{ CreateCommand: {} }] };

  it('Walley: a window closed after the request was delivered is SUBMISSION_OUTCOME_UNKNOWN', async () => {
    const origin = 'https://dev.walley.cc';
    localStorage.setItem('walley:dapp:session', JSON.stringify({
      partyId: 'walley::party', publicKeyBase64: 'key', networkId: 'canton:devnet', accessToken: 'token',
    }));
    const provider = (await walleyHostedAdapterFactory.create(origin).restore!())! as CIP0103Provider;
    const delivered = provider.request({ method: 'prepareExecuteAndWait', params });
    post(popup, origin, { ready: true });
    expect(popup.postMessage).toHaveBeenCalled();
    popup.close();
    await expect(delivered).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'walley', commandId: 'cmd-app' },
    });

    popup = fakeWindow();
    const undelivered = provider.request({ method: 'prepareExecuteAndWait', params });
    popup.close();
    await expect(undelivered).rejects.toMatchObject({ code: 4001 });
  });

  it('Cauri: a closed approval window after the command exists is SUBMISSION_OUTCOME_UNKNOWN; an explicit refusal is not', async () => {
    const origin = 'https://devnet.cauri.cc';
    localStorage.setItem('cauri.session', JSON.stringify({ sessionId: 's1', sessionToken: 'token' }));
    rpc({ prepareExecute: () => ({ userUrl: `${origin}/dapp/transaction/cmd-wallet` }) });
    const provider = cauriHostedAdapterFactory.create(origin).provider() as CIP0103Provider;
    const closed = provider.request({ method: 'prepareExecute', params });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    popup.close();
    await expect(closed).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'cauri', commandId: 'cmd-app' } });

    popup = fakeWindow();
    const refused = provider.request({ method: 'prepareExecute', params });
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    post(popup, origin, { type: 'SPLICE_WALLET_TX_REJECTED', commandId: 'cmd-wallet' });
    await expect(refused).rejects.toMatchObject({ code: 4001, reason: 'rejected' });
  });
});

describe('Supanova', () => {
  it('accepts CAIP-2 and alias network ids', () => {
    for (const network of ['devnet', 'canton:devnet', 'canton:da-devnet']) {
      expect(() => createSupanovaHostedAdapter(network as never).create('https://connect-devnet.supanova.app')).not.toThrow();
    }
    expect(() => createSupanovaHostedAdapter('canton:mainnet').create('https://connect.supanova.app')).not.toThrow();
  });

  it('confirms an approved session with status instead of waiting forever for statusChanged', async () => {
    const host = 'https://connect-devnet.supanova.app';
    const methods = rpc({
      connect: () => ({ userUrl: `${host}/approve?requestId=r1` }),
      status: () => ({ connection: { isConnected: true, isNetworkConnected: true } }),
    });
    const adapter = createSupanovaHostedAdapter('devnet', `prj_${'2'.repeat(32)}`).create(host);
    const connecting = adapter.provider().request({ method: 'connect' });
    await vi.waitFor(() => expect(popup.location.href).toContain('requestId=r1'));
    post(popup, host, { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', requestId: 'r1', token: 'session-token' });
    await expect(connecting).resolves.toMatchObject({ isConnected: true });
    expect(methods).toContain('status');
    expect(popup.closed).toBe(true);
  });

  it('teardown closes a pending approval window so it cannot complete a cancelled attempt', async () => {
    const host = 'https://connect-devnet.supanova.app';
    rpc({ connect: () => ({ userUrl: `${host}/approve?requestId=r2` }) });
    const adapter = createSupanovaHostedAdapter('devnet', `prj_${'3'.repeat(32)}`).create(host);
    const provider = adapter.provider();
    const connecting = provider.request({ method: 'connect' });
    connecting.catch(() => {});
    await vi.waitFor(() => expect(popup.location.href).toContain('requestId=r2'));
    adapter.teardown?.();
    expect(popup.closed).toBe(true);
    await expect(connecting).rejects.toBeDefined();
    expect(adapter.provider()).not.toBe(provider);
  });
});

describe('Walley: an expired session', () => {
  const origin = 'https://dev.walley.cc';
  const params = { commandId: 'cmd-app', commands: [{ CreateCommand: {} }] };

  async function restoredOwner(expiresAt: number) {
    localStorage.setItem('walley:dapp:session', JSON.stringify({
      partyId: 'walley::party', publicKeyBase64: 'key', networkId: 'canton:devnet', accessToken: 'token', expiresAt,
    }));
    const owner = new NativeConnectionOwner();
    await owner.prepare('walley', walleyHostedAdapterFactory.create(origin), 'devnet');
    await owner.restore({ id: 'walley', partyId: 'walley::party', network: 'devnet' });
    expect(owner.getSession()?.id).toBe('walley');
    return owner;
  }

  it('is a definite "not sent" with no window, never an unknown outcome, and ends the session', async () => {
    const now = Date.now();
    const owner = await restoredOwner(Math.floor(now / 1000) + 3600);
    try {
      const provider = owner.getProvider('walley');
      vi.useFakeTimers({ now: now + 3_601_000, toFake: ['Date'] });
      const error = await submitViaPrepareExecute(provider, { signedTx: params }, { walletId: 'walley', state: {} })
        .then(() => undefined, (e: unknown) => e);
      expect(error).toMatchObject({ code: 4100, details: { submitted: false, reason: 'session_expired' } });
      expect(error).not.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      expect(open).not.toHaveBeenCalled();
      expect(owner.getSession()).toBeNull();
    } finally {
      owner.destroy();
    }
  });

  it('keeps a wallet answer of "Not connected" from an opened window as the wallet\'s own error', async () => {
    const owner = await restoredOwner(Math.floor(Date.now() / 1000) + 3600);
    try {
      const pending = owner.getProvider('walley').request({ method: 'prepareExecuteAndWait', params });
      post(popup, origin, { ready: true });
      const sent = popup.postMessage.mock.calls[0][0] as { id: string };
      post(popup, origin, { jsonrpc: '2.0', id: sent.id, error: { code: -32603, message: 'Not connected' } });
      const error = await pending.then(() => undefined, (e: unknown) => e);
      expect(error).toMatchObject({ code: -32603 });
      expect(owner.getSession()?.id).toBe('walley');
    } finally {
      owner.destroy();
    }
  });

  it.each([
    [4001, 'USER_REJECTED'],
    [-32003, 'TRANSACTION_REJECTED'],
  ])('keeps the window\'s own %s answer definite, and closes the window', async (code, mapped) => {
    const owner = await restoredOwner(Math.floor(Date.now() / 1000) + 3600);
    try {
      const pending = submitViaPrepareExecute(owner.getProvider('walley'), { signedTx: params }, { walletId: 'walley', state: {} })
        .then(() => undefined, (e: unknown) => e);
      post(popup, origin, { ready: true });
      const sent = popup.postMessage.mock.calls[0][0] as { id: string };
      post(popup, origin, { jsonrpc: '2.0', id: sent.id, error: { code, message: 'answered in the window' } });
      const error = await pending;
      const surfaced = mapUnknownErrorToPartyLayerError(error, { phase: 'submitTransaction' });
      expect(surfaced.code).toBe(mapped);
      expect(surfaced.code).not.toBe('SUBMISSION_OUTCOME_UNKNOWN');
      if (code === -32003) expect(surfaced.details?.transactionStatus).toBe('failed');
      expect(popup.closed).toBe(true);
    } finally {
      owner.destroy();
    }
  });

  it('closes the approval window when the request ends without an answer', async () => {
    const owner = await restoredOwner(Math.floor(Date.now() / 1000) + 3600);
    try {
      const pending = owner.getProvider('walley').request({ method: 'prepareExecuteAndWait', params })
        .then(() => undefined, (e: unknown) => e);
      post(popup, origin, { ready: true });
      const sent = popup.postMessage.mock.calls[0][0] as { id: string };
      // The vendor replaces the window's answer with a generic error.
      post(popup, origin, { jsonrpc: '2.0', id: sent.id, error: { code: -32603, message: 'Request timed out' } });
      await pending;
      expect(popup.closed).toBe(true);
    } finally {
      owner.destroy();
    }
  });

  it('tells the session owner when the session expires', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const owner = await restoredOwner(Math.floor(Date.now() / 1000) + 60);
    try {
      await vi.advanceTimersByTimeAsync(61_000);
      expect(owner.getSession()).toBeNull();
    } finally {
      owner.destroy();
    }
  });
});

describe('a transaction whose outcome never arrives after its window closed', () => {
  function guarded(outcomeAfterCloseMs?: number) {
    const official = {
      request: vi.fn(() => { window.open('https://wallet.example/tx'); return new Promise(() => { /* never settles */ }); }),
      on: vi.fn(), emit: vi.fn(), removeListener: vi.fn(),
    };
    return guardHostedProvider(official as never, {
      walletId: 'bounded', origin: 'https://wallet.example', approved: () => false,
      ...(outcomeAfterCloseMs !== undefined ? { outcomeAfterCloseMs } : {}),
    });
  }

  it('ends as an unknown outcome once the closed window had its time, never as a failure', async () => {
    vi.useFakeTimers();
    let outcome: unknown = 'pending';
    guarded(1_000).request({ method: 'prepareExecuteAndWait', params: { commandId: 'c-bound', commands: [] } })
      .then(() => { outcome = 'resolved'; }, (error: unknown) => { outcome = error; });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(outcome).toBe('pending'); // an open window keeps waiting
    popup.close();
    await vi.advanceTimersByTimeAsync(1_200);
    expect(outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'c-bound', reason: 'outcome_not_reported' } });
  });

  it('is unbounded without the option', async () => {
    vi.useFakeTimers();
    let outcome: unknown = 'pending';
    guarded().request({ method: 'prepareExecuteAndWait', params: { commandId: 'c-free', commands: [] } })
      .then(() => { outcome = 'resolved'; }, (error: unknown) => { outcome = error; });
    popup.close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(outcome).toBe('pending');
  });
});

describe('a transaction window that approved, then answered 4001', () => {
  const origin = 'https://wallet.example';
  function guarded() {
    let fail!: (error: unknown) => void;
    const official = {
      request: vi.fn(() => {
        window.open(`${origin}/tx`);
        return new Promise((_resolve, reject) => { fail = reject; });
      }),
      on: vi.fn(), emit: vi.fn(), removeListener: vi.fn(),
    };
    const provider = guardHostedProvider(official as never, {
      walletId: 'approving', origin, approved: () => false,
      transactionApproval: { approved: (data) => (data as { type?: unknown })?.type === 'tx-approved', timeoutMs: 600_000 },
    });
    const pending = provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'c-appr', commands: [] } })
      .then(() => undefined, (error: unknown) => error);
    return { pending, fail: (error: unknown) => fail(error) };
  }
  const rpcError = (code: number, message: string) => Object.assign(new Error(message), { code });

  it('is SUBMISSION_OUTCOME_UNKNOWN when the window\'s own 4001 follows its approval', async () => {
    const { pending, fail } = guarded();
    post(popup, origin, { type: 'tx-approved' });
    post(popup, origin, { jsonrpc: '2.0', id: 1, error: { code: 4001, message: 'User rejected' } });
    fail(rpcError(-32603, 'Request failed'));
    expect(await pending).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'c-appr', reason: 'window_approved' } });
  });

  it('is SUBMISSION_OUTCOME_UNKNOWN when the vendor answers 4001 after the window approved', async () => {
    const { pending, fail } = guarded();
    post(popup, origin, { type: 'tx-approved' });
    fail(rpcError(4001, 'User rejected'));
    expect(await pending).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { reason: 'window_approved' } });
  });

  it('keeps a 4001 before any approval, and a -32003 after one, definite', async () => {
    const before = guarded();
    post(popup, origin, { jsonrpc: '2.0', id: 1, error: { code: 4001, message: 'User rejected' } });
    before.fail(rpcError(-32603, 'Request failed'));
    expect(await before.pending).toMatchObject({ code: 4001 });

    popup = fakeWindow();
    const after = guarded();
    post(popup, origin, { type: 'tx-approved' });
    post(popup, origin, { jsonrpc: '2.0', id: 1, error: { code: -32003, message: 'Transaction rejected' } });
    after.fail(rpcError(-32603, 'Request failed'));
    expect(await after.pending).toMatchObject({ code: -32003 });
  });
});
