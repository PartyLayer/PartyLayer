/**
 * Network-mismatch enforcement tests (A1b).
 *
 * A mock adapter reports a wallet network via its connect result; the client is
 * configured for a different network. We assert detection + the 'off'/'guard'/
 * 'strict' policy semantics + the `session:networkMismatch` event payload.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  toWalletId,
  toPartyId,
  toSignature,
  NetworkMismatchError,
  OriginNotAllowedError,
  type AdapterConnectResult,
  type AdapterDetectResult,
  type CapabilityKey,
  type SignedMessage,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer } from './client';
import type { RegistryClient } from '@partylayer/registry-client';

class MockNetAdapter implements WalletAdapter {
  readonly walletId = toWalletId('mock-net');
  readonly name = 'Mock Net Wallet';
  constructor(private readonly walletNetwork: string) {}
  getCapabilities(): CapabilityKey[] {
    return ['connect', 'signMessage', 'submitTransaction'];
  }
  async detectInstalled(): Promise<AdapterDetectResult> {
    return { installed: true };
  }
  async connect(): Promise<AdapterConnectResult> {
    return {
      partyId: toPartyId('party::mock'),
      // The wallet reports ITS network here (the SDK reads result.session.network).
      session: { walletId: this.walletId, network: this.walletNetwork, createdAt: Date.now() },
      capabilities: this.getCapabilities(),
    };
  }
  async disconnect(): Promise<void> {}
  submitTransaction = vi.fn(async (): Promise<never> => {
    throw new Error('The network guard must run before dispatch');
  });
  signMessage = vi.fn(
    async (): Promise<SignedMessage> =>
      ({ signature: toSignature('0xsig'), signedAt: Date.now() } as unknown as SignedMessage),
  );
}

const noopStorage = { get: async () => null, set: async () => {}, remove: async () => {}, clear: async () => {} };
const idCrypto = {
  encrypt: async (d: string) => d,
  decrypt: async (d: string) => d,
  generateKey: async () => 'k',
};

function makeClient(opts: {
  configNetwork: string;
  walletNetwork: string;
  enforcement?: 'off' | 'guard' | 'strict';
}) {
  return createPartyLayer({
    network: opts.configNetwork as 'devnet' | 'testnet' | 'mainnet',
    app: { name: 'net-enforcement-test', origin: 'https://test.example.com' },
    adapters: [new MockNetAdapter(opts.walletNetwork)],
    ...(opts.enforcement ? { networkEnforcement: opts.enforcement } : {}),
    storage: noopStorage as never,
    crypto: idCrypto as never,
    // Hermeticity: never run the EIP-6963 announce round-trip in tests.
    discovery: { announce: false },
  });
}

// HERMETICITY (de-flake): the SDK's RegistryClient defaults to fetching the live
// registry CDN. We stub the global `fetch` to instantly resolve an EMPTY-but-valid
// registry so every registry op succeeds offline: `listWallets()` returns [] +
// the merged mock adapter, and `getWalletEntry('mock-net')` is "not in registry"
// → WalletNotFoundError (which connect catches, exactly as the live CDN behaved —
// mock-net was never in the real registry). No production change; we only stub
// the global fetch the client already uses. Each test runs in <1s with zero I/O.
const EMPTY_REGISTRY = JSON.stringify({
  metadata: {
    registryVersion: '1.0.0',
    schemaVersion: '1.0.0',
    publishedAt: '2026-01-01T00:00:00Z',
    channel: 'stable',
    sequence: 1,
    publisher: 'test',
  },
  wallets: [],
});
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(EMPTY_REGISTRY, { status: 200, headers: { 'content-type': 'application/json' } }),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('network enforcement', () => {
  it('rejects a legacy connection outside its configured origin allowlist', async () => {
    const client = makeClient({ configNetwork: 'devnet', walletNetwork: 'devnet' });
    const registry = (client as unknown as { registryClient: RegistryClient }).registryClient;
    vi.spyOn(registry, 'getWalletEntry').mockResolvedValue({ originAllowlist: ['https://approved.example'] } as never);
    await expect(client.connect({ walletId: toWalletId('mock-net') })).rejects.toBeInstanceOf(OriginNotAllowedError);
    expect(await client.getActiveSession()).toBeNull();
  });
  it("'strict' blocks connect on a mismatch (and still emits the event)", async () => {
    const client = makeClient({ configNetwork: 'mainnet', walletNetwork: 'devnet', enforcement: 'strict' });
    const events: unknown[] = [];
    client.on('session:networkMismatch', (e) => events.push(e));
    await expect(client.connect({ walletId: toWalletId('mock-net') })).rejects.toBeInstanceOf(NetworkMismatchError);
    expect(events).toEqual([
      {
        type: 'session:networkMismatch',
        sessionId: expect.anything(),
        expected: 'canton:da-mainnet',
        actual: 'canton:da-devnet',
        enforced: true,
      },
    ]);
  });

  it("'strict' ends the refused wallet-side connection, so the next connect cannot silently reuse it", async () => {
    const adapter = new MockNetAdapter('devnet');
    const disconnect = vi.spyOn(adapter, 'disconnect');
    const client = createPartyLayer({
      network: 'mainnet',
      app: { name: 'net-enforcement-test', origin: 'https://test.example.com' },
      adapters: [adapter],
      networkEnforcement: 'strict',
      storage: noopStorage as never,
      crypto: idCrypto as never,
      discovery: { announce: false },
    });
    await expect(client.connect({ walletId: toWalletId('mock-net') })).rejects.toBeInstanceOf(NetworkMismatchError);
    await vi.waitFor(() => expect(disconnect).toHaveBeenCalledTimes(1));
    expect(await client.getActiveSession()).toBeNull();
    client.destroy();
  });

  it('records an assumed network on the session, and strict refuses it on mainnet only', async () => {
    const unreported = (network: string, enforcement?: 'strict') => {
      const adapter = new MockNetAdapter(network);
      const connect = adapter.connect.bind(adapter);
      adapter.connect = async () => {
        const result = await connect();
        return { ...result, session: { ...result.session, networkReported: false } };
      };
      return createPartyLayer({
        network: network as 'devnet' | 'mainnet',
        app: { name: 'net-enforcement-test', origin: 'https://test.example.com' },
        adapters: [adapter],
        ...(enforcement ? { networkEnforcement: enforcement } : {}),
        storage: noopStorage as never,
        crypto: idCrypto as never,
        discovery: { announce: false },
      });
    };
    const guarded = unreported('mainnet');
    expect(await guarded.connect({ walletId: toWalletId('mock-net') })).toMatchObject({ networkReported: false });
    guarded.destroy();
    const strictDevnet = unreported('devnet', 'strict');
    await expect(strictDevnet.connect({ walletId: toWalletId('mock-net') })).resolves.toMatchObject({ networkReported: false });
    strictDevnet.destroy();
    const strictMainnet = unreported('mainnet', 'strict');
    await expect(strictMainnet.connect({ walletId: toWalletId('mock-net') }))
      .rejects.toMatchObject({ code: 'NETWORK_MISMATCH' });
    expect(await strictMainnet.getActiveSession()).toBeNull();
    strictMainnet.destroy();
  });

  it('strict refuses a write on an assumed network it cannot ask the wallet about (no native owner)', async () => {
    const adapter = new MockNetAdapter('devnet');
    const connect = adapter.connect.bind(adapter);
    adapter.connect = async () => {
      const result = await connect();
      return { ...result, session: { ...result.session, networkReported: false } };
    };
    const client = createPartyLayer({
      network: 'devnet', app: { name: 'net-enforcement-test', origin: 'https://test.example.com' },
      adapters: [adapter], networkEnforcement: 'strict',
      storage: noopStorage as never, crypto: idCrypto as never, discovery: { announce: false },
    });
    await client.connect({ walletId: toWalletId('mock-net') });
    await expect(client.submitTransaction({ signedTx: { commandId: 'strict-1', commands: [] } }))
      .rejects.toMatchObject({ code: 'NETWORK_MISMATCH', details: expect.objectContaining({ actual: 'unreported' }) });
    expect(adapter.submitTransaction).not.toHaveBeenCalled();
    client.destroy();
  });

  it("'guard' (default) lets connect proceed (flag set) but blocks transactions", async () => {
    const client = makeClient({ configNetwork: 'devnet', walletNetwork: 'canton:mainnet' }); // default guard
    const session = await client.connect({ walletId: toWalletId('mock-net') });
    expect(session.networkMismatch).toEqual({ expected: 'canton:da-devnet', actual: 'canton:da-mainnet' });
    await expect(client.signMessage({ message: 'hello' })).rejects.toBeInstanceOf(NetworkMismatchError);
    await expect(client.submitTransaction({ signedTx: { commands: [] } })).rejects.toBeInstanceOf(NetworkMismatchError);
    const adapter = client.getAdapter('mock-net') as MockNetAdapter;
    expect(adapter.submitTransaction).not.toHaveBeenCalled();
  });

  it("'off' detects + flags + emits but never blocks", async () => {
    const client = makeClient({ configNetwork: 'mainnet', walletNetwork: 'devnet', enforcement: 'off' });
    const events: Array<{ enforced: boolean }> = [];
    client.on('session:networkMismatch', (e) => events.push(e as { enforced: boolean }));
    const session = await client.connect({ walletId: toWalletId('mock-net') });
    expect(session.networkMismatch).toEqual({ expected: 'canton:da-mainnet', actual: 'canton:da-devnet' });
    expect(events[0]?.enforced).toBe(false);
    await expect(client.signMessage({ message: 'hello' } as never)).resolves.toBeTruthy();
  });

  it('matched networks: no flag, no event, transaction proceeds', async () => {
    const client = makeClient({ configNetwork: 'devnet', walletNetwork: 'devnet', enforcement: 'guard' });
    const events: unknown[] = [];
    client.on('session:networkMismatch', (e) => events.push(e));
    const session = await client.connect({ walletId: toWalletId('mock-net') });
    expect(session.networkMismatch).toBeUndefined();
    expect(events).toEqual([]);
    await expect(client.signMessage({ message: 'hello' } as never)).resolves.toBeTruthy();
  });
});
