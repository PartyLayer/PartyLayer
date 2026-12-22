// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import type { Session, TokenHoldingRef, TokenHoldingV2Ref } from '@partylayer/core';
import { useWalletTokenHoldings, useWalletTokenHoldingsV2 } from './wallet-token-holdings';

expectTypeOf<ReturnType<typeof useWalletTokenHoldings>['holdings']>().toEqualTypeOf<TokenHoldingRef[] | undefined>();
expectTypeOf<ReturnType<typeof useWalletTokenHoldingsV2>['holdings']>().toEqualTypeOf<TokenHoldingV2Ref[] | undefined>();

const state = vi.hoisted(() => ({ client: {} as object | null, session: null as Session | null, read: vi.fn(), factory: vi.fn(), applicationFactory: vi.fn() }));
vi.mock('./context', () => ({ usePartyLayerContext: () => state }));
vi.mock('@partylayer/sdk', () => ({
  createWalletLedgerReader: (...args: unknown[]) => { state.factory(...args); return { readHoldings: state.read, readHoldingsV2: state.read }; },
  createApplicationLedgerReader: (...args: unknown[]) => { state.applicationFactory(...args); return { readHoldings: state.read, readHoldingsV2: state.read }; },
}));
const options = { networkId: 'canton:da-devnet', holdingInterfaceId: 'pkg:Splice.Api.Token.HoldingV1:Holding' };
beforeEach(() => {
  state.client = {}; state.session = { sessionId: 's1', walletId: 'vala', partyId: 'alice', network: 'devnet' } as Session;
  state.factory.mockClear(); state.applicationFactory.mockClear(); state.read.mockReset().mockImplementation(async () => ({ walletId: state.session!.walletId, partyId: state.session!.partyId, networkId: options.networkId, offset: 123, holdings: [] }));
});
afterEach(cleanup);
function wrapper() { const q = new QueryClient(); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={q}>{children}</QueryClientProvider>; }
it('keeps version-specific reads and changed V2 interfaces in separate cache entries', async () => {
  let holdingV2InterfaceId = 'v2:Splice.Api.Token.HoldingV2:Holding';
  const view = renderHook(() => ({ v1: useWalletTokenHoldings(options), v2: useWalletTokenHoldingsV2({ networkId: options.networkId, holdingV2InterfaceId }) }), { wrapper: wrapper() });
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(view.result.current.v2.isSuccess).toBe(true));
  expect(state.factory).toHaveBeenCalledWith(state.client, expect.objectContaining({ holdingV2InterfaceId }));
  holdingV2InterfaceId = 'other:Splice.Api.Token.HoldingV2:Holding'; view.rerender();
  expect(view.result.current.v2.snapshot).toBeUndefined();
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(3));
});
it('reads through the SDK, scopes each query to its current source/account/network and forwards cancellation', async () => {
  const view = renderHook(() => useWalletTokenHoldings(options), { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(view.result.current.snapshot).toMatchObject({ partyId: 'alice', networkId: options.networkId });
  expect(state.read.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
  state.session = { ...state.session!, partyId: 'bob' as Session['partyId'] }; view.rerender();
  expect(view.result.current.holdings).toBeUndefined();
  await waitFor(() => expect(view.result.current.snapshot?.partyId).toBe('bob'));
  state.client = {}; view.rerender(); expect(view.result.current.holdings).toBeUndefined();
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(3));
});
it('does not read or expose previous data while disconnected or on the wrong network', async () => {
  const view = renderHook(() => useWalletTokenHoldings(options), { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  state.session = { ...state.session!, network: 'mainnet' as Session['network'] }; view.rerender(); expect(view.result.current.holdings).toBeUndefined();
  state.session = null; view.rerender(); expect(view.result.current.holdings).toBeUndefined(); expect(state.read).toHaveBeenCalledOnce();
});
it('handles deferred client initialization and exposes errors instead of zero balances without retry', async () => {
  state.client = null; const view = renderHook(() => useWalletTokenHoldings(options), { wrapper: wrapper() }); expect(state.read).not.toHaveBeenCalled();
  state.read.mockRejectedValue(new Error('Forbidden')); state.client = {}; view.rerender();
  await waitFor(() => expect(view.result.current.isError).toBe(true)); expect(view.result.current.holdings).toBeUndefined(); expect(state.read).toHaveBeenCalledOnce();
});
it('selects the explicit application transport and isolates a changed source', async () => {
  let application = { endpoint: '/api/wallet-data', sourceId: 'source-a' };
  const view = renderHook(() => useWalletTokenHoldings({ ...options, application }), { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(state.factory).not.toHaveBeenCalled(); expect(state.applicationFactory).toHaveBeenCalledWith(state.client, expect.objectContaining(application));
  application = { ...application, sourceId: 'source-b' }; view.rerender();
  expect(view.result.current.holdings).toBeUndefined(); await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));
});

it('reads once with an inline application object and fetch, across rerenders, and calls the latest fetch', async () => {
  const calls: string[] = [];
  let label = 'first';
  const view = renderHook(() => useWalletTokenHoldings({ ...options, application: {
    endpoint: '/api/wallet-data', sourceId: 'source-a',
    fetch: (input: RequestInfo | URL, init?: RequestInit) => { calls.push(label); return fetch(input, init); },
  } }), { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(state.read).toHaveBeenCalledOnce();
  label = 'second'; view.rerender(); view.rerender();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.applicationFactory).toHaveBeenCalledOnce();
  // The reader's fetch forwards to the fetch of the latest render.
  const { fetch: readerFetch } = state.applicationFactory.mock.calls[0][1] as { fetch: typeof globalThis.fetch };
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  try { await readerFetch('https://app.example/api/wallet-data'); } finally { vi.unstubAllGlobals(); }
  expect(calls).toEqual(['second']);
});
it('reads again when the application endpoint changes, with an inline fetch', async () => {
  let endpoint = '/api/wallet-data';
  const view = renderHook(() => useWalletTokenHoldings({ ...options, application: { endpoint, sourceId: 'source-a', fetch: (input: RequestInfo | URL) => fetch(input) } }), { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(state.read).toHaveBeenCalledOnce();
  endpoint = '/api/other-wallet-data'; view.rerender();
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));
  expect(state.applicationFactory).toHaveBeenLastCalledWith(state.client, expect.objectContaining({ endpoint }));
});

it('reads equivalent wallet network IDs and keys cached holdings by the query identifier', async () => {
  state.session = { ...state.session!, network: 'canton:devnet' as Session['network'] };
  let holdingQueryInterfaceId = '#token-holding:Splice.Api.Token.HoldingV1:Holding';
  const view = renderHook(() => useWalletTokenHoldings({ ...options, holdingQueryInterfaceId }), { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.snapshot?.networkId).toBe(options.networkId));
  expect(state.factory).toHaveBeenCalledWith(state.client, expect.objectContaining({ holdingQueryInterfaceId }));
  holdingQueryInterfaceId = '#updated-holding:Splice.Api.Token.HoldingV1:Holding';
  view.rerender();
  expect(view.result.current.snapshot).toBeUndefined();
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));
  expect(state.factory).toHaveBeenLastCalledWith(state.client, expect.objectContaining({ holdingQueryInterfaceId }));
});

describe('wallet ledger proxy friendly defaults (each read is two wallet proxy calls a wallet may rate limit)', () => {
  function shared() { const q = new QueryClient(); return { q, wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={q}>{children}</QueryClientProvider> }; }
  afterEach(() => focusManager.setFocused(undefined));

  it('defaults to staleTime 30 000 ms and refetchOnWindowFocus false', async () => {
    const { q, wrapper: w } = shared();
    const view = renderHook(() => useWalletTokenHoldings(options), { wrapper: w });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    const query = q.getQueryCache().getAll()[0];
    expect((query.options as { staleTime?: unknown }).staleTime).toBe(30_000);
    expect((query.options as { refetchOnWindowFocus?: unknown }).refetchOnWindowFocus).toBe(false);
  });

  it('a second component mounting within 30 s reuses the snapshot instead of reading the wallet again', async () => {
    const { wrapper: w } = shared();
    const first = renderHook(() => useWalletTokenHoldings(options), { wrapper: w });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    const second = renderHook(() => useWalletTokenHoldings(options), { wrapper: w });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    first.unmount(); renderHook(() => useWalletTokenHoldings(options), { wrapper: w });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.read).toHaveBeenCalledOnce();
  });

  it('a window focus does not read the wallet again', async () => {
    const { wrapper: w } = shared();
    const view = renderHook(() => useWalletTokenHoldings({ ...options, query: { staleTime: 0 } }), { wrapper: w });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    focusManager.setFocused(false); focusManager.setFocused(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.read).toHaveBeenCalledOnce();
  });

  it('the app can still opt back in: staleTime 0 rereads on mount, refetchOnWindowFocus true rereads on focus', async () => {
    const { wrapper: w } = shared();
    const query = { staleTime: 0, refetchOnWindowFocus: true };
    const view = renderHook(() => useWalletTokenHoldings({ ...options, query }), { wrapper: w });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    renderHook(() => useWalletTokenHoldings({ ...options, query }), { wrapper: w });
    await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));
    focusManager.setFocused(false); focusManager.setFocused(true);
    await waitFor(() => expect(state.read).toHaveBeenCalledTimes(3));
  });

  it('applies the same defaults to the V2 hook and still never retries a failed read', async () => {
    const { q, wrapper: w } = shared();
    state.read.mockRejectedValue(Object.assign(new Error('limit'), { code: 'RATE_LIMITED' }));
    const view = renderHook(() => useWalletTokenHoldingsV2({ networkId: options.networkId, holdingV2InterfaceId: 'v2:Splice.Api.Token.HoldingV2:Holding' }), { wrapper: w });
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(view.result.current.error).toMatchObject({ code: 'RATE_LIMITED' });
    expect(state.read).toHaveBeenCalledOnce();
    expect((q.getQueryCache().getAll()[0].options as { staleTime?: unknown }).staleTime).toBe(30_000);
  });
});
