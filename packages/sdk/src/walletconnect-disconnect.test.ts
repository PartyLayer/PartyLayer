/**
 * client.disconnect() over the real WalletConnectAdapter.
 *
 * The official `@canton-network/dapp-sdk` (1.8.0) WalletConnectAdapter answers
 * `request({ method: 'disconnect' })` by FIRST emitting `statusChanged` with
 * `connection.isConnected: false` (synchronously, dist/index.js `request` →
 * `emitDisconnected('User disconnected')`) and only then deleting the
 * WalletConnect session. The adapter maps a wallet-side `isConnected: false` to
 * `sessionExpired`; our own disconnect must not be reported as an expiry.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import { toWalletId, type Storage } from '@partylayer/core';
import { WalletConnectAdapter } from '@partylayer/adapter-walletconnect';
import { createPartyLayer } from './client';

/** Emits like the official adapter: synchronous, buffered until a listener attaches. */
function vendorFaithfulOfficial() {
  const listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
  const buffer = new Map<string, unknown[][]>();
  let session = false;
  const emit = (event: string, ...args: unknown[]) => {
    if (listeners[event]?.length) {
      listeners[event]!.forEach((l) => l(...args));
      return;
    }
    if (!buffer.has(event)) buffer.set(event, []);
    buffer.get(event)!.push(args);
  };
  const emitDisconnected = (reason: string) =>
    emit('statusChanged', {
      provider: { id: 'walletconnect', providerType: 'mobile' },
      connection: { isConnected: false, isNetworkConnected: false, reason },
    });
  const official = {
    teardown() {},
    on(event: string, listener: (...args: unknown[]) => void) {
      (listeners[event] ??= []).push(listener);
      for (const args of buffer.get(event) ?? []) listener(...args);
      buffer.delete(event);
      return official;
    },
    removeListener(event: string, listener: (...args: unknown[]) => void) {
      listeners[event] = (listeners[event] ?? []).filter((l) => l !== listener);
      return official;
    },
    async request(args: { method: string }) {
      switch (args.method) {
        case 'connect':
          session = true;
          emit('statusChanged', { connection: { isConnected: true, isNetworkConnected: true } });
          return { isConnected: true, isNetworkConnected: true };
        case 'disconnect':
          // Vendor order: the status is emitted before the session is deleted.
          emitDisconnected('User disconnected');
          await Promise.resolve();
          session = false;
          return null;
        case 'getPrimaryAccount':
          return { partyId: 'party::wc', networkId: 'canton:devnet' };
        case 'status':
          return { connection: { isConnected: session }, network: { networkId: 'canton:devnet' } };
        default:
          return {};
      }
    },
    /** The wallet deleted the WalletConnect session (session_delete). */
    walletDeleted() {
      emitDisconnected('Session deleted by wallet');
      session = false;
    },
  };
  return official;
}

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get: async (key: string) => data.get(key) ?? null,
    set: async (key: string, value: string) => void data.set(key, value),
    remove: async (key: string) => void data.delete(key),
    clear: async () => data.clear(),
  } as Storage;
}

async function connectedClient() {
  const official = vendorFaithfulOfficial();
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'wc-disconnect', origin: 'https://wc.example' },
    registryUrl: 'https://unused.invalid',
    discovery: { announceTimeoutMs: 0 },
    adapters: [new WalletConnectAdapter({ projectId: 'p' }, { createOfficialAdapter: async () => official as never })],
    storage: memoryStorage(),
  });
  await client.connect({ walletId: toWalletId('walletconnect') });
  const events: string[] = [];
  client.on('session:disconnected', () => events.push('disconnected'));
  client.on('session:expired', () => events.push('expired'));
  return { client, official, events };
}

describe('WalletConnect session end through the client', () => {
  it('reports our own disconnect as session:disconnected, never session:expired', async () => {
    const { client, events } = await connectedClient();
    await client.disconnect();
    expect(events).toEqual(['disconnected']);
    await expect(client.getActiveSession()).resolves.toBeNull();
  });

  it('still reports a wallet-side session delete as session:expired', async () => {
    const { client, official, events } = await connectedClient();
    official.walletDeleted();
    expect(events).toEqual(['expired']);
    await expect(client.getActiveSession()).resolves.toBeNull();
  });
});
