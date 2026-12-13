// @vitest-environment jsdom
/**
 * Window rules for popup and remote CIP-0103 wallets reached through the
 * generic discovery bridge, with no wallet-specific profile:
 *
 * - a blocked login window is POPUP_BLOCKED, not the vendor's own error;
 * - a login window the user closes before approving ends the attempt promptly
 *   as a cancellation, instead of holding the picker until the vendor's own
 *   timeout; an approval message from the wallet's origin keeps it alive;
 * - a connect that is cancelled or times out closes the window it opened, so
 *   nothing can be approved there after the app gave up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterContext, CIP0103Provider, OfficialAdapterFactory, OfficialProviderAdapter } from '@partylayer/core';

vi.mock('@console-wallet/dapp-sdk', () => ({ consoleWallet: {} }));

import { GenericDiscoveryAdapter } from './discovery-adapter';
import { NativeConnectionOwner } from './native-owner';
import { walleyHostedAdapterFactory } from './hosted-walley';
import { cauriHostedAdapterFactory } from './hosted-cauri';
import { valaHostedAdapterFactory } from './hosted-vala';
import { createSupanovaHostedAdapter } from './hosted-supanova';
import { loadDefaultWallet } from './default-wallets';
import { configureWindowRules, hasOwnWindowRules } from './hosted-window';

const HOST = 'https://login.gamma.example';
const ACCOUNT = { partyId: 'party::gamma', networkId: 'canton:da-devnet', publicKey: 'k' };

function fakeWindow() {
  return {
    closed: false,
    postMessage: vi.fn(),
    focus: vi.fn(),
    close: vi.fn(function (this: { closed: boolean }) { this.closed = true; }),
  };
}
type FakeWindow = ReturnType<typeof fakeWindow>;

let popup: FakeWindow;
let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  popup = fakeWindow();
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

/**
 * A vendor provider that opens its login window inside `connect` and answers
 * only when `approve()` is called, like a hosted wallet SDK with a long timeout.
 */
function vendorFactory() {
  let approve!: () => void;
  let connected = false;
  const vendorError = Object.assign(new Error('Request rejected'), { code: 4001 });
  const provider: CIP0103Provider = {
    request: (async ({ method }: { method: string }) => {
      if (method === 'connect') {
        const win = window.open(`${HOST}/login`, 'gamma-login');
        if (!win) throw vendorError;
        await new Promise<void>((resolve) => { approve = resolve; });
        connected = true;
        return { isConnected: true };
      }
      if (method === 'getPrimaryAccount') return ACCOUNT;
      if (method === 'status') return { connection: { isConnected: connected }, network: { networkId: 'canton:da-devnet' } };
      return null;
    }) as CIP0103Provider['request'],
    on: () => provider,
    emit: () => false,
    removeListener: () => provider,
  };
  const official: OfficialProviderAdapter = {
    providerId: 'gamma', name: 'Gamma', type: 'remote',
    detect: async () => true, provider: () => provider, teardown: vi.fn(),
  };
  const factory: OfficialAdapterFactory = { providerId: 'gamma', name: 'Gamma', create: vi.fn(() => official) };
  return { factory, official, approve: () => approve() };
}

const ctx = { network: 'devnet', appName: 'test', origin: 'https://dapp.example' } as unknown as AdapterContext;

