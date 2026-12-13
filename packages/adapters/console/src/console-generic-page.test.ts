// @vitest-environment jsdom
/**
 * One Console relay per page. The SDK's generic Console mobile path loads
 * Console's SDK 3.x, which shares this adapter's IndexedDB relay key and QR
 * element. When that path already claimed the page, ConsoleAdapter refuses with
 * a clear error instead of loading its own SDK copy; when ConsoleAdapter loads
 * its SDK first, it marks the page so the generic path refuses.
 */
import { afterEach, expect, it, vi } from 'vitest';
import type { AdapterContext } from '@partylayer/core';

const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock('@console-wallet/dapp-sdk', () => {
  loaded.count += 1;
  return {
    consoleWallet: {
      checkExtensionAvailability: vi.fn(async () => ({ status: 'notInstalled' })),
      status: vi.fn(async () => { throw new Error('no extension'); }),
    },
  };
});

const GENERIC_PAGE_KEY = Symbol.for('@partylayer/console-relay-page@1');
const VENDOR_KEY = Symbol.for('@partylayer/adapter-console/vendor@1');
const context = (): AdapterContext => ({
  network: 'devnet', appName: 'Test application', origin: 'https://dapp.example',
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  registry: { getWallet: vi.fn() }, storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
  crypto: { encrypt: vi.fn(), decrypt: vi.fn(), generateKey: vi.fn() }, timeout: vi.fn(),
}) as unknown as AdapterContext;

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[GENERIC_PAGE_KEY];
  delete (globalThis as Record<symbol, unknown>)[VENDOR_KEY];
  vi.resetModules();
  loaded.count = 0;
});

it('refuses to load its SDK after the generic Console mobile path claimed the page', async () => {
  (globalThis as Record<symbol, unknown>)[GENERIC_PAGE_KEY] = { network: 'devnet' };
  const { ConsoleAdapter } = await import('./console-adapter');
  const adapter = new ConsoleAdapter({ target: 'remote' });
  await expect(adapter.connect(context())).rejects.toThrow(/generic Console mobile path/);
  expect(loaded.count).toBe(0);
  expect((globalThis as Record<symbol, unknown>)[VENDOR_KEY]).toBeUndefined();
});

it('marks the page when it loads its SDK, so the generic path can refuse', async () => {
  const { ConsoleAdapter } = await import('./console-adapter');
  await new ConsoleAdapter().detectInstalled();
  expect(loaded.count).toBe(1);
  expect((globalThis as Record<symbol, unknown>)[VENDOR_KEY]).toBe(true);
});

it('refuses to load its SDK while the generic path may have a relay session stored on this site', async () => {
  localStorage.setItem('partylayer:console-mobile:relay-session', '1');
  try {
    const { ConsoleAdapter } = await import('./console-adapter');
    await expect(new ConsoleAdapter({ target: 'local' }).connect(context())).rejects.toThrow(/stored on this site/);
    expect((globalThis as Record<symbol, unknown>)[VENDOR_KEY]).toBeUndefined();
  } finally {
    localStorage.removeItem('partylayer:console-mobile:relay-session');
  }
});

it('loads its SDK again once the generic path cleared its marker', async () => {
  localStorage.setItem('partylayer:console-mobile:relay-session', '1');
  const { ConsoleAdapter } = await import('./console-adapter');
  const adapter = new ConsoleAdapter();
  await adapter.detectInstalled();
  expect((globalThis as Record<symbol, unknown>)[VENDOR_KEY]).toBeUndefined();
  localStorage.removeItem('partylayer:console-mobile:relay-session');
  await adapter.detectInstalled();
  expect((globalThis as Record<symbol, unknown>)[VENDOR_KEY]).toBe(true);
});
