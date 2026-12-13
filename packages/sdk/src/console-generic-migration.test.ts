// @vitest-environment jsdom
/**
 * Console -> generic CIP-0103 announce path migration (Faz 2).
 *
 * Proves: with ConsoleAdapter NO LONGER in getBuiltinAdapters() defaults, a
 * Console announcing on canton:announceProvider (flat detail, id lpnf…) is
 * served by an auto-configured GenericAnnounceAdapter (registry
 * transport:'announce'), connectable, with the SAME single-entry guarantees as
 * the bespoke path. Also pins the networkId-resolution fix for Console AND Send.
 *
 * Source touched by this migration:
 *   - registry console entry: adapter.transport:'announce' + config.restore.
 *   - builtin-adapters.ts: ConsoleAdapter removed from defaults (still exported).
 *   - announce-adapter.ts: network capture reads Console's environment labels.
 *     "CANTON_NETWORK" is Console's MAINNET label (CANTON_NETWORK_DEV and
 *     CANTON_NETWORK_TEST are devnet and testnet), so a Console on mainnet is
 *     reported as a mismatch to a devnet dApp instead of silently accepted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// createPartyLayer pulls getBuiltinAdapters transitively, which imports the
// ConsoleAdapter module (its SVG imports explode under Node) — stub the SDK.
vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import {
  detectNetworkMismatch,
  toWalletId,
  type AdapterContext,
  type CIP0103Provider,
  type WalletInfo,
} from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericAnnounceAdapter } from './announce-adapter';
// Canton update ids are SHA-256 multihashes (1220 + 64 hex); receipts accept only those.
const SEND_UPDATE = '1220' + '5e'.repeat(32);
const CONSOLE_UPDATE = '1220' + 'c0'.repeat(32);

const CONSOLE_ID = 'lpnfhpbpmlobjlgkdmnjieeihjmihhjd';
const SEND_ID = 'ldmohiccoioolenadmogclhoklmanpgi';

type Rec = CIP0103Provider & { calls: Array<{ method: string; params?: unknown }> };

/**
 * Console-shaped provider per the VERIFIED real extension:
 *  - status() has NO network field; status().provider.id == CONSOLE_ID
 *  - getPrimaryAccount().networkId is Console's environment label:
 *    CANTON_NETWORK_DEV / CANTON_NETWORK_TEST / CANTON_NETWORK (mainnet)
 *  - prepareExecute EXISTS (generic submit is viable)
 */
function consoleRecorder(label = 'CANTON_NETWORK_DEV', activeNetwork?: unknown): Rec {
  const calls: Array<{ method: string; params?: unknown }> = [];
  const p = {
    calls,
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      calls.push({ method, params });
      if (method === 'status') return { provider: { id: CONSOLE_ID } }; // NO network
      if (method === 'getPrimaryAccount')
        return { partyId: 'party::console', publicKey: 'pk', ...(label ? { networkId: label } : {}) };
      if (method === 'getActiveNetwork') return activeNetwork;
      if (method === 'connect') return { isConnected: true };
      // Was: `if (method === 'prepareExecute') return { transactionHash: CONSOLE_UPDATE, submittedAt: 1 }`
      // — the fire-and-forget verb pretending to return a receipt. Console
      // implements the awaited verb, so the fixture answers that one with what
      // the standard says it returns.
      if (method === 'prepareExecuteAndWait')
        return { tx: { commandId: 'cmd-console', payload: { updateId: CONSOLE_UPDATE, completionOffset: 1 } } };
      return {};
    },
    on() {
      return p;
    },
    emit() {
      return true;
    },
    removeListener() {
      return p;
    },
  };
  return p as unknown as Rec;
}

