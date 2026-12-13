// @vitest-environment node
/**
 * Importing the SDK, loading the Loop profile and building its adapter on a
 * server must not touch Loop: `loop.init` needs a browser and runs only on the
 * first provider() or restore() call.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { loop } from '@fivenorth/loop-sdk';

vi.mock('#partylayer-hosted-loop', () => import('./hosted-loop'));

afterEach(() => vi.restoreAllMocks());

it('imports the SDK and loads the Loop profile without initializing Loop', async () => {
  const init = vi.spyOn(loop, 'init');
  const sdk = await import('./index');
  const { loadDefaultWallet } = await import('./default-wallets');
  const { LOOP_WALLET_HOSTS } = await import('./hosted-loop');
  const config = { network: 'devnet' as const, app: { name: 'SSR' } };
  const client = sdk.createPartyLayer(config);
  const factory = await loadDefaultWallet('loop', config, 'unknown') as {
    providerId: string; defaultCapabilities?: Record<string, boolean>;
    create(host: string): { detect(): Promise<boolean>; requestTransfer?: unknown };
  };
  expect(factory).toMatchObject({ providerId: 'loop', defaultCapabilities: { ledgerApi: true, events: true } });
  const official = factory.create(LOOP_WALLET_HOSTS.devnet);
  await expect(official.detect()).resolves.toBe(false);
  expect(official.requestTransfer).toBeTypeOf('function');
  client.destroy();
  expect(init).not.toHaveBeenCalled();
  expect(typeof window).toBe('undefined');
});

it('refuses a network Loop does not serve', async () => {
  const { createLoopHostedFactory, loopNetworkOf } = await import('./hosted-loop');
  expect(loopNetworkOf('canton:da-devnet')).toBe('devnet');
  expect(loopNetworkOf('canton:mainnet')).toBe('mainnet');
  expect(loopNetworkOf('testnet')).toBe('testnet');
  expect(() => createLoopHostedFactory('local' as never, 'App')).toThrow(/Devnet, Testnet and Mainnet/);
});
