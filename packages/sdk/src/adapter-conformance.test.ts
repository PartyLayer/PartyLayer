/**
 * Adapter-level conformance tests that run automatically across the
 * adapters the default client uses. Loop is the adapter the default client
 * builds through its loader from the published registry entry; Nightly is the
 * generic announce adapter its announce entry configures. The deprecated
 * LoopAdapter, NightlyAdapter and ConsoleAdapter classes are covered by their
 * own packages' tests.
 *
 * Specifically guards against capability-vs-implementation drift. We hit
 * this in v0.3.5 audit: 3 of 5 adapters had a working restore() method
 * but didn't declare the 'restore' capability, so `wallet.capabilities
 * .includes('restore')` returned false and misled anyone inspecting
 * capabilities programmatically.
 *
 * This suite enforces:
 *   - If an adapter implements restore() → it MUST declare 'restore'
 *   - If it declares 'restore' → it MUST implement restore()
 * Same direction for signMessage / signTransaction / submitTransaction /
 * ledgerApi so the same bug can't silently regress on any method.
 */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Cantor8Adapter } from '@partylayer/adapter-cantor8';
import { SendAdapter } from '@partylayer/adapter-send';
import { registryEntryToWalletInfo, type WalletRegistryV1 } from '@partylayer/registry-client';
import type { WalletAdapter, CapabilityKey } from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericDiscoveryAdapter } from './discovery-adapter';
import { GenericAnnounceAdapter, announceConfigFromRegistry } from './announce-adapter';

vi.mock('#partylayer-hosted-loop', () => import('./hosted-loop'));

/** Loop as the default client builds it: through its loader, from the published entry. */
async function loopThroughLoader(): Promise<WalletAdapter> {
  const registry = JSON.parse(readFileSync(
    resolve(__dirname, '../../../registry/v1/stable/registry.json'), 'utf8',
  )) as WalletRegistryV1;
  const client = createPartyLayer({ network: 'devnet', app: { name: 'Conformance' }, discovery: { announce: false } });
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue(registry);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue(registry.wallets.map((w) => registryEntryToWalletInfo(w, 'stable')));
  vi.spyOn(client.registryClient, 'getWalletEntry').mockImplementation(async (id) => registry.wallets.find((w) => w.id === id)!);
  await client.listWallets();
  const adapter = client.getAdapter('loop');
  client.destroy();
  expect(adapter).toBeInstanceOf(GenericDiscoveryAdapter);
  return adapter!;
}

/** Nightly as its announce entry configures it (adapter.transport 'announce'). */
function nightlyThroughAnnounce(): WalletAdapter {
  const provider = { request: async () => null, on: () => provider, emit: () => false, removeListener: () => provider };
  return new GenericAnnounceAdapter({
    announceId: 'nightly', walletId: 'nightly' as never, name: 'Nightly', provider: provider as never,
    config: announceConfigFromRegistry({ adapter: { transport: 'announce', config: {
      restore: true, metadata: true, ledgerApi: true, announceChannel: true, pushedFailureNotFinal: true,
    } } } as never),
  });
}
const loop = await loopThroughLoader();

// Capabilities whose declaration must round-trip with method presence.
//
// We only enforce symmetry for `restore` because:
//   - The SDK calls adapter.restore() directly without consulting
//     `capabilities` (see PartyLayerClient.restoreSession in sdk/src/client.ts
//     — it checks `if (adapter?.restore)` not the capability string). So
//     if an adapter implements restore() but forgets to declare it,
//     session persistence still works at runtime but consumers who check
//     `wallet.capabilities.includes('restore')` get a false negative.
//     This is the exact B7 bug from the v0.3.5 audit.
//
//   - For signMessage / signTransaction / submitTransaction / ledgerApi,
//     some adapters keep the method as an intentional stub that throws
//     CapabilityNotSupportedError (e.g. Loop's signTransaction, because
//     Loop SDK fuses sign+submit). The capability is correctly NOT
//     declared for those. The SDK's capabilityGuard() already enforces
//     the declared list for these methods, so there's no silent drift.
const METHOD_BACKED_CAPABILITIES: Array<{
  capability: CapabilityKey;
  method: keyof WalletAdapter;
}> = [
  { capability: 'restore', method: 'restore' },
];

const adapters: Array<{ name: string; adapter: WalletAdapter }> = [
  { name: 'Loop (default client loader)', adapter: loop },
  { name: 'Cantor8', adapter: new Cantor8Adapter() },
  { name: 'Nightly (announce entry)', adapter: nightlyThroughAnnounce() },
  { name: 'Send', adapter: new SendAdapter() },
  // Bron requires OAuth config so we construct it with a minimal stub.
  // It exercises the same capability declaration surface we care about.
];

