/**
 * Cantor8 loads on demand.
 *
 * The default client does not import the Cantor8 adapter when it is created:
 * `loadDefaultWallet` imports it once the registry lists Cantor8 for the
 * client's network. The bundling case proves the adapter is outside the
 * initial chunks of an app that imports `{ createPartyLayer }` (the size gate
 * ignores the package, so it cannot catch a static import); the client cases
 * prove listing, connect, restore and sessionExpired still reach the loaded
 * adapter.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registryEntryToWalletInfo, type WalletRegistryV1 } from '@partylayer/registry-client';
import { toWalletId, type AdapterContext, type PersistedSession } from '@partylayer/core';

const c8 = vi.hoisted(() => ({
  loads: 0,
  instances: [] as { emitExpired: () => void; restores: number }[],
}));

// The factory runs when the module is first imported, so `loads` counts real
// imports of the package.
vi.mock('@partylayer/adapter-cantor8', () => {
  c8.loads++;
  class Cantor8Adapter {
    readonly walletId = 'cantor8';
    readonly name = 'Cantor8';
    restores = 0;
    private readonly expiry = new Set<(payload: unknown) => void>();
    constructor() { c8.instances.push(this); }
    getCapabilities() { return ['connect', 'disconnect', 'restore', 'signMessage', 'events', 'popup']; }
    async detectInstalled() {
      return { installed: false, availability: { kind: 'no-local-install' } };
    }
    async connect() {
      return { partyId: 'party::c8', session: { network: 'devnet' }, capabilities: this.getCapabilities() };
    }
    async disconnect() {}
    async restore(_ctx: AdapterContext, persisted: PersistedSession) {
      this.restores++;
      return { ...persisted, walletId: this.walletId };
    }
    on(event: string, handler: (payload: unknown) => void) {
      if (event !== 'sessionExpired') return () => {};
      this.expiry.add(handler);
      return () => { this.expiry.delete(handler); };
    }
    emitExpired() { for (const handler of this.expiry) handler({ walletId: this.walletId }); }
  }
  return { Cantor8Adapter };
});

import { createPartyLayer } from './client';

const registry = JSON.parse(readFileSync(
  new URL('../../../registry/v1/stable/registry.json', import.meta.url), 'utf8',
)) as WalletRegistryV1;

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach((c) => c.destroy()); });

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => { values.set(key, value); },
    remove: async (key: string) => { values.delete(key); },
    clear: async () => { values.clear(); },
  };
}
const plainCrypto = { encrypt: async (s: string) => s, decrypt: async (s: string) => s, generateKey: async () => 'k' };

function client(network: 'devnet' | 'testnet', extra: Partial<Parameters<typeof createPartyLayer>[0]> = {}) {
  const c = createPartyLayer({
    network, channel: 'stable', app: { name: 'Cantor8 lazy', origin: 'https://dapp.example' },
    discovery: { announce: false }, ...extra,
  });
  vi.spyOn(c.registryClient, 'getRegistry').mockResolvedValue(registry);
  vi.spyOn(c.registryClient, 'getWallets').mockImplementation(async () =>
    registry.wallets.map((w) => registryEntryToWalletInfo(w, 'stable')));
  vi.spyOn(c.registryClient, 'getWalletEntry').mockImplementation(async (id) =>
    registry.wallets.find((w) => w.id === id)!);
  clients.push(c);
  return c;
}

describe('Cantor8 is not in the initial client import graph', () => {
  it('a Vite app importing { createPartyLayer } gets Cantor8 only as a dynamically imported chunk', async () => {
    const { build } = await import('vite');
    const index = fileURLToPath(new URL('./index.ts', import.meta.url));
    const entryId = '\0cantor8-lazy-entry';
    const result = await build({
      configFile: false, logLevel: 'silent', root: fileURLToPath(new URL('..', import.meta.url)),
      plugins: [{
        name: 'cantor8-lazy-entry',
        resolveId: (id) => (id === 'cantor8-lazy-entry' ? entryId : null),
        load: (id) => (id === entryId
          ? `import { createPartyLayer } from ${JSON.stringify(index)}; globalThis.createPartyLayer = createPartyLayer;`
          : null),
      }],
      build: {
        write: false, minify: false, modulePreload: false,
        rollupOptions: {
          input: 'cantor8-lazy-entry',
          // Vendor SDKs and hosted chunks are separate dynamic imports already.
          external: [/^#partylayer-hosted-/, /^@(cantor8|fivenorth|canton-network|walletconnect|console-wallet|k2flabs|lithiumdigital|vala-wallet|oneswap|edel-finance)\//],
        },
      },
    });
    const output = (Array.isArray(result) ? result[0] : result) as { output: Array<{ type: string; fileName: string; isEntry?: boolean; imports?: string[]; modules?: Record<string, { renderedLength: number }> }> };
    const chunks = new Map(output.output.filter((o) => o.type === 'chunk').map((c) => [c.fileName, c]));
    const rendered = (fileName: string) => Object.entries(chunks.get(fileName)?.modules ?? {})
      .filter(([, m]) => m.renderedLength > 0).map(([id]) => id);
    // Every chunk the entry loads through static imports.
    const initial = new Set<string>();
    const visit = (fileName: string) => {
      if (initial.has(fileName)) return;
      initial.add(fileName);
      for (const dep of chunks.get(fileName)?.imports ?? []) visit(dep);
    };
    visit([...chunks.values()].find((c) => c.isEntry)!.fileName);
    const initialModules = [...initial].flatMap(rendered);
    const isCantor8 = (id: string) => /adapters\/cantor8\//.test(id);
    expect(initialModules.some(isCantor8)).toBe(false);
    // The adapter is still bundled, as a lazily loaded chunk.
    expect([...chunks.keys()].filter((name) => !initial.has(name)).flatMap(rendered).some(isCantor8)).toBe(true);
    // The deprecated ConsoleAdapter re-export does not reach the client either.
    expect(initialModules.some((id) => /adapters\/console\//.test(id))).toBe(false);
  }, 60_000);
});

describe('Cantor8 loads on demand in the default client', () => {
  it('does not import the adapter when the client is created, and lists it once the registry does', async () => {
    const c = client('devnet', { deferInitialization: true });
    expect(c8.loads).toBe(0);
    expect(c.getAdapter(toWalletId('cantor8'))).toBeUndefined();

    const wallets = await c.listWallets();
    expect(wallets.map((w) => String(w.walletId))).toContain('cantor8');
    expect(c8.loads).toBe(1);
    expect(c.getAdapter(toWalletId('cantor8'))).toBe(c8.instances.at(-1));
  });

  it('does not offer Cantor8 on a network its registry entry does not list', async () => {
    const before = c8.instances.length;
    const c = client('testnet');
    const wallets = await c.listWallets();
    expect(wallets.map((w) => String(w.walletId))).not.toContain('cantor8');
    expect(c.getAdapter(toWalletId('cantor8'))).toBeUndefined();
    expect(c8.instances.length).toBe(before);
  });

  it('connects, ends the session on sessionExpired, and restores after a reload', async () => {
    const storage = memoryStorage();
    const first = client('devnet', { storage, crypto: plainCrypto });
    const session = await first.connect({ walletId: toWalletId('cantor8') });
    expect(String(session.partyId)).toBe('party::c8');
    first.destroy();

    const reloaded = client('devnet', { storage, crypto: plainCrypto });
    await vi.waitFor(async () => expect(String((await reloaded.getActiveSession())?.partyId)).toBe('party::c8'));
    const adapter = c8.instances.at(-1)!;
    expect(reloaded.getAdapter(toWalletId('cantor8'))).toBe(adapter);
    expect(adapter.restores).toBe(1);

    const expired = vi.fn();
    reloaded.on('session:expired', expired);
    adapter.emitExpired();
    expect(expired).toHaveBeenCalledTimes(1);
    expect(await reloaded.getActiveSession()).toBeNull();
  });
});
