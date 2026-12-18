import { describe, expect, it, vi } from 'vitest';
import type { CIP0103Provider, CIP0103RequestPayload } from '@partylayer/core';
import { JSON_RPC_ERRORS, ProviderRpcError } from '@partylayer/provider';
import { createSessionProvider } from './session-provider';

function fixture() {
  function wallet(): CIP0103Provider {
    return {
      request: vi.fn(async () => ({ result: 'fixture' })),
      on: vi.fn().mockReturnThis(),
      emit: vi.fn().mockReturnValue(false),
      removeListener: vi.fn().mockReturnThis(),
    };
  }
  const bridge = wallet();
  const native = wallet();
  const getNative = vi.fn<[], CIP0103Provider | null>(() => null);
  const ensureSession = vi.fn(async () => undefined);
  const guardNetwork = vi.fn();
  const facade = createSessionProvider({
    bridge, native: getNative, ensureSession, guardNetwork,
    subscribe: vi.fn(() => () => {}),
  });
  // Construction observes no native wallet. Requests below can route to one,
  // without initial account/status reads obscuring their transport call counts.
  getNative.mockReturnValue(native);
  getNative.mockClear();
  return { ...facade, bridge, native, getNative, ensureSession, guardNetwork };
}

describe('session provider request validation', () => {
  it.each([
    { name: 'undefined', payload: undefined },
    { name: 'null', payload: null },
    { name: 'boolean', payload: false },
    { name: 'number', payload: 7 },
    { name: 'string', payload: 'status' },
    { name: 'array', payload: [] },
    { name: 'missing method', payload: {} },
    { name: 'undefined method', payload: { method: undefined } },
    { name: 'null method', payload: { method: null } },
    { name: 'numeric method', payload: { method: 7 } },
    { name: 'object method', payload: { method: {} } },
  ])('rejects $name before session or routing work', async ({ payload }) => {
    const f = fixture();
    try {
      const result = f.provider.request(payload as unknown as CIP0103RequestPayload);
      expect(result).toBeInstanceOf(Promise);
      await expect(result).rejects.toBeInstanceOf(ProviderRpcError);
      await expect(result).rejects.toMatchObject({
        code: JSON_RPC_ERRORS.INVALID_REQUEST,
        message: expect.stringMatching(/\S/),
      });
      expect(f.ensureSession).not.toHaveBeenCalled();
      expect(f.getNative).not.toHaveBeenCalled();
      expect(f.bridge.request).not.toHaveBeenCalled();
      expect(f.native.request).not.toHaveBeenCalled();
      expect(f.guardNetwork).not.toHaveBeenCalled();
    } finally { f.destroy(); }
  });

  for (const method of ['connect', 'status', 'ledgerApi', 'futureMethod']) {
    it.each([
      { name: 'null', params: null },
      { name: 'boolean', params: true },
      { name: 'number', params: 7 },
      { name: 'string', params: 'invalid' },
    ])(`rejects $name params for ${method} before session or routing work`, async ({ params }) => {
      const f = fixture();
      try {
        const result = f.provider.request({ method, params } as unknown as CIP0103RequestPayload);
        await expect(result).rejects.toBeInstanceOf(ProviderRpcError);
        await expect(result).rejects.toMatchObject({
          code: JSON_RPC_ERRORS.INVALID_PARAMS,
          message: expect.stringMatching(/\S/),
        });
        expect(f.ensureSession).not.toHaveBeenCalled();
        expect(f.getNative).not.toHaveBeenCalled();
        expect(f.bridge.request).not.toHaveBeenCalled();
        expect(f.native.request).not.toHaveBeenCalled();
        expect(f.guardNetwork).not.toHaveBeenCalled();
      } finally { f.destroy(); }
    });
  }

  it.each([
    { name: 'omitted params', payload: { method: 'futureMethod' } },
    { name: 'undefined params', payload: { method: 'futureMethod', params: undefined } },
    { name: 'object params', payload: { method: 'futureMethod', params: { enabled: true } } },
    { name: 'array params', payload: { method: 'futureMethod', params: ['value', 7] } },
    { name: 'empty method string', payload: { method: '' } },
  ])('forwards an unknown method with $name unchanged', async ({ payload }) => {
    const f = fixture();
    try {
      await expect(f.provider.request(payload)).resolves.toEqual({ result: 'fixture' });
      expect(f.ensureSession).toHaveBeenCalledOnce();
      expect(f.getNative).toHaveBeenCalledOnce();
      expect(f.native.request).toHaveBeenCalledOnce();
      expect(vi.mocked(f.native.request).mock.calls[0]?.[0]).toBe(payload);
      expect(f.bridge.request).not.toHaveBeenCalled();
      expect(f.guardNetwork).not.toHaveBeenCalled();
    } finally { f.destroy(); }
  });

  it('connects through the compatibility bridge, then answers with the native wallet\'s own ConnectResult', async () => {
    const f = fixture();
    const payload = { method: 'connect' };
    vi.mocked(f.native.request).mockResolvedValue({
      provider: { id: 'wallet', providerType: 'browser' },
      connection: { isConnected: true, isNetworkConnected: true },
    });
    try {
      await expect(f.provider.request(payload)).resolves.toEqual({ isConnected: true, isNetworkConnected: true });
      expect(f.bridge.request).toHaveBeenCalledWith(payload);
      expect(f.native.request).toHaveBeenCalledWith({ method: 'status' });
      expect(f.ensureSession).not.toHaveBeenCalled();
      expect(f.guardNetwork).not.toHaveBeenCalled();
    } finally { f.destroy(); }
  });

  it('keeps the bridge ConnectResult when the native wallet cannot report its status', async () => {
    const f = fixture();
    vi.mocked(f.native.request).mockRejectedValue(new Error('unavailable'));
    try {
      await expect(f.provider.request({ method: 'connect' })).resolves.toEqual({ result: 'fixture' });
    } finally { f.destroy(); }
  });

  it.each(['disconnect', 'signMessage'])('keeps valid %s on the compatibility bridge', async method => {
    const f = fixture();
    const payload = { method, params: { message: 'fixture' } };
    try {
      await f.provider.request(payload);
      expect(f.bridge.request).toHaveBeenCalledWith(payload);
      expect(f.ensureSession).not.toHaveBeenCalled();
      expect(f.getNative).not.toHaveBeenCalled();
      expect(f.native.request).not.toHaveBeenCalled();
      expect(f.guardNetwork).not.toHaveBeenCalled();
    } finally { f.destroy(); }
  });

  it.each(['getPrimaryAccount', 'listAccounts', 'status', 'ledgerApi', 'prepareExecute'])('preserves native %s routing and write guards', async method => {
    const f = fixture();
    const payload = { method, params: {} };
    try {
      await f.provider.request(payload);
      expect(f.ensureSession).toHaveBeenCalledOnce();
      expect(f.native.request).toHaveBeenCalledWith(payload);
      expect(f.bridge.request).not.toHaveBeenCalled();
      expect(f.guardNetwork).toHaveBeenCalledTimes(['ledgerApi', 'prepareExecute'].includes(method) ? 1 : 0);
    } finally { f.destroy(); }
  });

  it('retains bridge fallback when there is no native provider', async () => {
    const f = fixture();
    f.getNative.mockReturnValue(null);
    try {
      await f.provider.request({ method: 'status' });
      expect(f.ensureSession).toHaveBeenCalledOnce();
      expect(f.bridge.request).toHaveBeenCalledWith({ method: 'status' });
      expect(f.native.request).not.toHaveBeenCalled();
      expect(f.guardNetwork).not.toHaveBeenCalled();
    } finally { f.destroy(); }
  });
});