/** Send-shaped provider whose status() reports a RECOGNIZED network. */
function sendRecorder(opts: { statusNetwork?: string } = {}): Rec {
  const calls: Array<{ method: string; params?: unknown }> = [];
  const p = {
    calls,
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      calls.push({ method, params });
      if (method === 'status')
        return opts.statusNetwork ? { network: { networkId: opts.statusNetwork } } : {};
      if (method === 'getPrimaryAccount')
        return { partyId: 'party::send', publicKey: 'pk', networkId: opts.statusNetwork ?? 'CANTON_NETWORK' };
      if (method === 'connect') return { isConnected: true };
      if (method === 'signMessage') return { signature: 'fixture-signature' };
      if (method === 'prepareExecuteAndWait')
        return { tx: { commandId: 'send-test', payload: { updateId: SEND_UPDATE } } };
      return {};
    },
    on() {
      return p;
    },
    emit() {
      return true;
    },
    removeListener() {
      return p;
    },
  };
  return p as unknown as Rec;
}

const ctx = (network: string): AdapterContext => ({ network } as unknown as AdapterContext);

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).canton;
  vi.restoreAllMocks();
});

// ── networkId fix: Console ────────────────────────────────────────────────────
describe("networkId resolution (Console): its environment labels name the network", () => {
  const consoleAdapter = (provider: Rec) => new GenericAnnounceAdapter({
    announceId: CONSOLE_ID,
    walletId: toWalletId('console'),
    provider,
  });

  it.each([
    ['devnet', 'CANTON_NETWORK_DEV'],
    ['testnet', 'CANTON_NETWORK_TEST'],
    ['mainnet', 'CANTON_NETWORK'],
  ])('a %s dApp with Console on %s sees no mismatch', async (network, label) => {
    const res = await consoleAdapter(consoleRecorder(label)).connect(ctx(network));
    expect(res.session.network).toBe(label);
    expect(detectNetworkMismatch(network, res.session.network!)).toBeNull();
  });

  it('a devnet dApp with Console on mainnet (CANTON_NETWORK) gets a mismatch, not its own network', async () => {
    const res = await consoleAdapter(consoleRecorder('CANTON_NETWORK')).connect(ctx('devnet'));
    expect(res.session.network).toBe('CANTON_NETWORK');
    expect(detectNetworkMismatch('devnet', res.session.network!)).toEqual({
      expected: 'canton:da-devnet', actual: 'canton:da-mainnet',
    });
  });

  it('asks getActiveNetwork when status and the account name no network', async () => {
    const provider = consoleRecorder('', { id: 'CANTON_NETWORK', networkId: 'canton:mainnet' });
    const res = await consoleAdapter(provider).connect(ctx('devnet'));
    expect(provider.calls.map(c => c.method)).toContain('getActiveNetwork');
    expect(res.session.network).toBe('canton:mainnet');
    expect(detectNetworkMismatch('devnet', res.session.network!)).not.toBeNull();
  });

  it('restore refuses a session when the live wallet reports another network', async () => {
    const adapter = consoleAdapter(consoleRecorder('CANTON_NETWORK'));
    const persisted = { partyId: 'party::console', network: 'devnet', walletId: toWalletId('console') };
    expect(await adapter.restore!(ctx('devnet'), persisted as never)).toBeNull();
    const same = consoleAdapter(consoleRecorder('CANTON_NETWORK_DEV'));
    expect(await same.restore!(ctx('devnet'), persisted as never)).not.toBeNull();
  });

  it('keeps a network it cannot map instead of substituting the dApp network', async () => {
    const res = await consoleAdapter(consoleRecorder('canton:splice-mainnet')).connect(ctx('devnet'));
    expect(res.session.network).toBe('canton:splice-mainnet');
    expect(detectNetworkMismatch('devnet', res.session.network!)).not.toBeNull();
  });

  it('records the dApp network only when the wallet reports none at all', async () => {
    const warn = vi.fn();
    const provider = consoleRecorder('', { networkId: 'canton:unknown' });
    const res = await consoleAdapter(provider).connect({ network: 'devnet', logger: { warn } } as never);
    expect(res.session.network).toBe('devnet');
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/reported no network/), expect.anything());
  });
});

