// @vitest-environment node
/**
 * Importing the SDK, loading the Console mobile profile and building its
 * adapter on a server must not load Console's vendor SDK, whose import opens
 * IndexedDB, attaches a socket and imports CSS. It loads only on the first
 * connect or restore in a browser.
 */
import { expect, it, vi } from 'vitest';

vi.mock('#partylayer-hosted-console-mobile', () => import('./hosted-console-mobile'));

const RELAY_KEY = Symbol.for('@console-wallet/dapp-sdk/wc-session-service');
const PAGE_KEY = Symbol.for('@partylayer/console-relay-page@1');

it('imports the SDK and loads the Console mobile profile without loading the vendor SDK', async () => {
  const sdk = await import('./index');
  const { loadDefaultWallet } = await import('./default-wallets');
  const { CONSOLE_RELAY_HOST } = await import('./hosted-console-mobile');
  const config = { network: 'devnet' as const, app: { name: 'SSR' } };
  const client = sdk.createPartyLayer(config);
  const factory = await loadDefaultWallet('console-mobile', config, 'unknown') as {
    providerId: string; defaultCapabilities?: Record<string, boolean>;
    create(host: string): { detect(): Promise<boolean>; type?: string };
  };
  expect(factory).toMatchObject({ providerId: 'console-mobile', defaultCapabilities: { ledgerApi: true, events: true } });
  const official = factory.create(CONSOLE_RELAY_HOST);
  expect(official.type).toBe('mobile');
  await expect(official.detect()).resolves.toBe(false);
  expect(() => factory.create('https://example.com')).toThrow(/relay host/);
  client.destroy();
  expect(typeof window).toBe('undefined');
  expect((globalThis as Record<symbol, unknown>)[RELAY_KEY]).toBeUndefined();
  expect((globalThis as Record<symbol, unknown>)[PAGE_KEY]).toBeUndefined();
});

it('accepts Canton network aliases and refuses a network Console does not serve', async () => {
  const { consoleNetworkOf, createConsoleMobileFactory } = await import('./hosted-console-mobile');
  expect(consoleNetworkOf('canton:da-devnet')).toBe('devnet');
  expect(consoleNetworkOf('CANTON_NETWORK_TEST')).toBe('testnet');
  expect(consoleNetworkOf('canton:mainnet')).toBe('mainnet');
  expect(() => createConsoleMobileFactory('local' as never, 'App')).toThrow(/Devnet, Testnet and Mainnet/);
});