describe('native execute results are raw', () => {
  // The facade does not apply the receipt contract to native results: rewriting
  // `payload.updateId` would leave an `executed` result outside the CIP-0103
  // shape, and turning it into an error could invite a retry of a write the
  // wallet already accepted. Only a contradiction is rejected.
  it.each(['prepareExecute', 'prepareExecuteAndWait'])('%s returns the wallet result unchanged', async (method) => {
    const f = fixture();
    try {
      const result = { tx: { status: 'executed', commandId: 'cmd', payload: { updateId: 'not-a-canton-id', completionOffset: 1 } } };
      vi.mocked(f.native.request).mockResolvedValueOnce(result);
      await expect(f.provider.request({ method, params: { commandId: 'cmd', commands: [] } })).resolves.toBe(result);
      expect(result.tx.payload.updateId).toBe('not-a-canton-id');
    } finally { f.destroy(); }
  });

  it('rejects a native result for another command as an unknown outcome', async () => {
    const f = fixture();
    try {
      vi.mocked(f.native.request).mockResolvedValueOnce({ tx: { status: 'executed', commandId: 'other' } });
      await expect(f.provider.request({ method: 'prepareExecuteAndWait', params: { commandId: 'cmd', commands: [] } }))
        .rejects.toMatchObject({ data: { originalCode: 'SUBMISSION_OUTCOME_UNKNOWN' } });
    } finally { f.destroy(); }
  });
});

