import { describe, it, expect, vi } from 'vitest';
import { createProviderBridge, type BridgeableClient } from '../bridge';
import { ProviderRpcError, RPC_ERRORS } from '../errors';
import { CIP0103_EVENTS } from '@partylayer/core';

function createMockClient(overrides: Partial<BridgeableClient> = {}): BridgeableClient {
  return {
    connect: vi.fn(async () => ({
      sessionId: 'sess-1' as unknown,
      walletId: 'console' as unknown,
      partyId: 'party-123' as unknown,
      network: 'devnet',
      expiresAt: Date.now() + 3600000,
      capabilitiesSnapshot: ['connect', 'signMessage', 'signTransaction', 'submitTransaction'],
    })),
    disconnect: vi.fn(async () => {}),
    getActiveSession: vi.fn(async () => ({
      sessionId: 'sess-1' as unknown,
      walletId: 'console' as unknown,
      partyId: 'party-123' as unknown,
      network: 'devnet',
      expiresAt: Date.now() + 3600000,
      capabilitiesSnapshot: ['connect', 'signMessage', 'signTransaction', 'submitTransaction'],
    })),
    signMessage: vi.fn(async () => ({
      signature: 'sig-abc' as unknown,
    })),
    signTransaction: vi.fn(async () => ({
      signature: 'actual-signature-fixture',
      signedBy: 'party-123',
      transactionHash: 'tx-hash-1' as unknown,
      signedTx: { encoded: 'signed-data' },
      partyId: 'party-123' as unknown,
    })),
    submitTransaction: vi.fn(async () => ({
      completionOffset: 37,
      transactionHash: 'tx-hash-1' as unknown,
      submittedAt: Date.now(),
      commandId: 'cmd-1',
      updateId: 'update-1',
    })),
    ledgerApi: vi.fn(async () => ({
      response: JSON.stringify({ status: 'ok' }),
    })),
    getRegistryStatus: vi.fn(() => null),
    on: vi.fn(() => () => {}),
    ...overrides,
  };
}

