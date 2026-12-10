// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cauriHostedAdapterFactory } from './hosted-cauri';
import { NativeConnectionOwner } from './native-owner';

const host = 'https://devnet.cauri.cc';
const token = 'fixture-session-token';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Cauri through its official hosted provider', () => {
  it.each([true, false])('requires live status after approval, connected=%s', async (isConnected) => {
    const owner = new NativeConnectionOwner();
    const popup = {
      closed: false,
      location: { replace: vi.fn() },
      close() { this.closed = true; },
    };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const calls: { method: string; authorization?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toBe('https://api.devnet.cauri.cc/api/dapp');
      const { method } = JSON.parse(String(options.body)) as { method: string };
      calls.push({ method, authorization: (options.headers as Record<string, string>).Authorization });
      const result = {
        connect: { isConnected: false, isNetworkConnected: false, userUrl: host + '/dapp/connect/session-id', sessionToken: token },
        status: { connection: { isConnected, isNetworkConnected: isConnected }, network: { networkId: 'canton:da-devnet' } },
        getPrimaryAccount: { partyId: 'party::cauri', networkId: 'canton:devnet' },
      }[method];
      return new Response(JSON.stringify({ jsonrpc: '2.0', result }));
    }));
    try {
      await owner.prepare('cauri', cauriHostedAdapterFactory.create(host), 'devnet');
      const attempt = owner.connect('cauri');
      const outcome = isConnected
        ? expect(attempt).resolves.toMatchObject({ account: { partyId: 'party::cauri' } })
        : expect(attempt).rejects.toThrow(/did not establish/);
      expect(open).toHaveBeenCalledWith('about:blank', expect.stringMatching(/^cauriConnect_/), expect.any(String));
      await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(host + '/dapp/connect/session-id'));
      expect(calls).toEqual([{ method: 'connect', authorization: undefined }]);
      window.dispatchEvent(new MessageEvent('message', {
        source: popup as unknown as Window,
        origin: host,
        data: { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', sessionId: 'session-id' },
      }));
      await outcome;
      expect(calls[1]).toEqual({ method: 'status', authorization: 'Bearer ' + token });
      expect(owner.getSession()?.id ?? null).toBe(isConnected ? 'cauri' : null);
    } finally {
      owner.destroy();
    }
  });
});
