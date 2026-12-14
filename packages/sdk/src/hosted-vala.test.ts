// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserSessionStore } from '@vala-wallet/dapp-sdk';
import { WalletNotFoundError, toWalletId } from '@partylayer/core';
import { valaHostedAdapterFactory } from './hosted-vala';
import { NativeConnectionOwner } from './native-owner';
import { createPartyLayer } from './client';
import { submitViaPrepareExecute } from './prepare-execute';

const host = 'https://wallet.example';
const sessionStore = browserSessionStore(host);
const login = { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'test-session', sessionId: 'session-1' };

function fixture() {
  const owner = new NativeConnectionOwner();
  const source = valaHostedAdapterFactory.create(host);
  const popup = {
    closed: false, postMessage: vi.fn(), location: { href: '' },
    close() { this.closed = true; },
  };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  let isConnected = true;
  let connectResult: unknown = { isConnected: false };
  const overrides: Record<string, (token: string | undefined) => { result?: unknown; error?: { code: number; message: string } }> = {};
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const { method } = JSON.parse(String(options.body));
    const authorization = (options.headers as Record<string, string> | undefined)?.authorization;
    // Vala long-polls txChanged; a real wait keeps the poll from starving timers.
    if (method === 'txChanged') await new Promise((resolve) => setTimeout(resolve, 5));
    const override = overrides[String(method)];
    if (override) return new Response(JSON.stringify({ jsonrpc: '2.0', ...override(authorization?.replace(/^Bearer /, '')) }));
    const result = {
      connect: connectResult,
      status: {
        connection: { isConnected, isNetworkConnected: isConnected },
        network: { networkId: 'canton:da-devnet' },
      },
      getPrimaryAccount: { partyId: 'party::test', networkId: 'canton:devnet' },
      disconnect: null,
    }[String(method)];
    return new Response(JSON.stringify({ jsonrpc: '2.0', result }));
  });
  vi.stubGlobal('fetch', fetch);

  function sendLogin(origin = host, sender: unknown = popup) {
    window.dispatchEvent(new MessageEvent('message', {
      origin, data: login, source: sender as Window,
    }));
  }
  return {
    owner, source, popup, open, fetch, sendLogin, overrides,
    methods: () => fetch.mock.calls.map(([, request]) => JSON.parse(String(request.body)).method as string),
    prepare: () => owner.prepare('vala', source, 'devnet'),
    setConnected: (value: boolean) => { isConnected = value; },
    setConnectResult: (value: unknown) => { connectResult = value; },
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Vala through the official provider and Canton DiscoveryClient', () => {
  it.each([false, { isConnected: false }])(
    'accepts %j only after authentication from the popup and a positive live status',
    async (response) => {
      const { owner, popup, open, fetch, sendLogin, prepare, setConnectResult } = fixture();
      try {
        setConnectResult(response);
        await prepare();
        expect(open).not.toHaveBeenCalled();
        const connecting = owner.connect('vala');
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(
          expect.stringMatching(/^https:\/\/wallet\.example\/login\?/),
          'vala-wallet', 'popup,width=480,height=720',
        );
        sendLogin('https://other.example');
        sendLogin(host, window);
        expect(fetch).not.toHaveBeenCalled();
        sendLogin();
        popup.close();
        await expect(connecting).resolves.toMatchObject({ account: { partyId: 'party::test' } });
        expect(sessionStore.load()).toMatchObject({ token: login.token });
        await owner.disconnect();
        expect(sessionStore.load()).toBeNull();
      } finally {
        owner.destroy();
      }
    },
  );

  it('ends a dismissed login promptly and lets the same client open a new popup', async () => {
    const { owner, popup, fetch, prepare, open, sendLogin } = fixture();
    vi.useFakeTimers();
    try {
      await prepare();
      const rejected = expect(owner.connect('vala')).rejects.toMatchObject({
        code: 'USER_REJECTED', details: { walletId: 'vala', reason: 'window_closed' },
      });
      popup.close();
      await vi.advanceTimersByTimeAsync(500);
      await rejected;
      expect(owner.busy).toBe(false);
      sendLogin();
      expect(fetch).not.toHaveBeenCalled();
      expect(sessionStore.load()).toBeNull();

      const next = { ...popup, closed: false };
      open.mockReturnValue(next as unknown as Window);
      await prepare();
      const retry = owner.connect('vala');
      expect(open).toHaveBeenCalledTimes(2);
      sendLogin(host, next);
      await expect(retry).resolves.toMatchObject({ account: { partyId: 'party::test' } });
    } finally {
      owner.destroy();
    }
  });

  it('rejects a disconnected live status and clears only the stale Vala session', async () => {
    const { owner, prepare, sendLogin, setConnected, open, overrides } = fixture();
    try {
      localStorage.setItem('another-wallet', 'preserve');
      setConnected(false);
      // Was: status alone decided. A non-empty primary account now also proves
      // a fresh login, so the wallet must refuse that too for this case.
      overrides.getPrimaryAccount = () => ({ error: { code: 4100, message: 'Unauthorized' } });
      await prepare();
      const refused = expect(owner.connect('vala')).rejects.toThrow(/did not establish/);
      sendLogin();
      await refused;
      delete overrides.getPrimaryAccount;
      expect(owner.getSession()).toBeNull();
      expect(sessionStore.load()).toBeNull();
      expect(localStorage.getItem('another-wallet')).toBe('preserve');
      setConnected(true);
      await prepare();
      const retry = owner.connect('vala');
      expect(open).toHaveBeenCalledTimes(2);
      sendLogin();
      await retry;
    } finally {
      owner.destroy();
    }
  });

  it('forgets a stale stored token and opens login in the same attempt instead of failing the click', async () => {
    const { owner, prepare, open, methods, sendLogin, setConnectResult, overrides } = fixture();
    try {
      sessionStore.save({ token: 'expired-token', sessionId: 'old-session' });
      // Vala answers "Login required" for the dead token, and connects once logged in.
      overrides.connect = (token) => ({ result: token === login.token
        ? { isConnected: true, isNetworkConnected: true }
        : { isConnected: false, reason: 'Login required', isNetworkConnected: true } });
      setConnectResult(undefined);
      await prepare();
      const connecting = owner.connect('vala');
      expect(open).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
      expect(sessionStore.load()).toBeNull();
      sendLogin();
      await expect(connecting).resolves.toMatchObject({ account: { partyId: 'party::test' } });
      expect(methods().slice(0, 2)).toEqual(['connect', 'disconnect']);
      expect(sessionStore.load()).toMatchObject({ token: login.token });
    } finally {
      owner.destroy();
    }
  });

  it('reports a blocked login retry as POPUP_BLOCKED and the next click opens login synchronously', async () => {
    const { owner, prepare, open, popup, sendLogin, overrides } = fixture();
    try {
      sessionStore.save({ token: 'expired-token', sessionId: 'old-session' });
      overrides.connect = (token) => ({ result: token === login.token
        ? { isConnected: true, isNetworkConnected: true } : { isConnected: false, reason: 'Login required' } });
      open.mockReturnValue(null);
      await prepare();
      await expect(owner.connect('vala')).rejects.toMatchObject({ code: 'POPUP_BLOCKED', details: { walletId: 'vala' } });
      expect(sessionStore.load()).toBeNull();

      open.mockReturnValue(popup as unknown as Window);
      await prepare();
      const retry = owner.connect('vala');
      expect(open).toHaveBeenCalledTimes(2);
      sendLogin();
      await expect(retry).resolves.toMatchObject({ account: { partyId: 'party::test' } });
    } finally {
      owner.destroy();
    }
  });

  it('reports a blocked login window as POPUP_BLOCKED, never as a user rejection', async () => {
    const { owner, prepare, open } = fixture();
    try {
      open.mockReturnValue(null);
      await prepare();
      await expect(owner.connect('vala')).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
      expect(owner.busy).toBe(false);
    } finally {
      owner.destroy();
    }
  });

  it('drops a dead stored token while the picker prepares, so the click opens login synchronously', async () => {
    const { owner, source, prepare, open, overrides, methods } = fixture();
    try {
      sessionStore.save({ token: 'expired-token', sessionId: 'old-session' });
      overrides.status = () => ({ result: { connection: { isConnected: false, reason: 'No session' } } });
      await prepare();
      await (source as unknown as { prepareSession(): Promise<void> }).prepareSession();
      expect(methods()).toEqual(['status', 'status', 'status']);
      expect(sessionStore.load()).toBeNull();
      void owner.connect('vala').catch(() => {});
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      owner.destroy();
    }
  });

  it('keeps a live stored token while the picker prepares', async () => {
    const { owner, source, prepare, methods } = fixture();
    try {
      sessionStore.save({ token: 'live-token', sessionId: 'live-session' });
      await prepare();
      await (source as unknown as { prepareSession(): Promise<void> }).prepareSession();
      expect(methods()).toEqual(['status']);
      expect(sessionStore.load()).toMatchObject({ token: 'live-token' });
    } finally {
      owner.destroy();
    }
  });

  it('clears a stale token even when its connect attempt was cancelled as the answer arrived', async () => {
    const { owner, prepare, overrides } = fixture();
    try {
      sessionStore.save({ token: 'expired-token', sessionId: 'old-session' });
      let answer!: () => void;
      overrides.connect = () => ({ result: { isConnected: false, reason: 'Login required' } });
      const gate = new Promise<void>((resolve) => { answer = resolve; });
      const fetch = globalThis.fetch;
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { await gate; return fetch(url, init); });
      const controller = new AbortController();
      await prepare();
      const attempt = owner.connect('vala', controller.signal).catch(() => {});
      answer();
      controller.abort();
      await attempt;
      await vi.waitFor(() => expect(sessionStore.load()).toBeNull());
    } finally {
      owner.destroy();
    }
  });

  it('switching away releases the Vala session: the stored key is cleared and revoked', async () => {
    const { owner, source, prepare, sendLogin, methods } = fixture();
    try {
      await prepare();
      const connection = owner.connect('vala');
      sendLogin();
      await connection;
      expect(sessionStore.load()).toMatchObject({ token: login.token });
      (source as unknown as { release(): void }).release();
      expect(sessionStore.load()).toBeNull();
      await vi.waitFor(() => expect(methods()).toContain('disconnect'));
    } finally {
      owner.destroy();
    }
  });

  it('preserves a healthy session on page disposal and restores it without a popup', async () => {
    const first = fixture();
    const resumed = new NativeConnectionOwner();
    try {
      await first.prepare();
      const connection = first.owner.connect('vala');
      first.sendLogin();
      await connection;
      first.owner.destroy();
      first.open.mockClear();

      await resumed.prepare('vala', valaHostedAdapterFactory.create(host), 'devnet');
      await expect(resumed.restore({ id: 'vala', partyId: 'party::test', network: 'devnet' })).resolves.toMatchObject({
        id: 'vala', identity: { account: { partyId: 'party::test' } },
      });
      expect(first.open).not.toHaveBeenCalled();
    } finally {
      first.owner.destroy();
      resumed.destroy();
    }
  });

  it('accepts a login whose status lags for about two seconds', async () => {
    const { owner, prepare, sendLogin, overrides } = fixture();
    try {
      const started = Date.now();
      overrides.status = () => ({ result: Date.now() - started < 2000
        ? { connection: { isConnected: false, reason: 'Session not ready' } }
        : { connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: 'canton:da-devnet' } } });
      overrides.getPrimaryAccount = () => ({ error: { code: 4100, message: 'Not yet' } });
      await prepare();
      const connecting = owner.connect('vala');
      sendLogin();
      delete overrides.getPrimaryAccount;
      await expect(connecting).resolves.toMatchObject({ account: { partyId: 'party::test' } });
      expect(sessionStore.load()).toMatchObject({ token: login.token });
    } finally {
      owner.destroy();
    }
  }, 10_000);

  it('accepts the primary account as proof only after this attempt\'s own login', async () => {
    const { owner, prepare, sendLogin, overrides, methods } = fixture();
    try {
      // status keeps failing after the login; the account read recovers it.
      overrides.status = () => ({ error: { code: -32603, message: 'Temporarily unavailable' } });
      await prepare();
      const connecting = owner.connect('vala');
      sendLogin();
      await expect(connecting).resolves.toMatchObject({ account: { partyId: 'party::test' } });
      expect(methods()).toContain('getPrimaryAccount');
      expect(sessionStore.load()).toMatchObject({ token: login.token });
    } finally {
      owner.destroy();
    }
  }, 10_000);

  describe('a login proven by its own auth-success and primary account while status keeps lagging', () => {
    const disconnected = () => ({ result: { connection: { isConnected: false, reason: 'Session not ready' }, network: { networkId: 'canton:da-devnet' } } });

    it('connects through the native owner and keeps the token', async () => {
      const { owner, prepare, sendLogin, overrides } = fixture();
      try {
        overrides.status = disconnected;
        await prepare();
        const connecting = owner.connect('vala');
        sendLogin();
        await expect(connecting).resolves.toMatchObject({ account: { partyId: 'party::test' } });
        expect(owner.getSession()).not.toBeNull();
        expect(sessionStore.load()).toMatchObject({ token: login.token });
        await expect(owner.getProvider('vala').request({ method: 'status' }))
          .resolves.toMatchObject({ connection: { isConnected: true } });
        expect(sessionStore.load()).toMatchObject({ token: login.token });
      } finally {
        owner.destroy();
      }
    }, 10_000);

    it('reports the real status once the window has passed', async () => {
      const { owner, prepare, sendLogin, overrides } = fixture();
      try {
        overrides.status = disconnected;
        await prepare();
        const connecting = owner.connect('vala');
        sendLogin();
        await connecting;
        const now = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(now + 10_001);
        await expect(owner.getProvider('vala').request({ method: 'status' }))
          .resolves.toMatchObject({ connection: { isConnected: false } });
        expect(sessionStore.load()).toBeNull();
      } finally {
        owner.destroy();
      }
    }, 10_000);

    it('stops answering live after a 4100 refusal', async () => {
      const { owner, prepare, sendLogin, overrides } = fixture();
      try {
        overrides.status = disconnected;
        await prepare();
        const connecting = owner.connect('vala');
        sendLogin();
        await connecting;
        const provider = owner.getProvider('vala');
        overrides.ledgerApi = () => ({ error: { code: 4100, message: 'Unauthorized' } });
        await provider.request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } }).catch(() => {});
        await vi.waitFor(() => expect(sessionStore.load()).toBeNull());
      } finally {
        owner.destroy();
      }
    }, 10_000);

    it('never answers live for a connect without this attempt\'s auth-success', async () => {
      const { owner, prepare, overrides, open } = fixture();
      try {
        // A stored token the vendor reuses without login: no auth-success.
        sessionStore.save({ token: 'stored-token', sessionId: 'stored-session' });
        overrides.connect = () => ({ result: { isConnected: true, isNetworkConnected: true } });
        overrides.status = disconnected;
        await prepare();
        await expect(owner.connect('vala')).rejects.toThrow();
        expect(open).not.toHaveBeenCalled();
        expect(owner.getSession()).toBeNull();
      } finally {
        owner.destroy();
      }
    });
  });

  it('never takes the primary account as proof without this attempt\'s login', async () => {
    const { owner, prepare, overrides, methods, open } = fixture();
    try {
      sessionStore.save({ token: 'expired-token', sessionId: 'old-session' });
      overrides.connect = () => ({ result: { isConnected: false, reason: 'Login required' } });
      open.mockReturnValue(null);
      await prepare();
      await owner.connect('vala').catch(() => {});
      expect(methods()).not.toContain('getPrimaryAccount');
    } finally {
      owner.destroy();
    }
  });

  it('keeps a fresh login token when the confirming status fails transiently', async () => {
    const { owner, prepare, sendLogin, overrides } = fixture();
    try {
      // A stale connect acknowledgement after login, and a status endpoint that
      // is briefly unavailable: nothing proves the new token dead.
      overrides.status = () => ({ error: { code: -32603, message: 'Temporarily unavailable' } });
      await prepare();
      const connecting = owner.connect('vala');
      sendLogin();
      await connecting.catch(() => {});
      expect(sessionStore.load()).toMatchObject({ token: login.token });
    } finally {
      owner.destroy();
    }
  });

  it('announces a dead token on a restored session so the client expires it', async () => {
    const first = fixture();
    const resumed = new NativeConnectionOwner();
    try {
      await first.prepare();
      const connection = first.owner.connect('vala');
      first.sendLogin();
      await connection;
      first.owner.destroy();

      const source = valaHostedAdapterFactory.create(host);
      await resumed.prepare('vala', source, 'devnet');
      await resumed.restore({ id: 'vala', partyId: 'party::test', network: 'devnet' });
      expect(resumed.getSession()).not.toBeNull();
      first.overrides.status = () => ({ result: { connection: { isConnected: false, reason: 'No session' } } });
      first.overrides.ledgerApi = () => ({ error: { code: 4100, message: 'Unauthorized' } });
      await expect(resumed.getProvider('vala').request({
        method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' },
      })).rejects.toMatchObject({ code: 4100 });
      await vi.waitFor(() => expect(resumed.getSession()).toBeNull());
      expect(sessionStore.load()).toBeNull();
    } finally {
      first.owner.destroy();
      resumed.destroy();
    }
  });

  it('announces a dead token found by the picker on a provider that was restored', async () => {
    const { source, overrides } = fixture();
    sessionStore.save({ token: 'restored-token', sessionId: 'restored-session' });
    const restored = await (source as unknown as { restore(): Promise<{ on(e: string, l: (v: unknown) => void): void } | null> }).restore();
    expect(restored).not.toBeNull();
    const events: unknown[] = [];
    restored!.on('statusChanged', (value) => events.push(value));
    overrides.status = () => ({ result: { connection: { isConnected: false, reason: 'No session' } } });
    await (source as unknown as { prepareSession(): Promise<void> }).prepareSession();
    expect(sessionStore.load()).toBeNull();
    expect(events).toEqual([expect.objectContaining({ connection: expect.objectContaining({ isConnected: false }) })]);
    source.teardown?.();
  });

  it('opens a fresh popup in the next click through the public client after dismissal', async () => {
    const { owner, source, popup, open, sendLogin } = fixture();
    const client = createPartyLayer({
      network: 'devnet', app: { name: 'Test' }, adapters: [source], discovery: { announce: false },
    });
    const list = vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
    vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('vala'));
    const walletId = toWalletId('vala');
    try {
      vi.useFakeTimers();
      await client.listWallets();
      const closed = expect(client.connect({ walletId })).rejects.toMatchObject({ code: 'USER_REJECTED' });
      popup.close();
      await vi.advanceTimersByTimeAsync(500);
      await closed;
      list.mockClear();

      const next = { ...popup, closed: false };
      open.mockReturnValue(next as unknown as Window);
      const connecting = client.connect({ walletId });
      expect(open).toHaveBeenCalledTimes(2);
      expect(list).not.toHaveBeenCalled();
      sendLogin(host, next);
      await expect(connecting).resolves.toMatchObject({ walletId, partyId: 'party::test' });
    } finally {
      client.destroy();
      owner.destroy();
    }
  });
});