describe('session provider events (reference dApp SDK parity)', () => {
  function events(endedStatus?: () => unknown) {
    const listeners: Record<string, Set<(...args: unknown[]) => void>> = {};
    const make = (request: (args: CIP0103RequestPayload) => Promise<unknown>) => {
      const provider = {
        request: vi.fn(request),
        on: vi.fn((event: string, listener: (...args: unknown[]) => void) => { (listeners[event] ??= new Set()).add(listener); return provider; }),
        emit: vi.fn(() => false),
        removeListener: vi.fn((event: string, listener: (...args: unknown[]) => void) => { listeners[event]?.delete(listener); return provider; }),
      };
      return provider as unknown as CIP0103Provider;
    };
    const walletStatus = {
      provider: { id: 'wallet', version: '0.5.0', providerType: 'browser' },
      connection: { isConnected: true, isNetworkConnected: true },
      network: { networkId: 'canton:da-devnet' },
    };
    const native = make(async ({ method }) => (method === 'status' ? walletStatus : method === 'listAccounts' ? [] : null));
    const bridgeListeners: Record<string, Set<(...args: unknown[]) => void>> = {};
    const bridge = {
      request: vi.fn(async () => null),
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => { (bridgeListeners[event] ??= new Set()).add(listener); return bridge; }),
      emit: vi.fn(() => false),
      removeListener: vi.fn(() => bridge),
    } as unknown as CIP0103Provider;
    let active: CIP0103Provider | null = null;
    let changed: () => void = () => {};
    const facade = createSessionProvider({
      bridge, native: () => active, ensureSession: async () => undefined, guardNetwork: () => undefined, endedStatus,
      subscribe: (callback) => { changed = callback; return () => {}; },
    });
    const seen: Array<[string, unknown]> = [];
    for (const name of ['statusChanged', 'accountsChanged', 'txChanged', 'connected', 'messageSignature']) {
      facade.provider.on(name, (payload: unknown) => seen.push([name, payload]));
    }
    return {
      facade, seen,
      attach: () => { active = native; changed(); },
      detach: () => { active = null; changed(); },
      walletPush: (name: string, payload: unknown) => listeners[name]?.forEach((listener) => listener(payload)),
      bridgePush: (name: string, payload: unknown) => bridgeListeners[name]?.forEach((listener) => listener(payload)),
    };
  }

  it('does not synthesize a connected event when a native wallet attaches', async () => {
    const e = events();
    e.attach();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(e.seen.map(([name]) => name)).not.toContain('connected');
    expect(e.seen.find(([name]) => name === 'statusChanged')?.[1]).toMatchObject({ provider: { id: 'wallet' } });
    e.facade.destroy();
  });

  it('forwards the wallet\'s own connected and messageSignature events', () => {
    const e = events();
    e.attach();
    const status = { provider: { id: 'wallet', providerType: 'remote' }, connection: { isConnected: true, isNetworkConnected: true } };
    e.walletPush('connected', status);
    e.walletPush('messageSignature', { status: 'signed', messageId: 'm', signature: 's' });
    expect(e.seen).toContainEqual(['connected', status]);
    expect(e.seen).toContainEqual(['messageSignature', { status: 'signed', messageId: 'm', signature: 's' }]);
    e.facade.destroy();
  });

  it('reports a native session\'s end as that wallet\'s status, with its own disconnected connection', async () => {
    const e = events();
    e.attach();
    await new Promise((resolve) => setTimeout(resolve, 0));
    e.seen.length = 0;
    // The wallet pushes its disconnected status; the client then ends the session.
    const ended = {
      provider: { id: 'wallet', version: '0.5.0', providerType: 'browser' },
      connection: { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated' },
    };
    e.walletPush('statusChanged', ended);
    e.detach();
    e.bridgePush('statusChanged', { provider: { id: 'partylayer', providerType: 'browser' }, connection: { isConnected: false, isNetworkConnected: false } });
    await Promise.resolve();
    const statuses = e.seen.filter(([name]) => name === 'statusChanged').map(([, payload]) => payload);
    // Reported once, not again by the client's own end of the session.
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toEqual({
      provider: { id: 'wallet', version: '0.5.0', providerType: 'browser' },
      connection: { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated' },
    });
    e.facade.destroy();
  });

  it('keeps PartyLayer\'s reason in connection.reason when it ended the session', async () => {
    const e = events();
    e.attach();
    await new Promise((resolve) => setTimeout(resolve, 0));
    e.seen.length = 0;
    e.detach();
    e.bridgePush('statusChanged', { provider: { id: 'partylayer', providerType: 'browser' }, connection: { isConnected: false, isNetworkConnected: false, reason: 'switched' } });
    await Promise.resolve();
    expect(e.seen).toEqual([['statusChanged', {
      provider: { id: 'wallet', version: '0.5.0', providerType: 'browser' },
      connection: { isConnected: false, isNetworkConnected: false, reason: 'switched' },
    }]]);
    e.facade.destroy();
  });

  it('reports the status the wallet ended the session with, even when the session was already gone', async () => {
    const ended = {
      provider: { id: 'wallet', version: '0.5.0', providerType: 'browser' },
      connection: { isConnected: false, isNetworkConnected: false, reason: 'Logged out', networkReason: 'Logged out' },
    };
    const e = events(() => ended);
    e.attach();
    await new Promise((resolve) => setTimeout(resolve, 0));
    e.seen.length = 0;
    // The owner ended the session on the wallet's push before this facade saw it.
    e.detach();
    e.bridgePush('statusChanged', { provider: { id: 'partylayer', providerType: 'browser' }, connection: { isConnected: false, isNetworkConnected: false } });
    await Promise.resolve();
    expect(e.seen).toEqual([['statusChanged', ended]]);
    e.facade.destroy();
  });
});
