// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserSessionStore } from '@vala-wallet/dapp-sdk';
import { WalletNotFoundError, toWalletId } from '@partylayer/core';
import { valaHostedAdapterFactory } from './hosted-vala';
import { NativeConnectionOwner } from './native-owner';
import { createPartyLayer } from './client';

vi.mock('@console-wallet/dapp-sdk', () => ({ consoleWallet: {} }));

const host = 'https://wallet.example';
const sessionStore = browserSessionStore(host);
const login = { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'test-session', sessionId: 'session-1' };

function fixture() {
  const owner = new NativeConnectionOwner();
  const source = valaHostedAdapterFactory.create(host);
  const popup = {
    closed: false, postMessage: vi.fn(),
    close() { this.closed = true; },
  };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  let isConnected = true;
  let connectResult: unknown = { isConnected: false };
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const { method } = JSON.parse(String(options.body));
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
    owner, source, popup, open, fetch, sendLogin,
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
        code: 4001, message: 'The Vala login window was closed',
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
    const { owner, prepare, sendLogin, setConnected, open } = fixture();
    try {
      localStorage.setItem('another-wallet', 'preserve');
      setConnected(false);
      await prepare();
      const refused = expect(owner.connect('vala')).rejects.toThrow(/did not establish/);
      sendLogin();
      await refused;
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

  it('does not turn a stale stored session into a connection using a cached account', async () => {
    const { owner, prepare, open, fetch } = fixture();
    try {
      sessionStore.save({ token: 'expired-token', sessionId: 'old-session' });
      await prepare();
      await expect(owner.connect('vala')).rejects.toThrow(/did not establish/);
      expect(open).not.toHaveBeenCalled();
      expect(fetch.mock.calls.map(([, request]) => JSON.parse(String(request.body)).method)).toEqual(['connect']);
      expect(sessionStore.load()).toBeNull();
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
