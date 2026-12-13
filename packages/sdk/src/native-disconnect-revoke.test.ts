// @vitest-environment jsdom
/**
 * Disconnect of a wallet driven by the native connection owner whose own
 * revoke call fails: the token expired (4100), the gateway is unreachable
 * (-32002), the wallet window answers with an error, or the call hangs.
 *
 * The PartyLayer session is already over at that point. `client.disconnect()`
 * must resolve, report the failure without throwing, and release the wallet's
 * stored session so a vendor token does not outlive the disconnect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import {
  toWalletId,
  WalletNotFoundError,
  type CIP0103Provider,
  type LoggerAdapter,
  type OfficialProviderAdapter,
} from '@partylayer/core';
import type { WalletRegistryV1 } from '@partylayer/registry-client';
import { createPartyLayer } from './client';

const clients: { destroy(): void }[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  vi.restoreAllMocks();
  localStorage.clear();
});

function wallet(disconnectError: unknown) {
  const request = vi.fn(async ({ method }: { method: string }): Promise<unknown> => {
    if (method === 'connect') return { isConnected: true };
    if (method === 'getPrimaryAccount') return { partyId: 'party::alpha', networkId: 'canton:da-devnet' };
    if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
    if (method === 'disconnect') throw disconnectError;
    return null;
  });
  const provider: CIP0103Provider = {
    request: request as CIP0103Provider['request'],
    on: () => provider,
    emit: () => false,
    removeListener: () => provider,
  };
  const official = {
    providerId: 'alpha',
    name: 'Alpha',
    type: 'remote',
    detect: vi.fn(async () => true),
    provider: vi.fn(() => provider),
    teardown: vi.fn(),
    release: vi.fn(),
  } as OfficialProviderAdapter & { teardown: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  return { official, request };
}

function makeClient(adapters: unknown[], logger: LoggerAdapter) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'revoke', origin: 'https://dapp.example' },
    adapters: adapters as never,
    discovery: { announce: false },
    logger,
    logLevel: 'warn',
  });
  clients.push(client);
  const registry = {
    metadata: { registryVersion: '1.0.0', schemaVersion: '1.0.0', publishedAt: '2026-01-01T00:00:00.000Z', channel: 'stable', sequence: 1 },
    wallets: [],
  } as unknown as WalletRegistryV1;
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  return client;
}

const logger = (): LoggerAdapter & { warn: ReturnType<typeof vi.fn> } => ({
  debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
});

describe('disconnect when the wallet cannot revoke its session', () => {
  it.each([
    ['an expired token (4100)', Object.assign(new Error('Unauthorized: session expired'), { code: 4100 })],
    ['an unreachable gateway (-32002)', Object.assign(new Error('gateway unreachable'), { code: -32002 })],
    ['a plain failure', new Error('window answered with an error')],
  ])('resolves, reports %s and releases the wallet session', async (_name, failure) => {
    const a = wallet(failure);
    const log = logger();
    const client = makeClient([a.official], log);
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    const events: string[] = [];
    client.on('session:disconnected', () => events.push('session:disconnected'));
    client.on('error', (event) => events.push(`error:${(event as { error: { code: string } }).error.code}`));

    await expect(client.disconnect()).resolves.toBeUndefined();
    expect(await client.getActiveSession()).toBeNull();
    expect(events).toEqual(['session:disconnected']);
    expect(a.official.release).toHaveBeenCalled();
    expect(a.official.teardown).toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
    expect(JSON.stringify(log.warn.mock.calls)).toMatch(/revoke|disconnect/i);
  });

  it('does not release the wallet session when the revoke succeeds', async () => {
    const a = wallet(undefined);
    a.request.mockImplementation(async ({ method }: { method: string }): Promise<unknown> => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'getPrimaryAccount') return { partyId: 'party::alpha', networkId: 'canton:da-devnet' };
      if (method === 'status') return { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } };
      return null;
    });
    const client = makeClient([a.official], logger());
    await client.prewarm();
    await client.connect({ walletId: toWalletId('alpha') });
    await client.disconnect();
    expect(a.official.release).not.toHaveBeenCalled();
  });
});