// ── networkId fix: Send (must NOT regress) ───────────────────────────────────
describe('networkId resolution (Send): recognized report preserved; latent false-positive removed', () => {
  it.each(['devnet', 'testnet', 'mainnet'])('keeps the Send-reported %s network for CIP-0103 requests', async (network) => {
    const statusNetwork = `canton:${network}`;
    const provider = sendRecorder({ statusNetwork });
    const adapter = new GenericAnnounceAdapter({
      announceId: SEND_ID,
      walletId: toWalletId('send'),
      provider,
    });
    const context = ctx(network);
    const { partyId, session } = await adapter.connect(context);
    expect(session.network).toBe(statusNetwork);
    expect(detectNetworkMismatch(network, session.network!)).toBeNull();
    const connected = { ...session, partyId } as never;
    expect((await adapter.signMessage!(context, connected, { message: 'test message' })).signature)
      .toBe('fixture-signature');
    const signedTx = { commandId: 'send-test', commands: [] };
    expect((await adapter.submitTransaction(context, connected, { signedTx })).updateId).toBe(SEND_UPDATE);
    expect(provider.calls).toContainEqual({ method: 'signMessage', params: { message: 'test message' } });
    expect(provider.calls).toContainEqual({ method: 'prepareExecuteAndWait', params: signedTx });
  });

  it('Send reporting only the account label "CANTON_NETWORK" is on mainnet: no mismatch for a mainnet dApp', async () => {
    const adapter = new GenericAnnounceAdapter({
      announceId: SEND_ID,
      walletId: toWalletId('send'),
      provider: sendRecorder(), // no status network
    });
    const res = await adapter.connect(ctx('mainnet'));
    expect(res.session.network).toBe('CANTON_NETWORK');
    expect(detectNetworkMismatch('mainnet', res.session.network!)).toBeNull();
  });
});

// ── prepareExecute reachable through the generic adapter for Console ──────────
describe('Console generic submit: submitTransaction -> prepareExecute', () => {
  it('drives the Console-shaped provider through connect + prepareExecute', async () => {
    const provider = consoleRecorder();
    const adapter = new GenericAnnounceAdapter({
      announceId: CONSOLE_ID,
      walletId: toWalletId('console'),
      provider,
    });
    const connected = await adapter.connect(ctx('devnet'));
    await adapter.submitTransaction(ctx('devnet'), { ...connected.session } as never, { signedTx: { commands: [] } } as never);

    const methods = provider.calls.map((c) => c.method);
    expect(methods).toContain('connect');
    expect(methods).toContain('getPrimaryAccount');
    expect(methods).toContain('prepareExecuteAndWait'); // generic submit maps here
    expect(adapter.getCapabilities()).toEqual(
      expect.arrayContaining(['connect', 'signMessage', 'submitTransaction']),
    );
  });
});