describe('Adapter conformance: capability ↔ method symmetry', () => {
  for (const { name, adapter } of adapters) {
    describe(name, () => {
      const caps = adapter.getCapabilities();

      for (const { capability, method } of METHOD_BACKED_CAPABILITIES) {
        const declares = caps.includes(capability);
        const implements_ = typeof (adapter as unknown as Record<string, unknown>)[method] === 'function';

        it(`${capability}: declared (${declares}) ↔ implemented (${implements_})`, () => {
          if (declares && !implements_) {
            throw new Error(
              `${name} declares '${capability}' capability but does not implement ${String(method)}()`,
            );
          }
          if (implements_ && !declares) {
            throw new Error(
              `${name} implements ${String(method)}() but does not declare '${capability}' capability. ` +
                `Add '${capability}' to getCapabilities() so consumers can discover the feature.`,
            );
          }
          expect(declares).toBe(implements_);
        });
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Detection truthfulness (negative path) — Prompt 7.5 regression suite.
//
// The Browser-B bug class (false-positive "Ready" indicator in the picker)
// surfaces when an adapter's detectInstalled() returns true even though
// its primary medium — extension / postMessage handshake / window.canton
// injection — is absent. This block pins the truthful contract: every
// adapter that has an install state MUST report installed:false when its
// transport is absent. Adapters that are install-less by design (Loop,
// Cantor8, Bron) are documented here with skip() rather than tested,
// because their `installed:true` reflects "no install needed", not a
// false claim about a missing extension.
// ─────────────────────────────────────────────────────────────────────────────

describe('Adapter conformance: detection truthfulness (negative path)', () => {
  it('Send: installed=false when window.canton injection missing', async () => {
    // Send adapter requires window.canton + matching providerDetection.
    // In Node (no window) the early-exit branch returns false; in a
    // browser without the extension the kernel-id guard returns false.
    const { SendAdapter } = await import('@partylayer/adapter-send');
    const adapter = new SendAdapter();
    const result = await adapter.detectInstalled();
    expect(result.installed).toBe(false);
  });


  // ── The availability contract, as tests rather than convention ───────────
  //
  // These three were `it.skip` with prose explaining that Loop, Cantor8 and Bron
  // are "install-less by design". The prose was right about the world and wrong
  // about the field: they expressed it by returning `installed: true`, which the
  // picker rendered as a ready tile. One of the comments was also simply false —
  // it claimed Cantor8 returns true only on mobile user agents, while Cantor8's
  // own test asserts it returns true regardless of user agent. A skipped test
  // preserved a description of behaviour that did not exist.
  //
  // `no-local-install` gives them somewhere true to put the answer, so the
  // contract can be asserted instead of described.

  it('RULE 1: a wallet declaring no-local-install must not also claim installed', async () => {
    const installLess = [
      ['Loop', loop],
      ['Cantor8', new Cantor8Adapter()],
    ] as const;

    for (const [name, adapter] of installLess) {
      const result = await adapter.detectInstalled();
      expect(result.availability?.kind, `${name} availability`).toBe('no-local-install');
      // The whole defect in one assertion: these used to answer `true` here.
      expect(result.installed, `${name} must not claim installed`).toBe(false);
    }
  });

  // RULE 2 needs a `window` to withdraw evidence from, so it lives in
  // adapter-conformance.probe.test.ts with its own `@vitest-environment jsdom`
  // docblock rather than an `if (typeof window ...)` here. Declaring the
  // environment instead of branching on it is the rule gate:test-skips enforces.
  it('RULE 3: installed and availability.kind never disagree', async () => {
    const adapters = [
      ['Loop', loop],
      ['Cantor8', new Cantor8Adapter()],
      ['Nightly', nightlyThroughAnnounce()],
    ] as const;

    for (const [name, adapter] of adapters) {
      const r = await adapter.detectInstalled();
      expect(r.availability, `${name} must report availability`).toBeDefined();
      // The deprecated field must remain derivable from the new one, so a
      // consumer still reading `installed` is never told something different
      // from a consumer reading `availability`.
      expect(r.installed, `${name}: installed must equal (kind === 'installed')`).toBe(
        r.availability?.kind === 'installed',
      );
    }
  });
});

// Bron requires OAuth + API config, test separately with inline stub config.
describe('Adapter conformance: Bron capability ↔ method symmetry', () => {
  it('instantiates with stub config and passes capability symmetry', async () => {
    const { BronAdapter } = await import('@partylayer/adapter-bron');
    const bron = new BronAdapter({
      auth: {
        authorizationUrl: 'https://stub.invalid/auth',
        tokenUrl: 'https://stub.invalid/token',
        clientId: 'stub',
        redirectUri: 'https://stub.invalid/cb',
        scopes: [],
      },
      api: { baseUrl: 'https://stub.invalid/api' },
      useMockApi: true,
    });

    const caps = bron.getCapabilities();
    for (const { capability, method } of METHOD_BACKED_CAPABILITIES) {
      const declares = caps.includes(capability);
      const implements_ = typeof (bron as unknown as Record<string, unknown>)[method] === 'function';
      expect(
        declares,
        `Bron ${capability}: declared=${declares}, implemented=${implements_}`,
      ).toBe(implements_);
    }
  });
});
