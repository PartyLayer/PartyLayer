// @vitest-environment jsdom
/**
 * An announced CIP-0103 extension the catalog does not know gets the CIP-0103
 * baseline: restore, ledgerApi and events. Those build on mandatory CIP-0103
 * methods and events, so registry data may switch them off but is never needed
 * to switch them on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { toWalletId, WalletNotFoundError, type StorageAdapter } from '@partylayer/core';
import { createPartyLayer } from './client';
import { announceConfigFromRegistry, getAnnounceCapabilities } from './announce-adapter';

const ORIGIN = 'https://baseline.example.com';
const ANNOUNCE_ID = 'new-ext';
const WALLET_ID = toWalletId(`browser:ext:${ANNOUNCE_ID}`);
const PARTY = 'party::new-ext';
const ACCOUNT = {
  primary: true, partyId: PARTY, status: 'allocated', hint: 'h', publicKey: 'PK', namespace: 'NS',
  networkId: 'canton:devnet', signingProviderId: 'ext',
};
const STATUS = { connection: { isConnected: true }, network: { networkId: 'canton:devnet' } };

/** A fake extension answering the real target-scoped channel provider. */
function installResponder(handlers: Record<string, unknown>) {
  const methods: string[] = [];
  const onRequest = (event: MessageEvent) => {
    // Answer only this page: jsdom delivers a same-window postMessage with an
    // empty origin, a browser with the page origin.
    if (event.origin !== '' && event.origin !== window.location.origin) return;
    const data = event.data as { type?: string; request?: { id: string; method: string } } | undefined;
    if (!data || data.type !== 'SPLICE_WALLET_REQUEST' || !data.request) return;
    const { id, method } = data.request;
    methods.push(method);
    const response = { jsonrpc: '2.0', id, result: handlers[method] ?? null };
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'SPLICE_WALLET_RESPONSE', response }, origin: window.location.origin, source: window,
    }));
  };
  window.addEventListener('message', onRequest as EventListener);
  return { methods, off: () => window.removeEventListener('message', onRequest as EventListener) };
}

function announce(): void {
  window.dispatchEvent(new CustomEvent('canton:announceProvider', {
    detail: { id: ANNOUNCE_ID, name: 'New Extension', target: ANNOUNCE_ID },
  }));
}

function memStorage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    async get(key) { return values.get(key) ?? null; },
    async set(key, value) { values.set(key, value); },
    async remove(key) { values.delete(key); },
    async clear() { values.clear(); },
  };
}

/** A stock client: the catalog knows nothing about the extension. */
function makeClient(storage: StorageAdapter) {
  const client = createPartyLayer({
    network: 'devnet', app: { name: 'baseline', origin: ORIGIN }, adapters: [],
    discovery: { announceTimeoutMs: 0 }, storage,
  });
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ wallets: [] } as never);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockImplementation(async (id: string) => {
    throw new WalletNotFoundError(id);
  });
  return client;
}

describe('announced extension outside the catalog', () => {
  beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

  it('connects, reads the ledger, and restores the same session after a reload', async () => {
    const storage = memStorage();
    const wallet = installResponder({
      connect: { isConnected: true }, status: STATUS, getPrimaryAccount: ACCOUNT,
      ledgerApi: { response: '{"offset":42}' },
    });
    const first = makeClient(storage);
    announce();
    const listed = await first.listWallets({ includeExperimental: true });
    expect(listed.map(w => String(w.walletId))).toContain(String(WALLET_ID));
    expect(first.getAdapter(WALLET_ID)?.getCapabilities()).toEqual(
      expect.arrayContaining(['restore', 'ledgerApi', 'events']),
    );

    const original = await first.connect({ walletId: WALLET_ID });
    const read = await first.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    expect(read.response).toBe('{"offset":42}');
    first.destroy();

    const reloaded = makeClient(storage);
    const expired = vi.fn();
    reloaded.on('session:expired', expired);
    announce();
    const session = await reloaded.getActiveSession();
    expect(session?.sessionId).toBe(original.sessionId);
    expect(session?.partyId).toBe(PARTY);
    expect(expired).not.toHaveBeenCalled();
    wallet.off(); reloaded.destroy();
  });
});

