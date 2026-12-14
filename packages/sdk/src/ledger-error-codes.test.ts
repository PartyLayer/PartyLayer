/**
 * A wallet's Ledger API refusal keeps its JSON-RPC code on the provider bridge:
 * a 4100 scope refusal must not read as 4900 "disconnected", nor a -32602
 * invalid-params answer as -32603 "internal error".
 */
import { describe, expect, it, vi } from 'vitest';
import { toPartyId, toWalletId, type AdapterConnectResult, type CapabilityKey, type WalletAdapter } from '@partylayer/core';

vi.mock('@partylayer/registry-client', async () => {
  const actual = await vi.importActual<typeof import('@partylayer/registry-client')>('@partylayer/registry-client');
  const core = await vi.importActual<typeof import('@partylayer/core')>('@partylayer/core');
  class OfflineRegistryClient {
    async getWallets() { return []; }
    async getWalletEntry(id: string) { throw new core.WalletNotFoundError(id); }
    async getRegistry() { return { wallets: [], metadata: {} }; }
    getStatus() { return null; }
  }
  return { ...actual, RegistryClient: OfflineRegistryClient };
});
import { createPartyLayer } from './index';

class LedgerWallet implements WalletAdapter {
  readonly walletId = toWalletId('ledger-wallet');
  readonly name = 'Ledger wallet';
  failure: unknown;
  getCapabilities(): CapabilityKey[] { return ['connect', 'disconnect', 'ledgerApi']; }
  async detectInstalled() { return { installed: true }; }
  async connect(): Promise<AdapterConnectResult> {
    return { partyId: toPartyId('party::l'), session: { walletId: this.walletId, network: 'devnet' }, capabilities: this.getCapabilities() };
  }
  async disconnect() {}
  ledgerApi = vi.fn(async (): Promise<{ response: string }> => { throw this.failure; });
}

const coded = (code: number, message: string) => Object.assign(new Error(message), { code });

describe('ledgerApi errors through the provider bridge', () => {
  it.each([
    ['a 4100 scope refusal', coded(4100, 'Out of scope'), 4100],
    ['invalid params', coded(-32602, 'Invalid params'), -32602],
    ['a 4200 unsupported method', coded(4200, 'Unsupported'), 4200],
    ['a 4900 disconnect', coded(4900, 'Disconnected'), 4900],
    ['a plain object error', { code: 4100, message: 'Unauthorized' }, 4100],
  ])('keeps the wallet code for %s', async (_name, failure, code) => {
    const wallet = new LedgerWallet();
    wallet.failure = failure;
    const client = createPartyLayer({
      network: 'devnet', app: { name: 'ledger-codes', origin: 'https://ledger.example' },
      adapters: [wallet], discovery: { announce: false },
    });
    await client.connect({ walletId: wallet.walletId });
    await expect(client.asProvider().request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/version' } }))
      .rejects.toMatchObject({ code });
    client.destroy();
  });
});
