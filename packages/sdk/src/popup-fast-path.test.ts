/**
 * Popup-safe connect fast-path — regression guards.
 *
 * Two invariants:
 *  1. Gesture survival: for a popup/remote (GenericDiscoveryAdapter) wallet, the
 *     connect path reaches `adapter.connect()` with NO awaited guards in between
 *     (so the wallet's window.open survives the user gesture). Proven by spying
 *     that `listWallets`/`getWallets` is NOT re-run during the fast/prepared
 *     connect.
 *  2. Behavior parity: a normal (injected/announce) wallet ALWAYS takes the
 *     slow path (guards re-run), and a cold cache for a discovery wallet falls
 *     back to the slow path. (The full SDK suite passing is the broader parity
 *     guard.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// createPartyLayer imports getBuiltinAdapters transitively (Console SDK imports
// SVGs that explode under Node) — stub at the module boundary.
vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import {
  toWalletId,
  toPartyId,
  WalletNotFoundError,
  RegistryFetchFailedError,
  RegistryVerificationFailedError,
  OriginNotAllowedError,
  type AdapterConnectResult,
  type AdapterContext,
  type AdapterDetectResult,
  type CapabilityKey,
  type CIP0103Provider,
  type OfficialProviderAdapter,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer } from './client';

function eventlessProvider(): CIP0103Provider {
  const handlers: Record<string, unknown> = {
    connect: { isConnected: true },
    getPrimaryAccount: { partyId: 'party::walley-1', networkId: 'canton:da-devnet' },
    status: { connection: { isConnected: true }, network: { networkId: 'canton:da-devnet' } },
    disconnect: null,
  };
  const provider: CIP0103Provider = {
    request: vi.fn(async (args: { method: string }) => handlers[args.method]) as CIP0103Provider['request'],
    on: () => provider,
    emit: () => false,
    removeListener: () => provider,
  };
  return provider;
}

/** Walley-shaped official adapter (eventless popup/remote). */
function makeOfficial(): OfficialProviderAdapter & { provider: ReturnType<typeof vi.fn> } {
  const provider = eventlessProvider();
  return {
    providerId: 'walley',
    name: 'Walley',
    type: 'browser',
    detect: vi.fn(async () => true),
    provider: vi.fn(() => provider),
  } as OfficialProviderAdapter & { provider: ReturnType<typeof vi.fn> };
}

/** A normal injected-style WalletAdapter (NOT a discovery adapter). */
class NormalAdapter implements WalletAdapter {
  readonly walletId = toWalletId('normal');
  readonly name = 'Normal';
  connect = vi.fn(
    async (_ctx: AdapterContext): Promise<AdapterConnectResult> => ({
      partyId: toPartyId('party::normal-1'),
      session: { walletId: this.walletId },
      capabilities: this.getCapabilities(),
    }),
  );
  getCapabilities(): CapabilityKey[] {
    return ['connect'];
  }
  async detectInstalled(): Promise<AdapterDetectResult> {
    return { installed: true };
  }
  async disconnect(): Promise<void> {}
}

function makeClient() {
  const official = makeOfficial();
  const normal = new NormalAdapter();
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'popup-fast-path test', origin: 'https://test.example.com' },
    adapters: [official, normal],
  });
  // Visibility checks read the registry directly as well as through getWallets.
  // With an empty catalog, the fixture wallets come from the registered adapters.
  const getRegistry = vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({
    metadata: {
      registryVersion: '1.0.0',
      schemaVersion: '1.0.0',
      publishedAt: '2026-01-01T00:00:00.000Z',
      channel: 'stable',
      sequence: 1,
    },
    wallets: [],
  });
  const getWallets = vi
    .spyOn(client.registryClient, 'getWallets')
    .mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(
    new WalletNotFoundError('not-in-registry'),
  );
  return { client, official, normal, getWallets, getRegistry };
}

