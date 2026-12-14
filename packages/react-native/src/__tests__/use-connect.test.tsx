// @vitest-environment jsdom
/**
 * useConnect tests: connect success, connect failure, and disconnect, mirroring the
 * react package's connect semantics. The client is a mock; no real wallet or RN
 * runtime is involved.
 *
 * The client is built ONCE per test and held in a variable rather than constructed
 * inside the render callback. A fresh client on every render reads as a client swap,
 * which resets the hook by design, and it also re-subscribes on every render. Real code
 * holds the client in module scope or a `useMemo`, which is what these mirror.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { PartyLayerClient } from '../client';
import type { Session } from '@partylayer/core';
import { useConnect } from '../use-connect';

const session = { sessionId: 's1', walletId: 'console', partyId: 'party::user' } as unknown as Session;

function makeClient(overrides: Partial<Record<string, unknown>> = {}): PartyLayerClient {
  return {
    getActiveSession: vi.fn().mockResolvedValue(null),
    connect: vi.fn().mockResolvedValue(session),
    disconnect: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    off: vi.fn(),
    ...overrides,
  } as unknown as PartyLayerClient;
}

describe('useConnect', () => {
  it('starts idle with no session', async () => {
    const client = makeClient();
    const { result } = renderHook(() => useConnect(client));
    expect(result.current.session).toBeNull();
    expect(result.current.isConnected).toBe(false);
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();
  });

  it('connects: sets the session and status, resolves with the session', async () => {
    const connect = vi.fn().mockResolvedValue(session);
    const client = makeClient({ connect });
    const { result } = renderHook(() => useConnect(client));

    let returned: Session | undefined;
    await act(async () => {
      returned = await result.current.connect({ walletId: 'console' } as never);
    });
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ walletId: 'console' }));
    expect(returned).toEqual(session);
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    expect(result.current.session).toEqual(session);
    expect(result.current.status).toBe('connected');
  });

  it('surfaces a connect failure without swallowing it', async () => {
    const boom = new Error('connect rejected');
    const connect = vi.fn().mockRejectedValue(boom);
    const client = makeClient({ connect });
    const { result } = renderHook(() => useConnect(client));

    await act(async () => {
      await expect(result.current.connect(undefined)).rejects.toThrow('connect rejected');
    });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBe(boom);
    expect(result.current.session).toBeNull();
    expect(result.current.isConnected).toBe(false);
  });

  it('disconnects: clears the session', async () => {
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const client = makeClient({ disconnect });
    const { result } = renderHook(() => useConnect(client));

    await act(async () => {
      await result.current.connect(undefined);
    });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });
    expect(disconnect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.session).toBeNull());
    expect(result.current.status).toBe('idle');
  });

  // A connect pending on the old client when the app swaps clients (a network
  // change) must not show that client's session on the new one.
  it('ignores a late result from the previous client after a client swap', async () => {
    let finish!: (value: Session) => void;
    const oldClient = makeClient({ connect: vi.fn(() => new Promise<Session>((resolve) => { finish = resolve; })) });
    const newClient = makeClient();
    const { result, rerender } = renderHook(({ client }) => useConnect(client), { initialProps: { client: oldClient } });
    let pending!: Promise<Session>;
    act(() => { pending = result.current.connect({ walletId: 'console' } as never); });
    const signal = (oldClient.connect as unknown as { mock: { calls: [{ signal: AbortSignal }][] } }).mock.calls[0][0].signal;
    rerender({ client: newClient });
    expect(signal.aborted).toBe(true);
    await act(async () => { finish({ sessionId: 'old' } as unknown as Session); await pending.catch(() => {}); });
    expect(result.current.session).toBeNull();
    expect(result.current.status).toBe('idle');
  });

  // Attempt A is pending while B connects; A then fails as superseded. The
  // hook must stay connected to B, not switch to an error.
  it('ignores a superseded attempt that fails after a newer one connected', async () => {
    let failFirst!: (error: Error) => void;
    const connect = vi.fn()
      .mockImplementationOnce(() => new Promise<Session>((_resolve, reject) => { failFirst = reject; }))
      .mockResolvedValueOnce(session);
    const client = makeClient({ connect });
    const { result } = renderHook(() => useConnect(client));
    let first!: Promise<Session>;
    act(() => { first = result.current.connect({ walletId: 'loop' } as never); });
    await act(async () => { await result.current.connect({ walletId: 'console' } as never); });
    expect(result.current.status).toBe('connected');
    await act(async () => {
      failFirst(new Error('Wallet connection was superseded'));
      await first.catch(() => {});
    });
    expect(result.current.status).toBe('connected');
    expect(result.current.isConnected).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('passes an abort signal and aborts the previous attempt when a new one starts', async () => {
    const connect = vi.fn(() => new Promise<Session>(() => {}));
    const client = makeClient({ connect });
    const { result } = renderHook(() => useConnect(client));
    act(() => { void result.current.connect({ walletId: 'loop' } as never); });
    act(() => { void result.current.connect({ walletId: 'console' } as never); });
    const calls = (connect as unknown as { mock: { calls: [{ signal: AbortSignal }][] } }).mock.calls;
    expect(calls[0][0].signal.aborted).toBe(true);
    expect(calls[1][0].signal.aborted).toBe(false);
  });

  it("follows the caller's own signal", async () => {
    const connect = vi.fn(() => new Promise<Session>(() => {}));
    const client = makeClient({ connect });
    const { result } = renderHook(() => useConnect(client));
    const controller = new AbortController();
    act(() => { void result.current.connect({ walletId: 'loop', signal: controller.signal } as never); });
    controller.abort();
    const calls = (connect as unknown as { mock: { calls: [{ signal: AbortSignal }][] } }).mock.calls;
    expect(calls[0][0].signal.aborted).toBe(true);
  });
});

describe('useConnect: client swap during restore', () => {
  it("never shows the previous client's restored session on the new client", async () => {
    let finishOld!: (s: Session | null) => void;
    const oldClient = makeClient({ getActiveSession: vi.fn(() => new Promise<Session | null>((r) => { finishOld = r; })) });
    const newClient = makeClient();
    const { result, rerender } = renderHook(({ client }) => useConnect(client), { initialProps: { client: oldClient } });
    rerender({ client: newClient });
    await act(async () => { finishOld({ ...session, sessionId: 'old' } as Session); });
    expect(result.current.session).toBeNull();
    expect(result.current.status).toBe('idle');
  });
});