describe('Vala transactions', () => {
  async function connected() {
    const context = fixture();
    await context.prepare();
    const connection = context.owner.connect('vala');
    context.sendLogin();
    await connection;
    const txPopup = { closed: false, postMessage: vi.fn(), location: { href: '' }, close() { this.closed = true; } };
    context.open.mockReturnValue(txPopup as unknown as Window);
    const provider = context.owner.getProvider('vala');
    const params = { commandId: 'cmd-app', commands: [{ CreateCommand: {} }] };
    return { ...context, txPopup, provider, params };
  }

  it('reports a window closed after Vala created the command as an unknown outcome, never a rejection', async () => {
    const { owner, overrides, txPopup, provider, params, methods } = await connected();
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/1`, commandId: 'cmd-wallet' } });
      overrides.txChanged = () => ({ result: { status: 'pending', commandId: 'cmd-wallet' } });
      const submitted = provider.request({ method: 'prepareExecuteAndWait', params });
      await vi.waitFor(() => expect(methods()).toContain('txChanged'));
      txPopup.close();
      await expect(submitted).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN',
        details: { walletId: 'vala', commandId: 'cmd-app', reportedCommandId: 'cmd-wallet' },
      });
      expect(methods().filter((method) => method === 'prepareExecute')).toHaveLength(1);
      expect(owner.getSession()).not.toBeNull();
    } finally {
      owner.destroy();
    }
  });

  it('closes the approval window when the request ends without an outcome', async () => {
    const { owner, overrides, txPopup, provider, params, methods } = await connected();
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/9`, commandId: 'cmd-app' } });
      overrides.txChanged = () => ({ error: { code: -32603, message: 'poll failed' } });
      const submitted = provider.request({ method: 'prepareExecuteAndWait', params }).catch((error: unknown) => error);
      await vi.waitFor(() => expect(methods()).toContain('txChanged'));
      expect(await submitted).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
      expect(txPopup.closed).toBe(true);
    } finally {
      owner.destroy();
    }
  });

  it('keeps a refusal before the command exists, and a wallet-reported failure, as rejections', async () => {
    const { owner, overrides, provider, params, txPopup } = await connected();
    try {
      overrides.prepareExecute = () => ({ error: { code: 4001, message: 'Declined' } });
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({ code: 4001 });

      txPopup.closed = false;
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/2` } });
      overrides.txChanged = () => ({ result: { status: 'failed', commandId: 'cmd-app' } });
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({ code: 4001 });
    } finally {
      owner.destroy();
    }
  });

  it('returns the executed update id and reports a blocked approval window as POPUP_BLOCKED', async () => {
    const { owner, overrides, provider, params, open, methods } = await connected();
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/3` } });
      overrides.txChanged = () => ({ result: { status: 'executed', commandId: 'cmd-app', payload: { updateId: '1220ab' } } });
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).resolves.toEqual({
        tx: { commandId: 'cmd-app', payload: { updateId: '1220ab' } },
      });
      open.mockReturnValue(null);
      const before = methods().length;
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
      expect(methods().length).toBe(before);
    } finally {
      owner.destroy();
    }
  });

  it('never lets another command\'s txChanged event decide this submission', async () => {
    const { owner, overrides, txPopup, provider, params, methods } = await connected();
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/4` } });
      // Session-wide events: one for another command, one naming no command.
      let turn = 0;
      overrides.txChanged = () => ({ result: turn++ % 2
        ? { status: 'failed' }
        : { status: 'failed', commandId: 'cmd-other' } });
      const submitted = provider.request({ method: 'prepareExecuteAndWait', params });
      // The vendor's own poll may give up on the command-less "failed" event
      // before the window closes; either way the outcome must stay unknown.
      const outcome = expect(submitted).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-app' } });
      await vi.waitFor(() => expect(methods().filter((m) => m === 'txChanged').length).toBeGreaterThan(0));
      txPopup.close();
      await outcome;
    } finally {
      owner.destroy();
    }
  });

  it('does not credit this submission with another command\'s success', async () => {
    const { owner, overrides, provider, params } = await connected();
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/5` } });
      overrides.txChanged = () => ({ result: { status: 'executed', commandId: 'cmd-other', payload: { updateId: '1220cd' } } });
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-app', reportedCommandId: 'cmd-other' },
      });
    } finally {
      owner.destroy();
    }
  });

  it('reports a transfer committed under Vala\'s own command id with the application\'s id', async () => {
    const { owner, overrides, provider, params } = await connected();
    const updateId = '1220' + 'cd'.repeat(32);
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/6`, commandId: 'cmd-wallet' } });
      overrides.txChanged = () => ({ result: { status: 'executed', commandId: 'cmd-wallet', payload: { updateId } } });
      const receipt = await submitViaPrepareExecute(provider, { signedTx: params }, { walletId: 'vala', state: {} });
      expect(receipt).toMatchObject({ commandId: 'cmd-app', updateId });
    } finally {
      owner.destroy();
    }
  });

  it('maps a wallet command id only for the submission whose request it answered', async () => {
    const { owner, overrides, provider } = await connected();
    const updateId = '1220' + 'ef'.repeat(32);
    try {
      let created = 0;
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/7`, commandId: `cmd-wallet-${++created}` } });
      // Session-wide: both polls see the first command's execution.
      overrides.txChanged = () => ({ result: { status: 'executed', commandId: 'cmd-wallet-1', payload: { updateId } } });
      const first = provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-a', commands: [{}] } });
      const second = provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-b', commands: [{}] } });
      await expect(first).resolves.toMatchObject({ tx: { commandId: 'cmd-a', walletCommandId: 'cmd-wallet-1' } });
      await expect(second).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-b', reportedCommandId: 'cmd-wallet-1' },
      });
    } finally {
      owner.destroy();
    }
  });

  it('never credits this submission with an executed event that names no command', async () => {
    const { owner, overrides, provider, params } = await connected();
    const updateId = '1220' + 'bb'.repeat(32);
    try {
      overrides.prepareExecute = () => ({ result: { userUrl: `${host}/approve/8` } });
      overrides.txChanged = () => ({ result: { status: 'executed', payload: { updateId } } });
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'vala', commandId: 'cmd-app', reportedUpdateId: updateId },
      });
    } finally {
      owner.destroy();
    }
  });

  it('reports a submit whose reply was lost in transit as an unknown outcome, never a refusal', async () => {
    const { owner, fetch, provider, params, methods } = await connected();
    try {
      const respond = fetch.getMockImplementation()!;
      fetch.mockImplementation(async (url: string, options: RequestInit) => {
        if (JSON.parse(String(options.body)).method === 'prepareExecute') throw new TypeError('Failed to fetch');
        return respond(url, options);
      });
      await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'vala', commandId: 'cmd-app' },
      });
      expect(methods().filter((method) => method === 'prepareExecute')).toHaveLength(1);
    } finally {
      owner.destroy();
    }
  });

  it('ends the session when a ledger call is refused and status confirms the session is gone', async () => {
    const { owner, overrides, provider } = await connected();
    try {
      overrides.ledgerApi = () => ({ error: { code: 4100, message: 'Unauthorized' } });
      overrides.status = () => ({ result: { connection: { isConnected: false, reason: 'No session' } } });
      await expect(provider.request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } }))
        .rejects.toMatchObject({ code: 4100 });
      expect(owner.getSession()).toBeNull();
      expect(sessionStore.load()).toBeNull();
    } finally {
      owner.destroy();
    }
  });

  it('keeps the session when a ledger call is refused but status is still live', async () => {
    const { owner, overrides, provider } = await connected();
    try {
      overrides.ledgerApi = () => ({ error: { code: 4100, message: 'Out of scope' } });
      await expect(provider.request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } }))
        .rejects.toMatchObject({ code: 4100 });
      expect(owner.getSession()).not.toBeNull();
      expect(sessionStore.load()).toMatchObject({ token: login.token });
    } finally {
      owner.destroy();
    }
  });
});
