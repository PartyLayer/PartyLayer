// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';
import { createMockWallet } from '@partylayer/testing';
import type { CIP0103Provider } from '@partylayer/core';
import type { PartyLayerClient, WalletInfo } from '@partylayer/sdk';
import { PartyLayerProvider, usePartyLayerContext } from './context';
import { useLedgerApi, useWallets } from './hooks';
import { useAccountEffect } from './session-hooks';

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function fakeClient(provider: CIP0103Provider = createMockWallet()) {
  const handlers = new Map<string, Set<(event: unknown) => void>>();
  const client = {
    asProvider: () => provider,
    getActiveSession: vi.fn(async () => null as unknown),
    listWallets: vi.fn(async () => [] as WalletInfo[]),
    ledgerApi: vi.fn(),
    on(name: string, handler: (event: unknown) => void) {
      let set = handlers.get(name);
      if (!set) handlers.set(name, set = new Set());
      set.add(handler);
      return () => { set!.delete(handler); };
    },
    emit(name: string, event: unknown) { for (const handler of [...(handlers.get(name) ?? [])]) handler(event); },
  };
  return client;
}
type FakeClient = ReturnType<typeof fakeClient>;
const wrapperFor = (client: FakeClient) => function Wrapper({ children }: { children: React.ReactNode }) {
  return <PartyLayerProvider client={client as unknown as PartyLayerClient}>{children}</PartyLayerProvider>;
};
const wallet = (id: string) => ({ walletId: id, name: id }) as unknown as WalletInfo;

describe('PartyLayerProvider wallet list', () => {
  it('keeps the initial list when a refresh started during load fails', async () => {
    const client = fakeClient();
    const initial = deferred<WalletInfo[]>();
    const refresh = deferred<WalletInfo[]>();
    client.listWallets.mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise);
    const { result } = renderHook(() => useWallets(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(client.listWallets).toHaveBeenCalledTimes(1));
    act(() => client.emit('wallets:changed', { type: 'wallets:changed' }));
    await act(async () => { refresh.reject(new Error('transient')); });
    await act(async () => { initial.resolve([wallet('console')]); });
    expect(result.current.wallets.map(w => w.walletId)).toEqual(['console']);
    expect(result.current.isLoading).toBe(false);
  });

  it('does not let an older list overwrite a newer applied one', async () => {
    const client = fakeClient();
    const initial = deferred<WalletInfo[]>();
    client.listWallets.mockReturnValueOnce(initial.promise).mockResolvedValueOnce([wallet('newer')]);
    const { result } = renderHook(() => useWallets(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(client.listWallets).toHaveBeenCalledTimes(1));
    await act(async () => { client.emit('registry:updated', { type: 'registry:updated' }); });
    expect(result.current.wallets.map(w => w.walletId)).toEqual(['newer']);
    await act(async () => { initial.resolve([wallet('older')]); });
    expect(result.current.wallets.map(w => w.walletId)).toEqual(['newer']);
  });

  it('ends loading when the initial load fails after a refresh was requested', async () => {
    const client = fakeClient();
    const initial = deferred<WalletInfo[]>();
    const refresh = deferred<WalletInfo[]>();
    client.listWallets.mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise);
    const { result } = renderHook(() => useWallets(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(client.listWallets).toHaveBeenCalledTimes(1));
    act(() => client.emit('wallets:changed', { type: 'wallets:changed' }));
    await act(async () => { initial.reject(new Error('registry down')); });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error?.message).toBe('registry down');
  });

  it('keeps operation errors out of the wallet-list error', async () => {
    const client = fakeClient();
    const { result } = renderHook(() => useWallets(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => client.emit('error', { type: 'error', error: Object.assign(new Error('Closed'), { code: 'USER_REJECTED' }) }));
    expect(result.current.error).toBeNull();
    // A failed signMessage or transaction is not a wallet-list failure.
    act(() => client.emit('error', { type: 'error', error: Object.assign(new Error('Wallet refused signMessage: busy'), { code: 'WALLET_REFUSED' }) }));
    expect(result.current.error).toBeNull();
  });

  it('clears the list error once a list loads, and refetch loads it again', async () => {
    const client = fakeClient();
    client.listWallets.mockRejectedValueOnce(new Error('registry down')).mockResolvedValueOnce([wallet('console')]);
    const { result } = renderHook(() => useWallets(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.error?.message).toBe('registry down'));
    await act(async () => { await result.current.refetch(); });
    expect(result.current.wallets.map(w => w.walletId)).toEqual(['console']);
    expect(result.current.error).toBeNull();
  });

  it('applies the wallet list while the saved session is still restoring', async () => {
    const client = fakeClient();
    const restore = deferred<unknown>();
    client.getActiveSession.mockReturnValueOnce(restore.promise);
    client.listWallets.mockResolvedValueOnce([wallet('console')]);
    const { result } = renderHook(() => ({ wallets: useWallets(), ctx: usePartyLayerContext() }), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.wallets.isLoading).toBe(false));
    expect(result.current.wallets.wallets.map(w => w.walletId)).toEqual(['console']);
    expect(result.current.ctx.isRestoring).toBe(true);
    await act(async () => { restore.resolve(null); });
    expect(result.current.ctx.isRestoring).toBe(false);
  });
});

