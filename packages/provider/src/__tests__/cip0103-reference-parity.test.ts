// @vitest-environment jsdom
/**
 * Behaviour the reference dApp SDK (@canton-network/dapp-sdk 1.12.0) and
 * openrpc-dapp-api.json 0.5.0 define, and which this package previously
 * differed from: notification forwarding, the provider request event, the
 * `connected` payload of async wallets, and a failed transaction's own code.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider } from '@partylayer/core';
import { createExtensionChannelProvider } from '../extension-channel';
import { discoverAnnouncedProviders } from '../discovery';
import { handleAsyncConnect, handleAsyncPrepareExecute } from '../async-wallet';
import { PartyLayerProvider } from '../provider';
import { createProviderBridge, type BridgeableClient } from '../bridge';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function push(data: unknown): void {
  window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: window.location.origin }));
}

function fakeWallet(): CIP0103Provider & { fire: (event: string, payload: unknown) => void } {
  const listeners: Record<string, Set<(...args: unknown[]) => void>> = {};
  const wallet = {
    request: vi.fn(async () => null),
    on(event: string, listener: (...args: unknown[]) => void) { (listeners[event] ??= new Set()).add(listener); return wallet; },
    emit: () => true,
    removeListener(event: string, listener: (...args: unknown[]) => void) { listeners[event]?.delete(listener); return wallet; },
    fire(event: string, payload: unknown) { listeners[event]?.forEach((listener) => listener(payload)); },
  };
  return wallet as unknown as CIP0103Provider & { fire: (event: string, payload: unknown) => void };
}

describe('extension channel notifications', () => {
  it('forwards every notification method the wallet pushes, messageSignature included', () => {
    const provider = createExtensionChannelProvider({ target: 'wallet' });
    cleanups.push(() => provider.destroy());
    const signatures = vi.fn();
    const custom = vi.fn();
    provider.on('messageSignature', signatures);
    provider.on('someFutureEvent', custom);
    const signed = { status: 'signed', messageId: 'm-1', signature: 'sig' };
    push({ type: 'SPLICE_WALLET_REQUEST', target: 'wallet', request: { jsonrpc: '2.0', method: 'messageSignature', params: signed } });
    push({ type: 'SPLICE_WALLET_REQUEST', target: 'wallet', request: { jsonrpc: '2.0', method: 'someFutureEvent', params: { a: 1 } } });
    // Another wallet's notification is not ours.
    push({ type: 'SPLICE_WALLET_REQUEST', target: 'other', request: { jsonrpc: '2.0', method: 'messageSignature', params: signed } });
    expect(signatures).toHaveBeenCalledTimes(1);
    expect(signatures).toHaveBeenCalledWith(signed);
    expect(custom).toHaveBeenCalledWith({ a: 1 });
  });
});

describe('canton:requestProvider', () => {
  it('is dispatched with detail {}, as the reference SDK sends it', async () => {
    const details: unknown[] = [];
    const onRequest = (event: Event) => details.push((event as CustomEvent).detail);
    window.addEventListener('canton:requestProvider', onRequest);
    cleanups.push(() => window.removeEventListener('canton:requestProvider', onRequest));
    await discoverAnnouncedProviders({ timeoutMs: 0 });
    expect(details).toEqual([{}]);
  });
});

describe('async (remote) connect', () => {
  const status = {
    provider: { id: 'gateway', providerType: 'remote' },
    connection: { isConnected: true, isNetworkConnected: true },
  };

  it('reads the StatusEvent a `connected` event carries and returns its ConnectResult', async () => {
    const wallet = fakeWallet();
    const done = handleAsyncConnect(wallet, { isConnected: false, isNetworkConnected: false, userUrl: 'https://gw.example/login' });
    wallet.fire('connected', status);
    await expect(done).resolves.toEqual({ isConnected: true, isNetworkConnected: true });
  });

  it('PartyLayerProvider is connected after an async login completes', async () => {
    const wallet = fakeWallet();
    (wallet.request as ReturnType<typeof vi.fn>).mockImplementation(async ({ method }: { method: string }) => {
      if (method === 'connect') {
        setTimeout(() => wallet.fire('connected', status), 0);
        return { isConnected: false, isNetworkConnected: false, userUrl: 'https://gw.example/login' };
      }
      return method === 'status' ? status : null;
    });
    const provider = new PartyLayerProvider({ walletProvider: { id: 'gateway', provider: wallet, source: 'injected' } });
    await expect(provider.request({ method: 'connect' })).resolves.toEqual({ isConnected: true, isNetworkConnected: true });
    expect(provider.isConnected).toBe(true);
  });

  it('times out as -32002 with originalCode TIMEOUT, as the reference SDK reports a timeout', async () => {
    vi.useFakeTimers();
    try {
      const wallet = fakeWallet();
      const done = handleAsyncConnect(wallet, { isConnected: false, isNetworkConnected: false, userUrl: 'https://gw.example' }, { timeoutMs: 10 });
      const assertion = expect(done).rejects.toMatchObject({ code: -32002, data: { originalCode: 'TIMEOUT' } });
      await vi.advanceTimersByTimeAsync(20);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a failed async transaction with the wallet\'s own code', async () => {
    const wallet = fakeWallet();
    const done = handleAsyncPrepareExecute(wallet, 'cmd-1', undefined);
    wallet.fire('txChanged', { status: 'failed', commandId: 'cmd-1', error: { code: 4001, message: 'User rejected the request.' } });
    await expect(done).rejects.toMatchObject({ code: 4001, message: 'User rejected the request.' });
  });
});

describe('bridge txChanged failed', () => {
  it('carries the wallet\'s FailureError', () => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const client = {
      on: (event: string, handler: (event: unknown) => void) => { handlers[event] = handler; return () => {}; },
    } as unknown as BridgeableClient;
    const provider = createProviderBridge(client);
    const events: unknown[] = [];
    provider.on('txChanged', (event: unknown) => events.push(event));
    handlers['tx:status']({
      type: 'tx:status', status: 'failed', commandId: 'cmd-9',
      raw: { tx: { commandId: 'cmd-9', status: 'failed' }, event: { status: 'failed', commandId: 'cmd-9', raw: { status: 'failed', commandId: 'cmd-9', error: { code: -32003, message: 'Rejected by the ledger' } } } },
    });
    expect(events).toEqual([{ status: 'failed', commandId: 'cmd-9', error: { code: -32003, message: 'Rejected by the ledger' } }]);
  });
});