// ── Client-level: Console connectable via the bridge WITHOUT ConsoleAdapter ──
describe('Console served by the generic announce bridge (no ConsoleAdapter)', () => {
  // Registry console entry AFTER this migration: transport:'announce' + config.
  const CONSOLE_ANNOUNCE_ENTRY = {
    id: 'console',
    adapter: { type: '@partylayer/adapter-console', transport: 'announce', config: { restore: true } },
  };
  function consoleWalletInfo(): WalletInfo {
    return {
      walletId: toWalletId('console'),
      name: 'Console Wallet',
      website: '',
      icons: {},
      capabilities: ['connect', 'signMessage', 'submitTransaction'],
      adapter: { packageName: '@partylayer/adapter-console', versionRange: '*' },
      docs: [],
      networks: ['devnet', 'mainnet'],
      channel: 'stable',
      providerDetection: {
        transport: 'window.canton',
        matchers: [{ field: 'provider.id', match: 'exact', values: [CONSOLE_ID] }],
      },
    } as unknown as WalletInfo;
  }

  beforeEach(() => vi.clearAllMocks());

  it('Console announce (lpnf) => one "console" served by a GenericAnnounceAdapter, connectable', async () => {
    const client = createPartyLayer({
      network: 'devnet',
      app: { name: 'faz2', origin: 'https://test.example.com' },
      discovery: { announceTimeoutMs: 0 },
      adapters: [], // NO ConsoleAdapter — proves the generic path stands alone
    });
    vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([consoleWalletInfo()]);
    vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ wallets: [] } as never);
    vi.spyOn(client.registryClient, 'getWalletEntry').mockResolvedValue(CONSOLE_ANNOUNCE_ENTRY as never);

    window.dispatchEvent(
      new CustomEvent('canton:announceProvider', {
        detail: { id: CONSOLE_ID, name: 'Console Wallet', target: CONSOLE_ID },
      }),
    );
    await new Promise((r) => setTimeout(r, 40));

    const ids = (await client.listWallets({ includeExperimental: true })).map((w) => String(w.walletId));
    expect(ids.filter((id) => id === 'console')).toHaveLength(1); // single entry
    expect(ids).not.toContain(`browser:ext:${CONSOLE_ID}`); // bridged, no dynamic dup
    expect(ids).not.toContain('browser:ext:canton'); // no phantom

    // Served by the generic announce adapter (transport:'announce' bridge), connectable.
    const adapter = client.getAdapter('console');
    expect(adapter).toBeInstanceOf(GenericAnnounceAdapter);
    expect(adapter!.getCapabilities()).toEqual(
      expect.arrayContaining(['connect', 'signMessage', 'submitTransaction', 'restore']),
    );

    client.destroy();
  });

  it('Console (lpnf) + Send (ldmohi) announce together, NO bespoke adapters => two distinct generic entries', async () => {
    const sendWalletInfo = (): WalletInfo =>
      ({
        walletId: toWalletId('send'),
        name: 'Send',
        website: '',
        icons: {},
        capabilities: ['connect', 'signMessage', 'submitTransaction'],
        adapter: { packageName: '@partylayer/adapter-send', versionRange: '*' },
        docs: [],
        networks: ['mainnet'],
        channel: 'stable',
        providerDetection: {
          transport: 'window.canton',
          matchers: [{ field: 'provider.id', match: 'exact', values: [SEND_ID] }],
        },
      }) as unknown as WalletInfo;
    const SEND_ANNOUNCE_ENTRY = {
      id: 'send',
      adapter: { type: '@partylayer/adapter-send', transport: 'announce', config: { restore: true } },
    };

    const client = createPartyLayer({
      network: 'mainnet',
      app: { name: 'faz2-both', origin: 'https://test.example.com' },
      discovery: { announceTimeoutMs: 0 },
      adapters: [], // NEITHER bespoke adapter — both via the generic path
    });
    vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([consoleWalletInfo(), sendWalletInfo()]);
    vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ wallets: [] } as never);
    vi.spyOn(client.registryClient, 'getWalletEntry').mockImplementation(
      async (id: string) => (id === 'send' ? SEND_ANNOUNCE_ENTRY : CONSOLE_ANNOUNCE_ENTRY) as never,
    );

    for (const [id, name] of [[CONSOLE_ID, 'Console Wallet'], [SEND_ID, 'Send']] as const) {
      window.dispatchEvent(new CustomEvent('canton:announceProvider', { detail: { id, name, target: id } }));
    }
    await new Promise((r) => setTimeout(r, 40));

    const ids = (await client.listWallets({ includeExperimental: true })).map((w) => String(w.walletId));
    expect(ids.filter((id) => id === 'console')).toHaveLength(1);
    expect(ids.filter((id) => id === 'send')).toHaveLength(1);
    expect(ids.some((id) => id.startsWith('browser:ext:'))).toBe(false); // no dup/phantom
    // Both served by their OWN generic adapter; neither claims the other.
    expect(client.getAdapter('console')).toBeInstanceOf(GenericAnnounceAdapter);
    expect(client.getAdapter('send')).toBeInstanceOf(GenericAnnounceAdapter);
    expect(client.getAdapter('console')).not.toBe(client.getAdapter('send'));

    client.destroy();
  });
});
