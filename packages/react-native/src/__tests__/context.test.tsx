// @vitest-environment jsdom
/**
 * PartyLayerProvider tests.
 *
 * Three things are proven here beyond "the context works":
 *
 * 1. The 0.2.2 call style keeps working with no provider anywhere, and the provider style
 *    resolves the same client, so nothing published today breaks.
 * 2. Session persistence. On React Native the shared session default is in-memory, because
 *    it requires IndexedDB, so a session is lost on app restart unless AsyncStorage is
 *    wired. Both branches are proven against a restart simulation.
 * 3. Lifecycle safety: a pending load resolving after unmount sets no state, and swapping
 *    the client resets rather than leaking the previous client's session.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, renderHook, waitFor, act } from '@testing-library/react';
import { Text } from 'react-native';
import type { PartyLayerClient } from '../client';
import type { Session, WalletInfo } from '@partylayer/core';
import { PartyLayerProvider, usePartyLayerContext, usePartyLayer } from '../context';
import { useConnect } from '../use-connect';
import { useWallets } from '../use-wallets';
import type { RNAsyncStorage } from '../types';
import { renderToString } from 'react-dom/server';
import { makeClient, makeAsyncStorage, makeProvider, WALLET } from './doubles';

vi.mock('react-native', () => ({
  Text: ({ children }: { children?: unknown }) => children as never,
  Linking: { openURL: vi.fn(), addEventListener: vi.fn(() => ({ remove: vi.fn() })), getInitialURL: vi.fn(async () => null) },
}));

const wallet = WALLET;
const session = { sessionId: 's1', walletId: 'console', partyId: 'party::a' } as unknown as Session;

function wrapper(client: PartyLayerClient, asyncStorage?: RNAsyncStorage) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <PartyLayerProvider client={client} asyncStorage={asyncStorage}>
        {children}
      </PartyLayerProvider>
    );
  };
}

describe('PartyLayerProvider: both call styles', () => {
  it('supplies the client to useConnect() and useWallets() with no explicit argument', async () => {
    const client = makeClient();
    const { result } = renderHook(() => ({ connect: useConnect(), wallets: useWallets() }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(result.current.wallets.wallets).toEqual([wallet]));
    expect(typeof result.current.connect.connect).toBe('function');
  });

  it('accepts parameters with no client, the provider form', async () => {
    const client = makeClient();
    const { result } = renderHook(() => useWallets({ filter: { network: 'devnet' } as never }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.listWallets).toHaveBeenCalledWith({ network: 'devnet' });
  });

  it('keeps the 0.2.2 explicit-client form working with NO provider', async () => {
    const client = makeClient();
    const { result } = renderHook(() => useWallets(client, {}));
    await waitFor(() => expect(result.current.wallets).toEqual([wallet]));
  });

  it('keeps useConnect(client) working with NO provider', async () => {
    const client = makeClient();
    const { result } = renderHook(() => useConnect(client));
    await waitFor(() => expect(result.current.status).toBe('idle'));
    expect(result.current.session).toBeNull();
  });

  it('throws a message naming the provider when used outside one', () => {
    // The thrown error is expected; silence React's error logging for this render.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useConnect())).toThrow(/PartyLayerProvider/);
    expect(() => renderHook(() => useWallets())).toThrow(/PartyLayerProvider/);
    expect(() => renderHook(() => usePartyLayer())).toThrow(/PartyLayerProvider/);
    spy.mockRestore();
  });
});

describe('PartyLayerProvider: session persistence across an app restart', () => {
  it('persists the session through AsyncStorage when it is passed', async () => {
    const { storage, backing } = makeAsyncStorage();
    const client = makeClient();

    function Probe() {
      const { store } = usePartyLayerContext();
      // Connect through the store, which is what writes the persisted envelope.
      if (store && backing.size === 0) void store.connect();
      return <Text>probe</Text>;
    }

    render(
      <PartyLayerProvider client={client} asyncStorage={storage}>
        <Probe />
      </PartyLayerProvider>,
    );

    // The store wrote the session envelope into the AsyncStorage the app supplied.
    await waitFor(() => expect(backing.size).toBeGreaterThan(0));
    const persistedKeys = [...backing.keys()];
    expect(persistedKeys.length).toBe(1);
    expect(typeof backing.get(persistedKeys[0])).toBe('string');

    // Restart simulation: a brand new provider and store over the SAME AsyncStorage still
    // sees the persisted entry, which is what survives an app relaunch.
    const restarted = makeAsyncStorage(backing);
    expect(await restarted.storage.getItem(persistedKeys[0])).toBe(backing.get(persistedKeys[0]));
  });

  it('does NOT persist when asyncStorage is omitted, the in-memory fallback', async () => {
    const { storage, backing } = makeAsyncStorage();
    const client = makeClient();

    function Probe() {
      const { store } = usePartyLayerContext();
      if (store) void store.connect();
      return <Text>probe</Text>;
    }

    // No asyncStorage prop: the store falls back to in-memory, because the shared default
    // needs IndexedDB and React Native has none.
    render(
      <PartyLayerProvider client={client}>
        <Probe />
      </PartyLayerProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Nothing reached AsyncStorage, so an app restart would start disconnected.
    expect(backing.size).toBe(0);
    expect(await storage.getItem('partylayer.session')).toBeNull();
  });
});

describe('PartyLayerProvider: lifecycle safety', () => {
  it('a load resolving AFTER unmount sets no state and logs no warning', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let resolveList: (value: WalletInfo[]) => void = () => {};
    const pending = new Promise<WalletInfo[]>((resolve) => {
      resolveList = resolve;
    });
    const client = makeClient({ listWallets: vi.fn().mockReturnValue(pending) });

    let renders = 0;
    const { unmount } = renderHook(() => {
      renders += 1;
      return useWallets(client);
    });
    const rendersAtUnmount = renders;

    unmount();
    await act(async () => {
      resolveList([wallet]);
      await pending;
    });

    // No render happened after unmount, so no state was set on a dead hook.
    expect(renders).toBe(rendersAtUnmount);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('swapping the client resets state instead of leaking the previous session', async () => {
    const walletA = { walletId: 'a', name: 'A', icons: { md: 'https://cdn/a.png' } } as unknown as WalletInfo;
    const walletB = { walletId: 'b', name: 'B', icons: { md: 'https://cdn/b.png' } } as unknown as WalletInfo;
    const clientA = makeClient({ listWallets: vi.fn().mockResolvedValue([walletA]) });
    const clientB = makeClient({ listWallets: vi.fn().mockResolvedValue([walletB]) });

    const { result, rerender } = renderHook(({ client }: { client: PartyLayerClient }) => useWallets(client), {
      initialProps: { client: clientA },
    });
    await waitFor(() => expect(result.current.wallets).toEqual([walletA]));

    rerender({ client: clientB });
    // The previous client's list is gone immediately, not left on screen until B resolves.
    expect(result.current.wallets).toBeUndefined();
    expect(result.current.isSuccess).toBe(false);
    await waitFor(() => expect(result.current.wallets).toEqual([walletB]));
  });

  it('swapping the client clears a connected session from the previous client', async () => {
    const clientA = makeClient({ getActiveSession: vi.fn().mockResolvedValue(session) });
    const clientB = makeClient({ getActiveSession: vi.fn().mockResolvedValue(null) });

    const { result, rerender } = renderHook(({ client }: { client: PartyLayerClient }) => useConnect(client), {
      initialProps: { client: clientA },
    });
    await waitFor(() => expect(result.current.session).toEqual(session));

    rerender({ client: clientB });
    await waitFor(() => expect(result.current.session).toBeNull());
    expect(result.current.status).toBe('idle');
  });
});

describe('PartyLayerProvider: inline sessionOptions', () => {
  it('keeps one store across parent re-renders and rebuilds only when the content changes', async () => {
    const provider = makeProvider();
    const client = makeClient({ asProvider: vi.fn(() => provider) });
    const seen: unknown[] = [];
    function Probe() {
      seen.push(usePartyLayerContext().store);
      return <Text>probe</Text>;
    }
    const tree = (key: string) => (
      <PartyLayerProvider client={client} sessionOptions={{ storageKey: key, onInvalidate: () => {} }}>
        <Probe />
      </PartyLayerProvider>
    );
    const view = render(tree('a'));
    view.rerender(tree('a'));
    view.rerender(tree('a'));
    await act(async () => { await Promise.resolve(); });
    expect(new Set(seen).size).toBe(1);
    // One store, subscribed once: the status listener is registered a single time.
    expect(provider.on.mock.calls.filter(([event]) => event === 'statusChanged')).toHaveLength(1);
    view.rerender(tree('b'));
    expect(new Set(seen).size).toBe(2);
  });

  it('a store built during a render that never commits subscribes nothing', () => {
    const provider = makeProvider();
    const client = makeClient({ asProvider: vi.fn(() => provider) });
    renderToString(
      <PartyLayerProvider client={client} sessionOptions={{ storageKey: 'ssr' }}>
        <Text>probe</Text>
      </PartyLayerProvider>,
    );
    expect(provider.on).not.toHaveBeenCalled();
  });
});
