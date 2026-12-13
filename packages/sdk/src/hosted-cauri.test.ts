// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeWalletReceipt } from '@partylayer/core';
import { CAURI_OUTCOME_TIMEOUT_MS, cauriHostedAdapterFactory } from './hosted-cauri';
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

type StreamListener = (event: { data: string }) => void;

/** EventSource double: the vendor's stream, which tests drive by event name. */
class FakeStream {
  static instances: FakeStream[] = [];
  listeners = new Map<string, StreamListener[]>();
  closed = false;
  constructor(readonly url: string) { FakeStream.instances.push(this); }
  addEventListener(name: string, listener: StreamListener) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() { this.closed = true; }
  fire(name: string, data?: unknown) {
    for (const listener of this.listeners.get(name) ?? []) listener({ data: JSON.stringify(data ?? null) });
  }
}

function liveStream(): FakeStream {
  const stream = FakeStream.instances.filter((instance) => !instance.closed).at(-1);
  if (!stream) throw new Error('No open Cauri stream');
  return stream;
}

describe('Cauri session and transaction outcomes', () => {
  const updateId = '1220' + 'ab'.repeat(32);
  const params = { commandId: 'cmd-app', commands: [{ CreateCommand: {} }] };
  let gatewayConnected = true;
  let calls: string[] = [];
  let popup: { closed: boolean; location: { replace: ReturnType<typeof vi.fn> }; close(): void };

  beforeEach(() => {
    FakeStream.instances = [];
    gatewayConnected = true;
    calls = [];
    popup = { closed: false, location: { replace: vi.fn() }, close() { this.closed = true; } };
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    vi.stubGlobal('EventSource', FakeStream);
    localStorage.setItem('cauri.session', JSON.stringify({ sessionId: 'session-id', sessionToken: token }));
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
      const { method } = JSON.parse(String(options.body)) as { method: string };
      calls.push(method);
      const result = {
        isConnected: { isConnected: gatewayConnected, isNetworkConnected: gatewayConnected },
        status: { connection: { isConnected: gatewayConnected, isNetworkConnected: gatewayConnected }, network: { networkId: 'canton:da-devnet' } },
        getPrimaryAccount: { partyId: 'party::cauri', networkId: 'canton:devnet' },
        prepareExecute: { userUrl: `${host}/dapp/transaction/cmd-wallet` },
      }[method];
      return new Response(JSON.stringify({ jsonrpc: '2.0', result }));
    }));
  });
  afterEach(() => vi.useRealTimers());

  async function restored() {
    const owner = new NativeConnectionOwner();
    await owner.prepare('cauri', cauriHostedAdapterFactory.create(host), 'devnet');
    await owner.restore({ id: 'cauri', partyId: 'party::cauri', network: 'devnet' });
    expect(owner.getSession()?.id).toBe('cauri');
    return owner;
  }

  function approve(commandId = 'cmd-wallet') {
    window.dispatchEvent(new MessageEvent('message', {
      source: popup as unknown as Window, origin: host, data: { type: 'SPLICE_WALLET_TX_APPROVED', commandId },
    }));
  }

  it('keeps the session through a dropped stream while the gateway still accepts it', async () => {
    const owner = await restored();
    try {
      calls = [];
      liveStream().fire('error');
      await vi.waitFor(() => expect(calls).toContain('isConnected'));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(owner.getSession()?.id).toBe('cauri');
    } finally {
      owner.destroy();
    }
  });

  it('ends the session after a dropped stream once the gateway confirms it is gone', async () => {
    const owner = await restored();
    try {
      gatewayConnected = false;
      liveStream().fire('error');
      await vi.waitFor(() => expect(owner.getSession()).toBeNull());
    } finally {
      owner.destroy();
    }
  });

  it('reports a transfer committed under Cauri\'s own command id with the application\'s id', async () => {
    const owner = await restored();
    try {
      const provider = owner.getProvider('cauri');
      const events: unknown[] = [];
      provider.on('txChanged', (event: unknown) => events.push(event));
      const submitted = provider.request({ method: 'prepareExecuteAndWait', params });
      await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(`${host}/dapp/transaction/cmd-wallet`));
      approve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      liveStream().fire('txChanged', { commandId: 'cmd-wallet', status: 'executed', payload: { updateId } });
      const result = await submitted;
      expect(result).toMatchObject({ tx: { commandId: 'cmd-app', walletCommandId: 'cmd-wallet', payload: { updateId } } });
      expect(normalizeWalletReceipt(result, { commandId: 'cmd-app', walletId: 'cauri' })).toMatchObject({ commandId: 'cmd-app', updateId });
      expect(events).toEqual([expect.objectContaining({ commandId: 'cmd-app', walletCommandId: 'cmd-wallet', status: 'executed' })]);
    } finally {
      owner.destroy();
    }
  });

  it('keeps an event for a command it cannot prove under the wallet\'s own id', async () => {
    const owner = await restored();
    try {
      const provider = owner.getProvider('cauri');
      const events: unknown[] = [];
      provider.on('txChanged', (event: unknown) => events.push(event));
      liveStream().fire('txChanged', { commandId: 'cmd-elsewhere', status: 'executed', payload: { updateId } });
      expect(events).toEqual([{ commandId: 'cmd-elsewhere', status: 'executed', payload: { updateId } }]);
    } finally {
      owner.destroy();
    }
  });

  it('reports a submit whose gateway reply was lost as unknown, and a gateway refusal as definite', async () => {
    const owner = await restored();
    const fetch = vi.mocked(globalThis.fetch);
    const respond = fetch.getMockImplementation()!;
    try {
      fetch.mockImplementation(async (url, options) => {
        if (JSON.parse(String(options?.body)).method === 'prepareExecute') throw new TypeError('Failed to fetch');
        return respond(url, options);
      });
      await expect(owner.getProvider('cauri').request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'cauri', commandId: 'cmd-app' },
      });

      popup.closed = false;
      fetch.mockImplementation(async (url, options) => {
        if (JSON.parse(String(options?.body)).method !== 'prepareExecute') return respond(url, options);
        return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Invalid commands' } }));
      });
      const refused = await owner.getProvider('cauri').request({ method: 'prepareExecuteAndWait', params }).catch((e: unknown) => e);
      expect(refused).toMatchObject({ name: 'CauriRpcError', error: { code: -32602 } });
    } finally {
      owner.destroy();
    }
  });

  it('ends an approved transaction whose outcome never arrives as SUBMISSION_OUTCOME_UNKNOWN', async () => {
    const owner = await restored();
    try {
      const submitted = owner.getProvider('cauri').request({ method: 'prepareExecuteAndWait', params });
      const outcome = expect(submitted).rejects.toMatchObject({
        code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { walletId: 'cauri', commandId: 'cmd-app', reason: 'outcome_not_reported' },
      });
      await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
      vi.useFakeTimers();
      approve();
      await vi.advanceTimersByTimeAsync(CAURI_OUTCOME_TIMEOUT_MS);
      await outcome;
      expect(calls.filter((method) => method === 'prepareExecute')).toHaveLength(1);
    } finally {
      owner.destroy();
    }
  });
});
