/**
 * mockWalletInjectionScript: the init-script wallet can start connected, keep
 * its connection across page loads (`persist`), and fail on chosen methods
 * (`scenarios`), so a reload/restore or failure e2e needs nothing else.
 */
import { describe, it, expect } from 'vitest';
import { mockWalletInjectionScript, type MockWalletInjectionOptions } from '../browser';

class FakeMessageEvent extends Event {
  readonly data: unknown;
  constructor(type: string, init: { data?: unknown }) { super(type); this.data = init.data; }
}
class FakeCustomEvent extends Event {
  readonly detail: unknown;
  constructor(type: string, init: { detail?: unknown }) { super(type); this.detail = init.detail; }
}

/** One page load running the script, with storage that outlives the page. */
function load(options: MockWalletInjectionOptions, storage = new Map<string, string>()) {
  const window = new EventTarget();
  const responses = new Map<number, { result?: unknown; error?: { code: number; message: string } }>();
  window.addEventListener('message', (event) => {
    const data = (event as FakeMessageEvent).data as { type?: string; response?: { id: number } };
    if (data?.type === 'SPLICE_WALLET_RESPONSE' && data.response) responses.set(data.response.id, data.response);
  });
  const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } };
  new Function('window', 'location', 'localStorage', 'MessageEvent', 'CustomEvent', mockWalletInjectionScript(options))(
    window, { origin: 'https://app.test' }, localStorage, FakeMessageEvent, FakeCustomEvent);
  let next = 0;
  const call = async (method: string, params?: unknown) => {
    const id = ++next;
    window.dispatchEvent(new FakeMessageEvent('message', {
      data: { type: 'SPLICE_WALLET_REQUEST', target: options.walletId ?? 'mock', request: { jsonrpc: '2.0', id, method, params } },
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return responses.get(id);
  };
  const isConnected = async () =>
    ((await call('status'))?.result as { connection: { isConnected: boolean } }).connection.isConnected;
  return { call, isConnected, storage, window };
}

describe('mockWalletInjectionScript', () => {
  it('starts disconnected and forgets the connection on reload by default', async () => {
    const first = load({});
    expect(await first.isConnected()).toBe(false);
    await first.call('connect');
    expect(await first.isConnected()).toBe(true);
    expect(await load({}, first.storage).isConnected()).toBe(false);
  });

  it('can start connected', async () => {
    expect(await load({ connected: true }).isConnected()).toBe(true);
  });

  it('keeps the connection across page loads with persist, until a disconnect', async () => {
    const first = load({ persist: true });
    await first.call('connect');
    const reloaded = load({ persist: true }, first.storage);
    expect(await reloaded.isConnected()).toBe(true);
    await reloaded.call('disconnect');
    expect(await load({ persist: true, connected: true }, first.storage).isConnected()).toBe(false);
  });

  it('fails the chosen methods with the scenario error', async () => {
    const page = load({ scenarios: { connect: 'userRejected', submitTransaction: 'outcomeUnknown' } });
    expect((await page.call('connect'))?.error?.code).toBe(4001);
    expect((await page.call('prepareExecuteAndWait', { commandId: 'c1' }))?.error?.code).toBe(-32002);
    expect((await page.call('prepareExecute', { commandId: 'c2' }))?.error?.code).toBe(-32002);
    // connect was refused, so the wallet has no session to sign with.
    expect((await page.call('signMessage', { message: 'hi' }))?.error?.code).toBe(4100);
  });
});

describe('mockWalletInjectionScript speaks CIP-0103 as the reference SDK expects', () => {
  it('answers SPLICE_WALLET_EXT_READY with SPLICE_WALLET_EXT_ACK, and spec result shapes', async () => {
    const page = load({});
    const acks: unknown[] = [];
    page.window.addEventListener('message', (event) => {
      const data = (event as FakeMessageEvent).data as { type?: string };
      if (data?.type === 'SPLICE_WALLET_EXT_ACK') acks.push(data);
    });
    page.window.dispatchEvent(new FakeMessageEvent('message', { data: { type: 'SPLICE_WALLET_EXT_READY', target: 'mock' } }));
    page.window.dispatchEvent(new FakeMessageEvent('message', { data: { type: 'SPLICE_WALLET_EXT_READY', target: 'another' } }));
    expect(acks).toEqual([{ type: 'SPLICE_WALLET_EXT_ACK', target: 'mock' }]);
    expect((await page.call('connect'))?.result).toEqual({ isConnected: true, isNetworkConnected: true });
    expect((await page.call('signMessage', { message: 'hi' }))?.result).toEqual({ signature: 'mock-signature' });
    expect((await page.call('prepareExecute', {}))?.error?.code).toBe(-32602);
    expect((await page.call('disconnect'))?.result).toBeNull();
    expect((await page.call('getPrimaryAccount'))?.error?.code).toBe(4100);
  });
});
