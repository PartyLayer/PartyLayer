/**
 * `connect()` without a walletId never picks a wallet that is not installed.
 *
 * It used to take the first catalog row (Console) whether or not its
 * extension was on the page, and the failure surfaced only as an unrelated
 * "not installed" deep inside a store that swallowed it. Now it picks the
 * first wallet present on the page (availability `installed`), and without
 * one it rejects with WALLET_NOT_INSTALLED telling the app to pass a walletId
 * or show a picker.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  toPartyId,
  toWalletId,
  WalletNotFoundError,
  WalletNotInstalledError,
  type AdapterConnectResult,
  type AdapterDetectResult,
  type CapabilityKey,
  type WalletAdapter,
  type WalletInfo,
} from '@partylayer/core';
import { createPartyLayer } from './client';

class StubAdapter implements WalletAdapter {
  readonly walletId;
  readonly name;
  connects = 0;
  constructor(id: string, private readonly availability: AdapterDetectResult) {
    this.walletId = toWalletId(id);
    this.name = id;
  }
  getCapabilities(): CapabilityKey[] { return ['connect']; }
  async detectInstalled(): Promise<AdapterDetectResult> { return this.availability; }
  async connect(): Promise<AdapterConnectResult> {
    this.connects += 1;
    return { partyId: toPartyId(`party::${String(this.walletId)}`), session: { walletId: this.walletId }, capabilities: ['connect'] };
  }
  async disconnect(): Promise<void> {}
}

const row = (id: string): WalletInfo => ({
  walletId: toWalletId(id), name: id, website: '', icons: {}, capabilities: ['connect'],
  adapter: { packageName: 'x', versionRange: '*' }, docs: [], networks: ['devnet'], channel: 'stable',
} as unknown as WalletInfo);

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => clients.splice(0).forEach((client) => client.destroy()));

function setup(adapters: StubAdapter[]) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Auto select', origin: 'https://dapp.test' },
    adapters,
    discovery: { announce: false },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue(adapters.map((adapter) => row(String(adapter.walletId))));
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  return client;
}

const notInstalled: AdapterDetectResult = { installed: false, availability: { kind: 'not-installed' }, reason: 'no extension' };
const popup: AdapterDetectResult = { installed: false, availability: { kind: 'no-local-install' } };
const installed: AdapterDetectResult = { installed: true, availability: { kind: 'installed' } };

describe('connect() without a walletId', () => {
  it('skips an uninstalled catalog wallet and a popup wallet, and connects the installed one', async () => {
    const first = new StubAdapter('console', notInstalled);
    const hosted = new StubAdapter('hosted', popup);
    const present = new StubAdapter('present', installed);
    const client = setup([first, hosted, present]);
    const session = await client.connect();
    expect(session.walletId).toBe(toWalletId('present'));
    expect(first.connects + hosted.connects).toBe(0);
  });

  it('rejects with WALLET_NOT_INSTALLED and guidance when no wallet is installed', async () => {
    const client = setup([new StubAdapter('console', notInstalled), new StubAdapter('hosted', popup)]);
    const error = await client.connect().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WalletNotInstalledError);
    expect(error).toMatchObject({
      code: 'WALLET_NOT_INSTALLED',
      details: { reason: 'no_installed_wallet', candidates: ['console', 'hosted'] },
    });
    expect((error as Error).message).toMatch(/walletId/);
    expect((error as Error).message).toMatch(/picker/);
  });

  it('still connects an explicitly chosen popup wallet', async () => {
    const hosted = new StubAdapter('hosted', popup);
    const client = setup([new StubAdapter('console', notInstalled), hosted]);
    await expect(client.connect({ walletId: 'hosted' })).resolves.toMatchObject({ walletId: 'hosted' });
  });
});