const WALLEY = toWalletId('walley');

describe('popup-safe connect fast-path', () => {
  beforeEach(() => vi.clearAllMocks());

  it('prepareConnect resolves guards up-front; connect() then reaches adapter.connect with NO re-listing (gesture survival)', async () => {
    const { client, official, getWallets, getRegistry } = makeClient();

    const prepared = await client.prepareConnect({ walletId: WALLEY });
    expect(prepared.walletId).toBe(WALLEY);
    expect(getWallets).toHaveBeenCalled(); // guards resolved during prepare

    const req = vi.mocked(official.provider().request);
    getWallets.mockClear();
    getRegistry.mockClear();
    const connection = prepared.connect();

    // Check before awaiting the connection, while the user gesture is still active.
    expect(req).toHaveBeenCalledWith({ method: 'connect' });
    expect(getWallets).not.toHaveBeenCalled();
    expect(getRegistry).not.toHaveBeenCalled();
    await connection;
  });

  it('after listWallets warms the plan, connect() fast-paths (no re-listing)', async () => {
    const { client, official, getWallets } = makeClient();

    const warmAdapter = client.getAdapter(WALLEY);
    const detectSpy = vi.spyOn(
      warmAdapter as unknown as { detectInstalled: () => Promise<unknown> },
      'detectInstalled',
    );
    await client.listWallets({ includeExperimental: true });
    expect(detectSpy).toHaveBeenCalled();

    getWallets.mockClear();
    const session = await client.connect({ walletId: WALLEY });

    expect(session.walletId).toBe(WALLEY);
    expect(getWallets).not.toHaveBeenCalled(); // fast-path consumed the warm plan
  });

  it('keeps the fast path when a custom picker passes requiredCapabilities or allowWallets', async () => {
    const { client, official, getWallets } = makeClient();
    try {
      await client.listWallets({ includeExperimental: true });
      for (const options of [{ requiredCapabilities: ['connect'] }, { allowWallets: [WALLEY] }]) {
        await client.listWallets({ includeExperimental: true });
        const req = vi.mocked(official.provider().request);
        req.mockClear();
        getWallets.mockClear();
        const connection = client.connect({ walletId: WALLEY, ...options });
        // The wallet is asked inside the click, before any await.
        expect(req).toHaveBeenCalledWith({ method: 'connect' });
        await connection;
        expect(getWallets).not.toHaveBeenCalled();
        await client.disconnect();
      }
    } finally {
      client.destroy();
    }
  });

  it('still refuses a warm wallet outside allowWallets or without a required capability, without opening it', async () => {
    const { client, official } = makeClient();
    try {
      await client.listWallets({ includeExperimental: true });
      vi.mocked(official.provider().request).mockClear();
      await expect(client.connect({ walletId: WALLEY, allowWallets: [toWalletId('normal')] }))
        .rejects.toBeInstanceOf(WalletNotFoundError);
      await expect(client.connect({ walletId: WALLEY, requiredCapabilities: ['signTransaction'] }))
        .rejects.toMatchObject({ code: 'CAPABILITY_NOT_SUPPORTED' });
      expect(vi.mocked(official.provider().request)).not.toHaveBeenCalledWith({ method: 'connect' });
    } finally {
      client.destroy();
    }
  });

  it('PARITY: a normal (non-discovery) wallet always takes the slow path (re-lists)', async () => {
    const { client, getWallets } = makeClient();

    await client.listWallets({ includeExperimental: true }); // would warm only discovery adapters
    getWallets.mockClear();

    await client.connect({ walletId: toWalletId('normal') });
    // Normal wallets never warm/fast-path → connect re-resolves via listWallets.
    expect(getWallets).toHaveBeenCalled();
  });

  it('PARITY: a COLD discovery wallet (no prior listWallets) falls back to the slow path', async () => {
    const { client, getWallets } = makeClient();
    // No listWallets() call → no warm plan.
    await client.connect({ walletId: WALLEY });
    expect(getWallets).toHaveBeenCalled(); // slow path resolved the plan inline
  });

  it('does not fall back to a registered wallet outside the requested allowlist', async () => {
    const { client, official } = makeClient();
    try {
      await expect(client.connect({ walletId: WALLEY, allowWallets: [toWalletId('normal')] }))
        .rejects.toBeInstanceOf(WalletNotFoundError);
      expect(official.provider).not.toHaveBeenCalled();
    } finally {
      client.destroy();
    }
  });

  it('applies registry origin policy when a registered adapter falls back to a synthesized entry', async () => {
    const { client, official } = makeClient();
    try {
      vi.spyOn(client, 'listWallets').mockResolvedValue([]);
      vi.mocked(client.registryClient.getWalletEntry).mockResolvedValue({
        originAllowlist: ['https://approved.example.com'],
      } as never);
      await expect(client.connect({ walletId: WALLEY })).rejects.toBeInstanceOf(OriginNotAllowedError);
      expect(official.provider).not.toHaveBeenCalled();
    } finally {
      client.destroy();
    }
  });

  // Changed: this test used to require that an unreachable registry blocks an
  // application-supplied adapter, while listWallets() lists that same adapter
  // when the registry is unreachable. Listing and connect now agree.
  it('connects an application adapter when the registry was never reachable', async () => {
    const { client, official } = makeClient();
    try {
      vi.spyOn(client, 'listWallets').mockResolvedValue([]);
      vi.mocked(client.registryClient.getWalletEntry).mockRejectedValue(new RegistryFetchFailedError('https://registry.example'));
      await expect(client.connect({ walletId: WALLEY })).resolves.toMatchObject({ walletId: WALLEY });
      expect(official.provider).toHaveBeenCalled();
    } finally {
      client.destroy();
    }
  });

  it('still blocks on a registry that failed its signature check', async () => {
    const { client, official } = makeClient();
    try {
      vi.spyOn(client, 'listWallets').mockResolvedValue([]);
      vi.mocked(client.registryClient.getWalletEntry).mockRejectedValue(
        new RegistryVerificationFailedError('https://registry.example/v1/stable/registry.json'));
      await expect(client.connect({ walletId: WALLEY })).rejects.toBeInstanceOf(RegistryVerificationFailedError);
      expect(official.provider).not.toHaveBeenCalled();
    } finally {
      client.destroy();
    }
  });

  it('keeps registry policy once a registry has loaded', async () => {
    const { client, official } = makeClient();
    try {
      vi.spyOn(client, 'listWallets').mockResolvedValue([]);
      vi.spyOn(client.registryClient, 'getStatus').mockReturnValue({ source: 'cache' } as never);
      vi.mocked(client.registryClient.getWalletEntry).mockRejectedValue(new RegistryFetchFailedError('https://registry.example'));
      await expect(client.connect({ walletId: WALLEY })).rejects.toBeInstanceOf(RegistryFetchFailedError);
      expect(official.provider).not.toHaveBeenCalled();
    } finally {
      client.destroy();
    }
  });

  it('checks execution-time restrictions on a prewarmed connection without opening the wallet', async () => {
    const { client, official } = makeClient();
    try {
      const prepared = await client.prepareConnect({ walletId: WALLEY });
      await expect(prepared.connect({ allowWallets: [toWalletId('normal')] })).rejects.toBeInstanceOf(WalletNotFoundError);
      await expect(prepared.connect({ walletId: toWalletId('normal') })).rejects.toBeInstanceOf(WalletNotFoundError);
      await expect(prepared.connect({ requiredCapabilities: ['signTransaction'] })).rejects.toMatchObject({
        code: 'CAPABILITY_NOT_SUPPORTED',
      });
      expect(official.provider).not.toHaveBeenCalled();
    } finally {
      client.destroy();
    }
  });
});