describe('useAccountEffect across a wallet switch', () => {
  it('fires onConnect for wallet B when the store stays connected through A → B', async () => {
    const provider = createMockWallet();
    const client = fakeClient(provider);
    const onConnect = vi.fn();
    const onDisconnect = vi.fn();
    renderHook(() => useAccountEffect({ onConnect, onDisconnect }), { wrapper: wrapperFor(client) });
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      await provider.request({ method: 'connect' });
      client.emit('session:connected', { type: 'session:connected', session: { sessionId: 'a' } });
    });
    expect(onConnect).toHaveBeenCalledTimes(1);
    // Wallet B replaces A with no disconnected edge in between.
    await act(async () => {
      client.emit('session:connected', { type: 'session:connected', session: { sessionId: 'b' } });
      await Promise.resolve();
    });
    expect(onConnect).toHaveBeenCalledTimes(2);
    // A's session ended, so A's effect is cleaned up first.
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(onDisconnect.mock.invocationCallOrder[0]).toBeLessThan(onConnect.mock.invocationCallOrder[1]);
    // A repeated event for the same session does not fire again.
    await act(async () => {
      client.emit('session:connected', { type: 'session:connected', session: { sessionId: 'b' } });
      await Promise.resolve();
    });
    expect(onConnect).toHaveBeenCalledTimes(2);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });
});

describe('useLedgerApi', () => {
  it('discards a read that finishes after the wallet session changed', async () => {
    const client = fakeClient();
    const read = deferred<{ response: string }>();
    client.ledgerApi.mockReturnValueOnce(read.promise);
    const { result } = renderHook(() => useLedgerApi(), { wrapper: wrapperFor(client) });
    let pending!: Promise<unknown>;
    act(() => { pending = result.current.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }); });
    act(() => client.emit('session:connected', { type: 'session:connected', session: { sessionId: 'b', walletId: 'b', partyId: 'p', network: 'devnet' } }));
    await act(async () => { read.resolve({ response: '{"offset":1}' }); });
    await expect(pending).resolves.toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('returns a read that finishes on the same session', async () => {
    const client = fakeClient();
    client.ledgerApi.mockResolvedValueOnce({ response: '{"offset":2}' });
    const { result } = renderHook(() => useLedgerApi(), { wrapper: wrapperFor(client) });
    let value: unknown;
    await act(async () => { value = await result.current.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }); });
    expect(value).toEqual({ response: '{"offset":2}' });
  });
});

describe('PartyLayerProvider inline sessionOptions', () => {
  function StoreProbe({ seen }: { seen: unknown[] }) {
    seen.push(usePartyLayerContext().store);
    return null;
  }
  it('keeps one store across parent renders and rebuilds only when the content changes', async () => {
    const client = fakeClient();
    const seen: unknown[] = [];
    const tree = (attempts: number) => (
      <PartyLayerProvider client={client as unknown as PartyLayerClient}
        sessionOptions={{ storageKey: `k${attempts}`, onInvalidate: () => {} }}>
        <StoreProbe seen={seen} />
      </PartyLayerProvider>
    );
    const view = render(tree(1));
    view.rerender(tree(1));
    view.rerender(tree(1));
    expect(new Set(seen).size).toBe(1);
    const first = seen[0] as { destroy: () => void };
    view.rerender(tree(2));
    expect(new Set(seen).size).toBe(2);
    expect(seen[seen.length - 1]).not.toBe(first);
  });

  it('does not fire onConnect again when the parent re-renders with inline options', async () => {
    const provider = createMockWallet();
    const client = fakeClient(provider);
    const onConnect = vi.fn();
    function Effect() { useAccountEffect({ onConnect }); return null; }
    const tree = () => (
      <PartyLayerProvider client={client as unknown as PartyLayerClient} sessionOptions={{ storageKey: "inline", onInvalidate: () => {} }}>
        <Effect />
      </PartyLayerProvider>
    );
    const view = render(tree());
    await act(async () => { await provider.request({ method: 'connect' }); });
    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1));
    view.rerender(tree());
    view.rerender(tree());
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(onConnect).toHaveBeenCalledTimes(1);
  });
});