describe('generic discovery wallet with no hosted profile', () => {
  it('reports a blocked login window as POPUP_BLOCKED', async () => {
    const { factory } = vendorFactory();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    open.mockReturnValue(null);
    await expect(adapter.connect(ctx)).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
  });

  it('ends the attempt promptly when the user closes the login window', async () => {
    const { factory } = vendorFactory();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    const started = Date.now();
    const attempt = adapter.connect(ctx);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    popup.closed = true;
    await expect(attempt).rejects.toMatchObject({ code: 'USER_REJECTED', details: { reason: 'window_closed' } });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('keeps the attempt alive when the wallet origin reports approval before its window closes', async () => {
    const { factory, approve } = vendorFactory();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    const attempt = adapter.connect(ctx);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    window.dispatchEvent(new MessageEvent('message', {
      source: popup as unknown as Window, origin: HOST, data: { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 't' },
    }));
    popup.closed = true;
    await new Promise((resolve) => setTimeout(resolve, 700));
    approve();
    await expect(attempt).resolves.toMatchObject({ partyId: 'party::gamma' });
  });

  it('ignores an approval message from another origin', async () => {
    const { factory } = vendorFactory();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    const attempt = adapter.connect(ctx);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    window.dispatchEvent(new MessageEvent('message', {
      source: popup as unknown as Window, origin: 'https://evil.example', data: { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS' },
    }));
    popup.closed = true;
    await expect(attempt).rejects.toMatchObject({ code: 'USER_REJECTED' });
  });
});

describe('a wallet that approves outside its window', () => {
  // Such a wallet opens a window but posts no window messages and reports the
  // outcome over its own channel. Closing its window is not a refusal.
  it('does not end a connect when its window closes, with closed-window detection turned off', async () => {
    const { factory, approve } = vendorFactory();
    configureWindowRules(factory, { closedWindow: false });
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    let outcome: unknown = 'pending';
    const attempt = adapter.connect(ctx);
    attempt.then((value) => { outcome = value; }, (error: unknown) => { outcome = error; });
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    popup.closed = true;
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(outcome).toBe('pending');
    approve();
    await expect(attempt).resolves.toMatchObject({ partyId: 'party::gamma' });
  });

  it('can be turned off from the public entry, so an app can reach it', async () => {
    const sdk = await import('./index');
    expect(sdk.configureWindowRules).toBe(configureWindowRules);
    const { factory } = vendorFactory();
    // The mark survives the copy an app's config may make of its factory.
    const configured = { ...sdk.configureWindowRules(factory, { closedWindow: false }) };
    const adapter = new GenericDiscoveryAdapter({ factory: configured, networkHosts: { devnet: HOST } });
    let outcome: unknown = 'pending';
    adapter.connect(ctx).then((value) => { outcome = value; }, (error: unknown) => { outcome = error; });
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    popup.closed = true;
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(outcome).toBe('pending');
  });

  it('still reports a blocked window as POPUP_BLOCKED', async () => {
    const { factory } = vendorFactory();
    configureWindowRules(factory, { closedWindow: false });
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    open.mockReturnValue(null);
    await expect(adapter.connect(ctx)).rejects.toMatchObject({ code: 'POPUP_BLOCKED' });
  });
});

describe('a transaction window closed after it opened', () => {
  it('is SUBMISSION_OUTCOME_UNKNOWN, never a definite failure', async () => {
    const { factory, official } = vendorFactory();
    const provider = official.provider() as CIP0103Provider;
    const original = provider.request.bind(provider);
    (provider as { request: CIP0103Provider['request'] }).request = (async (args: { method: string; params?: unknown }) => {
      if (args.method !== 'prepareExecuteAndWait') return original(args as never);
      window.open(`${HOST}/approve`, 'gamma-approve');
      throw Object.assign(new Error('User closed the approval window'), { code: 4001 });
    }) as CIP0103Provider['request'];
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    adapter.resolveOfficial('devnet' as never);
    const wrapped = (adapter as unknown as { official: OfficialProviderAdapter }).official.provider() as CIP0103Provider;
    await expect(wrapped.request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-1', commands: [{}] } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-1' } });
  });

  it('keeps an explicit refusal with the window still open as the wallet answered', async () => {
    const { factory, official } = vendorFactory();
    const provider = official.provider() as CIP0103Provider;
    const original = provider.request.bind(provider);
    (provider as { request: CIP0103Provider['request'] }).request = (async (args: { method: string; params?: unknown }) => {
      if (args.method !== 'prepareExecuteAndWait') return original(args as never);
      window.open(`${HOST}/approve`, 'gamma-approve');
      throw Object.assign(new Error('Transaction rejected'), { code: -32003 });
    }) as CIP0103Provider['request'];
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    adapter.resolveOfficial('devnet' as never);
    const wrapped = (adapter as unknown as { official: OfficialProviderAdapter }).official.provider() as CIP0103Provider;
    await expect(wrapped.request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd-2', commands: [{}] } }))
      .rejects.toMatchObject({ code: -32003 });
  });
});

describe('the official adapter keeps its own members', () => {
  it('teardown and release still reach the vendor adapter', () => {
    const { factory, official } = vendorFactory();
    (official as unknown as { release: () => void }).release = vi.fn();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    adapter.resolveOfficial('devnet' as never);
    const wrapped = (adapter as unknown as { official: OfficialProviderAdapter & { release(): void } }).official;
    wrapped.teardown?.();
    wrapped.release();
    expect(official.teardown).toHaveBeenCalled();
    expect((official as unknown as { release: ReturnType<typeof vi.fn> }).release).toHaveBeenCalled();
    expect(wrapped.providerId).toBe('gamma');
  });
});

describe('hosted profiles keep their own window rules', () => {
  it.each([
    ['walley', walleyHostedAdapterFactory],
    ['cauri', cauriHostedAdapterFactory],
    ['vala', valaHostedAdapterFactory],
    ['supanova', createSupanovaHostedAdapter('canton:devnet' as never)],
  ])('%s is marked', (_name, factory) => {
    expect(hasOwnWindowRules(factory)).toBe(true);
  });

  it.each(['walley', 'cauri', 'oneswap', 'vala', 'supanova'])('the default %s loader keeps the mark', async (id) => {
    const loaded = await loadDefaultWallet(id, { network: 'devnet', app: { name: 'x' } } as never, 'https://dapp.example');
    expect(hasOwnWindowRules(loaded as object)).toBe(true);
  });
});

describe('a connect that ends without approval closes the window it opened', () => {
  it('closes the window of an aborted connect (modal closed, client timeout)', async () => {
    const { factory } = vendorFactory();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    adapter.resolveOfficial('devnet' as never);
    const owner = new NativeConnectionOwner();
    try {
      await owner.prepare('gamma', (adapter as unknown as { official: OfficialProviderAdapter }).official, 'devnet');
      const controller = new AbortController();
      const attempt = owner.connect('gamma', controller.signal);
      await vi.waitFor(() => expect(open).toHaveBeenCalled());
      controller.abort();
      await expect(attempt).rejects.toBeDefined();
      expect(popup.close).toHaveBeenCalled();
      expect(popup.closed).toBe(true);
    } finally {
      owner.destroy();
    }
  });

  it('closes the Walley approval window when the attempt is abandoned', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ jsonrpc: '2.0', result: null })));
    const owner = new NativeConnectionOwner();
    try {
      await owner.prepare('walley', walleyHostedAdapterFactory.create('https://dev.walley.cc'), 'devnet');
      const controller = new AbortController();
      const attempt = owner.connect('walley', controller.signal);
      await vi.waitFor(() => expect(open).toHaveBeenCalled());
      controller.abort();
      await expect(attempt).rejects.toBeDefined();
      expect(popup.closed).toBe(true);
    } finally {
      owner.destroy();
      vi.unstubAllGlobals();
    }
  });

  it('leaves the window of a successful connect alone', async () => {
    const { factory, approve } = vendorFactory();
    const adapter = new GenericDiscoveryAdapter({ factory, networkHosts: { devnet: HOST } });
    adapter.resolveOfficial('devnet' as never);
    const owner = new NativeConnectionOwner();
    try {
      await owner.prepare('gamma', (adapter as unknown as { official: OfficialProviderAdapter }).official, 'devnet');
      const attempt = owner.connect('gamma');
      await vi.waitFor(() => expect(open).toHaveBeenCalled());
      approve();
      await expect(attempt).resolves.toMatchObject({ account: { partyId: 'party::gamma' } });
      expect(popup.close).not.toHaveBeenCalled();
    } finally {
      owner.destroy();
    }
  });
});
