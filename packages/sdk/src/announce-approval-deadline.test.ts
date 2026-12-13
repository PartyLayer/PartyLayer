// @vitest-environment jsdom
/**
 * An announced CIP-0103 extension may take longer than 30 s to approve a
 * connect (unlock, then a passkey). The connect must follow the caller's
 * `timeoutMs`, not a fixed channel limit: a channel that gave up first reported
 * a timeout while the extension still showed the approval, and the later
 * approval connected the wallet with no PartyLayer session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import { toWalletId, WalletNotFoundError } from '@partylayer/core';
import { createPartyLayer } from './client';

const ANNOUNCE_ID = 'slow-ext';
const WALLET_ID = toWalletId(`browser:ext:${ANNOUNCE_ID}`);
const ACCOUNT = {
  primary: true, partyId: 'party::slow', status: 'allocated', hint: 'h', publicKey: 'PK', namespace: 'NS',
  networkId: 'canton:devnet', signingProviderId: 'ext',
};
const HANDLERS: Record<string, unknown> = {
  connect: { isConnected: true },
  status: { connection: { isConnected: true }, network: { networkId: 'canton:devnet' } },
  getPrimaryAccount: ACCOUNT,
};

/** A fake extension that answers `connect` only after `connectDelayMs`. */
function installResponder(connectDelayMs: number) {
  const onRequest = (event: MessageEvent) => {
    if (event.origin !== '' && event.origin !== window.location.origin) return;
    const data = event.data as { type?: string; request?: { id: string; method: string } } | undefined;
    if (!data || data.type !== 'SPLICE_WALLET_REQUEST' || !data.request) return;
    const { id, method } = data.request;
    const reply = () => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id, result: HANDLERS[method] ?? null } },
      origin: window.location.origin, source: window,
    }));
    if (method === 'connect') setTimeout(reply, connectDelayMs);
    else reply();
  };
  window.addEventListener('message', onRequest as EventListener);
  return () => window.removeEventListener('message', onRequest as EventListener);
}

function makeClient() {
  const client = createPartyLayer({
    network: 'devnet', app: { name: 'deadline', origin: 'https://deadline.example.com' }, adapters: [],
    discovery: { announceTimeoutMs: 0 },
  });
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ wallets: [] } as never);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockImplementation(async (id: string) => {
    throw new WalletNotFoundError(id);
  });
  return client;
}

describe('announced extension connect deadline', () => {
  let off: (() => void) | undefined;
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { off?.(); off = undefined; vi.useRealTimers(); });

  async function settleAfter(connectDelayMs: number, timeoutMs: number, advanceMs: number) {
    off = installResponder(connectDelayMs);
    const client = makeClient();
    window.dispatchEvent(new CustomEvent('canton:announceProvider', {
      detail: { id: ANNOUNCE_ID, name: 'Slow Extension', target: ANNOUNCE_ID },
    }));
    await client.listWallets({ includeExperimental: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let outcome: unknown = 'pending';
    client.connect({ walletId: WALLET_ID, timeoutMs }).then(
      (session) => { outcome = { partyId: String(session.partyId) }; },
      (error: { code?: string; message?: string }) => { outcome = { code: error.code, message: error.message }; },
    );
    for (let elapsed = 0; elapsed < advanceMs && outcome === 'pending'; elapsed += 1_000) {
      await vi.advanceTimersByTimeAsync(1_000);
    }
    return { client, outcome };
  }

  it('waits for an approval given after 35 s when the caller allows 300 s', async () => {
    const { client, outcome } = await settleAfter(35_000, 300_000, 40_000);
    expect(outcome).toEqual({ partyId: 'party::slow' });
    expect((await client.getActiveSession())?.partyId).toBe('party::slow');
    client.destroy();
  });

  it("ends at the caller's deadline and names it", async () => {
    const { client, outcome } = await settleAfter(60_000, 45_000, 50_000);
    expect(outcome).toMatchObject({ code: 'TIMEOUT', message: expect.stringContaining('45000ms') });
    client.destroy();
  });
});