describe("announced extension on another network than the dApp's", () => {
  beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

  async function connectWith(handlers: Record<string, unknown>) {
    const wallet = installResponder({ connect: { isConnected: true }, ...handlers });
    const client = makeClient(memStorage());
    const mismatches: unknown[] = [];
    client.on('session:networkMismatch', event => mismatches.push(event));
    announce();
    await client.listWallets({ includeExperimental: true });
    const session = await client.connect({ walletId: WALLET_ID });
    wallet.off(); client.destroy();
    return { session, mismatches, methods: wallet.methods };
  }

  it("reports Console's mainnet label to a devnet dApp as a mismatch", async () => {
    const { session, mismatches } = await connectWith({
      status: { connection: { isConnected: true } },
      getPrimaryAccount: { ...ACCOUNT, networkId: 'CANTON_NETWORK' },
    });
    expect(session.networkMismatch).toEqual({ expected: 'canton:da-devnet', actual: 'canton:da-mainnet' });
    expect(mismatches).toHaveLength(1);
  });

  it('asks getActiveNetwork when status and the account name no network', async () => {
    const { session, methods } = await connectWith({
      status: { connection: { isConnected: true } },
      getPrimaryAccount: { ...ACCOUNT, networkId: undefined },
      getActiveNetwork: { id: 'CANTON_NETWORK', networkId: 'canton:mainnet' },
    });
    expect(methods).toContain('getActiveNetwork');
    expect(session.network).toBe('canton:mainnet');
    expect(session.networkMismatch).toBeDefined();
  });

  it('keeps an unrecognized network instead of recording the dApp network', async () => {
    const { session } = await connectWith({
      status: { connection: { isConnected: true }, network: { networkId: 'canton:splice-mainnet' } },
      getPrimaryAccount: { ...ACCOUNT, networkId: 'canton:splice-mainnet' },
    });
    expect(session.network).toBe('canton:splice-mainnet');
    expect(session.networkMismatch).toBeDefined();
  });
});

describe('announceConfigFromRegistry: registry data can only switch the baseline off', () => {
  it('an entry without adapter.config keeps restore, ledgerApi and events', () => {
    const config = announceConfigFromRegistry({ adapter: {} });
    expect(config).toMatchObject({ restore: true, ledgerApi: true, events: true, signMessage: true });
    expect(getAnnounceCapabilities(config)).toEqual(
      ['connect', 'signMessage', 'submitTransaction', 'restore', 'ledgerApi', 'events'],
    );
  });

  it('an entry that sets only restore still gets ledgerApi and events', () => {
    expect(announceConfigFromRegistry({ adapter: { config: { restore: true } } }))
      .toMatchObject({ restore: true, ledgerApi: true, events: true });
  });

  it('explicit false switches each one off', () => {
    const config = announceConfigFromRegistry({
      capabilities: { events: false, signMessage: false },
      adapter: { config: { restore: false, ledgerApi: false } },
    });
    expect(getAnnounceCapabilities(config)).toEqual(['connect', 'submitTransaction']);
  });

  it('keeps the opt-in flags opt-in and drops non-string static metadata', () => {
    const config = announceConfigFromRegistry({
      adapter: { config: { metadata: true, staticMetadata: { signingMethod: 'webauthn-prf', bad: 1 } } },
    });
    expect(config.metadata).toBe(true);
    expect(config.signMessageBase64).toBe(false);
    expect(config.staticMetadata).toEqual({ signingMethod: 'webauthn-prf' });
  });
});

describe('announced extension in the picker', () => {
  beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

  // The picker's "Detected" chip and "CIP-0103 Native" section read these.
  it('is listed as a detected CIP-0103 native extension', async () => {
    const wallet = installResponder({ status: STATUS, getPrimaryAccount: ACCOUNT });
    const client = makeClient(memStorage());
    announce();
    const entry = (await client.listWallets({ includeExperimental: true }))
      .find((w) => String(w.walletId) === String(WALLET_ID));
    expect(entry?.metadata).toMatchObject({ announced: 'true', transport: 'extension' });
    expect(entry?.cip0103).toEqual({ native: true });
    wallet.off(); client.destroy();
  });
});
