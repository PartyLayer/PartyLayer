// @vitest-environment jsdom
/**
 * Inline configuration props (as the README writes them) must not rebuild the
 * client on every parent render: a rebuild destroys the live client, aborts an
 * open wallet approval and drops the session.
 */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';

const clients = vi.hoisted(() => ({
  created: [] as Array<{ config: Record<string, any>; initialize: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }>,
}));
vi.mock('@partylayer/sdk', () => ({ createPartyLayer: (config: Record<string, any>) => {
  const client = { config, initialize: vi.fn(), destroy: vi.fn(), on: vi.fn(() => () => {}) };
  clients.created.push(client);
  return client;
} }));
vi.mock('./context', () => ({ PartyLayerProvider: ({ children }: { children: React.ReactNode }) => children }));
import { PartyLayerKit } from './kit';

/** What `walletConnect()` from the WalletConnect package puts on the option. */
const createAdapter = () => ({}) as never;

afterEach(() => { cleanup(); clients.created.length = 0; });

it('keeps one client across parent renders with inline walletConnect, bron, registry keys and adapters', async () => {
  const onUriA = vi.fn();
  const onUriB = vi.fn();
  const renderKit = (onUri: (uri: string) => void) => (
    <PartyLayerKit
      network="devnet"
      appName="Inline"
      walletConnect={{ createAdapter, projectId: 'p1', onUri, metadata: { name: 'a', description: 'b', url: 'https://a.test', icons: [] } }}
      registryPublicKeys={['k1']}
      additionalAdapters={[{ providerId: 'walley', create: () => ({}) as never }]}
    >
      Ready
    </PartyLayerKit>
  );
  const view = render(renderKit(onUriA));
  view.rerender(renderKit(onUriB));
  view.rerender(renderKit(onUriB));
  expect(clients.created).toHaveLength(1);
  await Promise.resolve();
  expect(clients.created[0].destroy).not.toHaveBeenCalled();
  // The client built once still reaches the latest render's callback.
  clients.created[0].config.walletConnect.onUri('wc:x');
  expect(onUriB).toHaveBeenCalledWith('wc:x');
  expect(onUriA).not.toHaveBeenCalled();
});

it('rebuilds the client when the configuration content changes', async () => {
  const view = render(<PartyLayerKit network="devnet" appName="Inline" walletConnect={{ createAdapter, projectId: 'p1' }}>Ready</PartyLayerKit>);
  view.rerender(<PartyLayerKit network="devnet" appName="Inline" walletConnect={{ createAdapter, projectId: 'p2' }}>Ready</PartyLayerKit>);
  expect(clients.created).toHaveLength(2);
  expect(clients.created[1].config.walletConnect.projectId).toBe('p2');
  await waitFor(() => expect(clients.created[0].destroy).toHaveBeenCalledTimes(1));
});

it('rebuilds when the adapters list gains a wallet (the prop was ignored before)', () => {
  const a = { walletId: 'alpha' };
  const b = { walletId: 'beta' };
  const view = render(<PartyLayerKit network="devnet" appName="Inline" adapters={[a as never]}>Ready</PartyLayerKit>);
  view.rerender(<PartyLayerKit network="devnet" appName="Inline" adapters={[{ walletId: 'alpha' } as never]}>Ready</PartyLayerKit>);
  expect(clients.created).toHaveLength(1);
  view.rerender(<PartyLayerKit network="devnet" appName="Inline" adapters={[a as never, b as never]}>Ready</PartyLayerKit>);
  expect(clients.created).toHaveLength(2);
  expect(clients.created[1].config.adapters).toEqual([a, b]);
});

it('rebuilds when a remote wallet under the same id is edited to another URL (configKey)', () => {
  const at = (url: string) => ({ walletId: 'saved-remote', configKey: JSON.stringify([url, null]) });
  const view = render(<PartyLayerKit network="devnet" appName="Inline" additionalAdapters={[at('https://a.example/api') as never]}>Ready</PartyLayerKit>);
  view.rerender(<PartyLayerKit network="devnet" appName="Inline" additionalAdapters={[at('https://a.example/api') as never]}>Ready</PartyLayerKit>);
  expect(clients.created).toHaveLength(1);
  view.rerender(<PartyLayerKit network="devnet" appName="Inline" additionalAdapters={[at('https://b.example/api') as never]}>Ready</PartyLayerKit>);
  expect(clients.created).toHaveLength(2);
});

it('gives an edited remote wallet URL a new client through the documented React key', async () => {
  const remote = (url: string) => ({ walletId: 'saved-wallet', url });
  const renderKit = (url: string) => (
    <PartyLayerKit key={url} network="devnet" appName="Inline" additionalAdapters={[remote(url) as never]}>Ready</PartyLayerKit>
  );
  const view = render(renderKit('https://a.example/api'));
  view.rerender(renderKit('https://a.example/api'));
  expect(clients.created).toHaveLength(1);
  view.rerender(renderKit('https://b.example/api'));
  expect(clients.created).toHaveLength(2);
  expect(clients.created[1].config.additionalAdapters[0].url).toBe('https://b.example/api');
  await waitFor(() => expect(clients.created[0].destroy).toHaveBeenCalledTimes(1));
});