describe('createProviderBridge', () => {
  describe('interface shape', () => {
    it('should return a CIP-0103 Provider', () => {
      const provider = createProviderBridge(createMockClient());
      expect(typeof provider.request).toBe('function');
      expect(typeof provider.on).toBe('function');
      expect(typeof provider.emit).toBe('function');
      expect(typeof provider.removeListener).toBe('function');
    });

    it('on() should return provider for chaining', () => {
      const provider = createProviderBridge(createMockClient());
      const result = provider.on('test', () => {});
      expect(result).toBe(provider);
    });

    it('removeListener() should return provider for chaining', () => {
      const provider = createProviderBridge(createMockClient());
      const handler = () => {};
      provider.on('test', handler);
      const result = provider.removeListener('test', handler);
      expect(result).toBe(provider);
    });
  });

  describe('connect', () => {
    it('should return ConnectResult', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<{ isConnected: boolean }>({
        method: 'connect',
      });
      expect(result.isConnected).toBe(true);
    });

    // `store.connect({ walletId })` reaches the bridge as connect params. They
    // used to be dropped, so the client connected the first wallet instead.
    it('forwards walletId, timeoutMs and signal to client.connect', async () => {
      const client = createMockClient();
      const provider = createProviderBridge(client);
      const controller = new AbortController();
      await provider.request({
        method: 'connect',
        params: { walletId: 'wallet-b', timeoutMs: 300_000, signal: controller.signal, ignored: 'x' },
      });
      expect(client.connect).toHaveBeenCalledWith({
        walletId: 'wallet-b', timeoutMs: 300_000, signal: controller.signal,
      });
    });

    it('forwards allowWallets and requiredCapabilities when they are string lists', async () => {
      const client = createMockClient({ getActiveSession: vi.fn(async () => null) });
      const provider = createProviderBridge(client);
      await provider.request({
        method: 'connect',
        params: { allowWallets: ['wallet-a'], requiredCapabilities: ['signMessage'] },
      });
      expect(client.connect).toHaveBeenCalledWith({
        allowWallets: ['wallet-a'], requiredCapabilities: ['signMessage'],
      });
      await provider.request({ method: 'connect', params: { allowWallets: 'wallet-a', requiredCapabilities: [1] } });
      expect(client.connect).toHaveBeenLastCalledWith();
    });

    it('calls client.connect with no options when no params are given', async () => {
      const client = createMockClient({ getActiveSession: vi.fn(async () => null) });
      const provider = createProviderBridge(client);
      await expect(provider.request({ method: 'connect' })).resolves.toEqual({ isConnected: true, isNetworkConnected: true });
      expect(client.connect).toHaveBeenCalledWith();
    });

    it('answers connect without a second login when a session is already active', async () => {
      const client = createMockClient();
      const provider = createProviderBridge(client);
      const statuses = vi.fn();
      provider.on(CIP0103_EVENTS.STATUS_CHANGED, statuses);
      await expect(provider.request({ method: 'connect' })).resolves.toEqual({ isConnected: true, isNetworkConnected: true });
      await expect(provider.request({ method: 'connect', params: { walletId: 'console' } }))
        .resolves.toEqual({ isConnected: true, isNetworkConnected: true });
      expect(client.connect).not.toHaveBeenCalled();
      expect(statuses).not.toHaveBeenCalled();
    });

    it('reports isConnected and isNetworkConnected, as ConnectResult requires', async () => {
      const connected = createProviderBridge(createMockClient());
      await expect(connected.request({ method: 'isConnected' })).resolves.toEqual({ isConnected: true, isNetworkConnected: true });
      const idle = createProviderBridge(createMockClient({ getActiveSession: vi.fn(async () => null) }));
      await expect(idle.request({ method: 'isConnected' })).resolves.toEqual({
        isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated', networkReason: 'Unauthenticated',
      });
    });
  });

  describe('disconnect', () => {
    it('should call client.disconnect()', async () => {
      const client = createMockClient();
      const provider = createProviderBridge(client);
      await provider.request({ method: 'disconnect' });
      expect(client.disconnect).toHaveBeenCalled();
    });
  });

  describe('isConnected', () => {
    it('should return isConnected true when session exists', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<{ isConnected: boolean }>({
        method: 'isConnected',
      });
      expect(result.isConnected).toBe(true);
    });

    it('should return isConnected false when no session', async () => {
      const client = createMockClient({
        getActiveSession: vi.fn(async () => null),
      });
      const provider = createProviderBridge(client);
      const result = await provider.request<{ isConnected: boolean }>({
        method: 'isConnected',
      });
      expect(result.isConnected).toBe(false);
    });
  });

  describe('status', () => {
    it('should return StatusEvent shape', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<{
        connection: { isConnected: boolean };
        provider: { id: string };
        network: { networkId: string };
      }>({ method: 'status' });

      expect(result.connection.isConnected).toBe(true);
      expect(result.provider.id).toBe('partylayer');
      expect(result.network.networkId).toBe('canton:da-devnet');
    });
  });

  describe('getActiveNetwork', () => {
    it('should return CAIP-2 network', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<{ networkId: string }>({
        method: 'getActiveNetwork',
      });
      expect(result.networkId).toBe('canton:da-devnet');
    });
  });

  describe('listAccounts', () => {
    it('should return accounts array', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<Array<{ primary: boolean; partyId: string }>>({
        method: 'listAccounts',
      });
      expect(Array.isArray(result)).toBe(true);
      expect(result[0].primary).toBe(true);
      expect(result[0].partyId).toBe('party-123');
    });

    it('should return empty array when no session', async () => {
      const client = createMockClient({
        getActiveSession: vi.fn(async () => null),
      });
      const provider = createProviderBridge(client);
      const result = await provider.request<unknown[]>({
        method: 'listAccounts',
      });
      expect(result).toEqual([]);
    });
  });

  describe('getPrimaryAccount', () => {
    it('should return primary account', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<{ primary: boolean; partyId: string }>({
        method: 'getPrimaryAccount',
      });
      expect(result.primary).toBe(true);
      expect(result.partyId).toBe('party-123');
    });

    it('should throw DISCONNECTED when no session', async () => {
      const client = createMockClient({
        getActiveSession: vi.fn(async () => null),
      });
      const provider = createProviderBridge(client);

      try {
        await provider.request({ method: 'getPrimaryAccount' });
        expect.fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderRpcError);
        expect((err as ProviderRpcError).code).toBe(RPC_ERRORS.DISCONNECTED);
      }
    });
  });

  describe('signMessage', () => {
    it('returns SignMessageResult { signature }, never a bare string', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<{ signature: string }>({
        method: 'signMessage',
        params: { message: 'hello' },
      });
      expect(result).toEqual({ signature: 'sig-abc' });
    });

    it('refuses a prepareExecute without a commands array with -32602, before signing or sending', async () => {
      const client = createMockClient();
      const provider = createProviderBridge(client);
      const events = vi.fn();
      provider.on(CIP0103_EVENTS.TX_CHANGED, events);
      for (const params of [{}, { tx: {} }, { commands: 'x' }]) {
        await expect(provider.request({ method: 'prepareExecute', params })).rejects.toMatchObject({ code: -32602 });
        await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({ code: -32602 });
      }
      expect(client.signTransaction).not.toHaveBeenCalled();
      expect(client.submitTransaction).not.toHaveBeenCalled();
      expect(events).not.toHaveBeenCalled();
    });

    it('refuses a message that is not a string with -32602', async () => {
      const provider = createProviderBridge(createMockClient());
      await expect(provider.request({ method: 'signMessage', params: {} })).rejects.toMatchObject({ code: -32602 });
    });
  });

  describe('prepareExecute', () => {
    it('should emit full tx lifecycle: pending -> signed -> executed', async () => {
      const provider = createProviderBridge(createMockClient());
      const handler = vi.fn();
      provider.on(CIP0103_EVENTS.TX_CHANGED, handler);

      await provider.request({
        method: 'prepareExecute',
        params: { commands: [{ CreateCommand: {} }], tx: {} },
      });

      expect(handler).toHaveBeenCalledTimes(3);

      // First call: pending
      expect(handler.mock.calls[0][0]).toMatchObject({
        status: 'pending',
      });
      const commandId = handler.mock.calls[0][0].commandId;
      expect(typeof commandId).toBe('string');

      // Second call: signed
      expect(handler.mock.calls[1][0]).toMatchObject({
        status: 'signed',
        commandId,
        payload: {
          signature: expect.any(String),
          signedBy: 'party-123',
          party: 'party-123',
        },
      });

      // Third call: executed
      expect(handler.mock.calls[2][0]).toMatchObject({
        status: 'executed',
        commandId,
        payload: {
          updateId: 'update-1',
          completionOffset: 37,
        },
      });
    });

    it('should emit pending then failed when signTransaction fails', async () => {
      const client = createMockClient({
        signTransaction: vi.fn(async () => {
          throw new Error('user rejected');
        }),
      });
      const provider = createProviderBridge(client);
      const handler = vi.fn();
      provider.on(CIP0103_EVENTS.TX_CHANGED, handler);

      try {
        await provider.request({
          method: 'prepareExecute',
          params: { commands: [{ CreateCommand: {} }], tx: {} },
        });
        expect.fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderRpcError);
      }

      expect(handler).toHaveBeenCalledTimes(2);
      expect(handler.mock.calls[0][0].status).toBe('pending');
      expect(handler.mock.calls[1][0].status).toBe('failed');
    });

    it('should emit pending, signed, then failed when submission is explicitly rejected', async () => {
      const client = createMockClient({
        submitTransaction: vi.fn(async () => {
          throw Object.assign(new Error('user rejected'), { code: 4001 });
        }),
      });
      const provider = createProviderBridge(client);
      const handler = vi.fn();
      provider.on(CIP0103_EVENTS.TX_CHANGED, handler);

      try {
        await provider.request({
          method: 'prepareExecute',
          params: { commands: [{ CreateCommand: {} }], tx: {} },
        });
        expect.fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderRpcError);
      }

      expect(handler).toHaveBeenCalledTimes(3);
      expect(handler.mock.calls[0][0].status).toBe('pending');
      expect(handler.mock.calls[1][0].status).toBe('signed');
      expect(handler.mock.calls[2][0].status).toBe('failed');
    });

    it('should use consistent commandId across all events', async () => {
      const provider = createProviderBridge(createMockClient());
      const handler = vi.fn();
      provider.on(CIP0103_EVENTS.TX_CHANGED, handler);

      await provider.request({
        method: 'prepareExecute',
        params: { commands: [{ CreateCommand: {} }], tx: {} },
      });

      const commandId = handler.mock.calls[0][0].commandId;
      expect(handler.mock.calls[1][0].commandId).toBe(commandId);
      expect(handler.mock.calls[2][0].commandId).toBe(commandId);
    });
  });

  describe('ledgerApi', () => {
    it('should proxy ledgerApi request when client supports it', async () => {
      const provider = createProviderBridge(createMockClient());
      const result = await provider.request<Record<string, unknown>>({
        method: 'ledgerApi',
        params: {
          requestMethod: 'GET',
          resource: '/v1/state/acs',
        },
      });
      // LedgerApiResult is the parsed response body (openrpc-dapp-api.json 0.5.0).
      expect(result).toEqual({ status: 'ok' });
    });

    it('forwards an OBJECT body to client.ledgerApi unchanged (never "[object Object]")', async () => {
      const client = createMockClient();
      const provider = createProviderBridge(client);
      await provider.request({
        method: 'ledgerApi',
        params: {
          requestMethod: 'post',
          resource: '/v2/state/active-contracts',
          body: { filter: { x: 1 } },
        },
      });
      // The bridge must NOT String() the body — the wallet's adapter normalizes.
      expect(client.ledgerApi).toHaveBeenCalledWith({
        requestMethod: 'post',
        resource: '/v2/state/active-contracts',
        body: { filter: { x: 1 } },
      });
    });

    it('forwards a STRING body + verb case to client.ledgerApi unchanged', async () => {
      const client = createMockClient();
      const provider = createProviderBridge(client);
      await provider.request({
        method: 'ledgerApi',
        params: {
          requestMethod: 'POST',
          resource: '/v2/state/active-contracts',
          body: '{"filter":{}}',
        },
      });
      expect(client.ledgerApi).toHaveBeenCalledWith({
        requestMethod: 'POST',
        resource: '/v2/state/active-contracts',
        body: '{"filter":{}}',
      });
    });

    it('should throw UNSUPPORTED_METHOD when client lacks ledgerApi', async () => {
      const client = createMockClient();
      delete (client as Record<string, unknown>).ledgerApi;
      const provider = createProviderBridge(client);
      try {
        await provider.request({ method: 'ledgerApi' });
        expect.fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderRpcError);
        expect((err as ProviderRpcError).code).toBe(RPC_ERRORS.UNSUPPORTED_METHOD);
      }
    });
  });

  describe('connected event', () => {
    it('does not emit connected for a session:connected (async wallets emit it themselves)', () => {
      const handlers: Record<string, (event: unknown) => void> = {};
      const client = createMockClient({
        on: vi.fn((event: string, handler: (event: unknown) => void) => {
          handlers[event] = handler;
          return () => {};
        }),
      });
      const provider = createProviderBridge(client);
      const connectedHandler = vi.fn();
      provider.on(CIP0103_EVENTS.CONNECTED, connectedHandler);

      // Simulate session:connected event
      handlers['session:connected']?.({
        type: 'session:connected',
        session: {
          partyId: 'party-123',
          network: 'devnet',
        },
      });

      // CIP-0103 defines `connected` for async (remote) wallets only.
      expect(connectedHandler).not.toHaveBeenCalled();
    });

    it('passes a switch or an application logout on as the statusChanged reason', () => {
      const handlers: Record<string, (event: unknown) => void> = {};
      const client = createMockClient({
        on: vi.fn((event: string, handler: (event: unknown) => void) => {
          handlers[event] = handler;
          return () => {};
        }),
      });
      const provider = createProviderBridge(client);
      const statusHandler = vi.fn();
      provider.on(CIP0103_EVENTS.STATUS_CHANGED, statusHandler);
      handlers['session:disconnected']?.({ type: 'session:disconnected', sessionId: 's1', reason: 'switched' });
      handlers['session:disconnected']?.({ type: 'session:disconnected', sessionId: 's2', reason: 'disconnect' });
      handlers['session:disconnected']?.({ type: 'session:disconnected', sessionId: 's3' });
      // The reason travels as ConnectResult.reason; StatusEvent has no top-level reason.
      expect(statusHandler.mock.calls.map(([event]) => (event as { connection: { reason?: string } }).connection.reason))
        .toEqual(['switched', 'disconnect', 'Unauthenticated']);
      expect(statusHandler.mock.calls.every(([event]) => !('reason' in (event as object)))).toBe(true);
      expect(statusHandler.mock.calls.every(([event]) =>
        (event as { connection: { isConnected: boolean } }).connection.isConnected === false)).toBe(true);
    });

    it('should emit statusChanged and accountsChanged, and no connected, on session:connected', () => {
      const handlers: Record<string, (event: unknown) => void> = {};
      const client = createMockClient({
        on: vi.fn((event: string, handler: (event: unknown) => void) => {
          handlers[event] = handler;
          return () => {};
        }),
      });
      const provider = createProviderBridge(client);

      const statusHandler = vi.fn();
      const accountsHandler = vi.fn();
      const connectedHandler = vi.fn();
      provider.on(CIP0103_EVENTS.STATUS_CHANGED, statusHandler);
      provider.on(CIP0103_EVENTS.ACCOUNTS_CHANGED, accountsHandler);
      provider.on(CIP0103_EVENTS.CONNECTED, connectedHandler);

      handlers['session:connected']?.({
        type: 'session:connected',
        session: {
          partyId: 'party-456',
          network: 'testnet',
        },
      });

      expect(statusHandler).toHaveBeenCalledTimes(1);
      expect(statusHandler.mock.calls[0][0]).toMatchObject({ connection: { isConnected: true, isNetworkConnected: true } });
      expect(accountsHandler).toHaveBeenCalledTimes(1);
      expect(connectedHandler).not.toHaveBeenCalled();
    });
  });

  describe('unsupported method', () => {
    it('should throw UNSUPPORTED_METHOD for unknown methods', async () => {
      const provider = createProviderBridge(createMockClient());
      try {
        await provider.request({ method: 'nonExistentMethod' });
        expect.fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderRpcError);
        expect((err as ProviderRpcError).code).toBe(RPC_ERRORS.UNSUPPORTED_METHOD);
      }
    });
  });

  describe('error wrapping', () => {
    it('should wrap client errors as ProviderRpcError', async () => {
      const client = createMockClient({
        getActiveSession: vi.fn(async () => null),
        connect: vi.fn(async () => {
          throw new Error('connection refused');
        }),
      });
      const provider = createProviderBridge(client);

      try {
        await provider.request({ method: 'connect' });
        expect.fail('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderRpcError);
      }
    });
  });
});
