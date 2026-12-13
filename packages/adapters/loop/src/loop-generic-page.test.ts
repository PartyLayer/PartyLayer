/**
 * Loop is initialized once per page. When PartyLayer's generic Loop path (the
 * SDK's hosted Loop profile) already initialized it, LoopAdapter refuses with a
 * clear error instead of calling `loop.init` a second time, which would leave
 * the vendor's cached CIP-0103 provider failing with 4900.
 */
import { afterEach, expect, it, vi } from 'vitest';
import type { AdapterContext } from '@partylayer/core';

const vendor = vi.hoisted(() => ({ init: vi.fn(), logout: vi.fn(), getCip103Provider: vi.fn() }));
vi.mock('@fivenorth/loop-sdk', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@fivenorth/loop-sdk')), loop: vendor,
}));

const GENERIC_PAGE_KEY = Symbol.for('@partylayer/loop-page@1');
const context = (): AdapterContext => ({
  network: 'devnet', appName: 'Test application', origin: 'https://dapp.example',
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  registry: { getWallet: vi.fn() }, storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() }, timeout: vi.fn(),
}) as unknown as AdapterContext;

afterEach(() => { delete (globalThis as Record<symbol, unknown>)[GENERIC_PAGE_KEY]; });

it('refuses to initialize Loop a second time after the generic Loop path did', async () => {
  (globalThis as Record<symbol, unknown>)[GENERIC_PAGE_KEY] = new WeakMap([[vendor, { network: 'devnet' }]]);
  const { LoopAdapter } = await import('./loop-adapter');
  await expect(new LoopAdapter().connect(context())).rejects.toThrow(/generic Loop path/);
  expect(vendor.init).not.toHaveBeenCalled();
});
