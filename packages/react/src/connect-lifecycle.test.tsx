// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Session } from '@partylayer/sdk';
import { useConnect } from './hooks';

const context = vi.hoisted(() => ({ client: { connect: vi.fn() } }));
vi.mock('./context', () => ({ usePartyLayerContext: () => context }));
afterEach(cleanup);

it('discards a previous client connection without clearing the replacement attempt', async () => {
  let finishPrevious!: (session: Session) => void;
  let finishCurrent!: (session: Session) => void;
  context.client = { connect: vi.fn(() => new Promise<Session>(resolve => { finishPrevious = resolve; })) };
  const hook = renderHook(() => useConnect());
  let previous!: Promise<Session | null>;
  act(() => { previous = hook.result.current.connect(); });
  const previousSignal = context.client.connect.mock.calls[0][0].signal as AbortSignal;

  context.client = { connect: vi.fn(() => new Promise<Session>(resolve => { finishCurrent = resolve; })) };
  hook.rerender();
  expect(previousSignal.aborted).toBe(true);
  expect(hook.result.current.isConnecting).toBe(false);
  let current!: Promise<Session | null>;
  act(() => { current = hook.result.current.connect(); });
  await act(async () => { finishPrevious({ sessionId: 'old' } as Session); await previous; });
  await expect(previous).resolves.toBeNull();
  expect(hook.result.current.isConnecting).toBe(true);
  const session = { sessionId: 'new' } as Session;
  await act(async () => { finishCurrent(session); await current; });
  await expect(current).resolves.toBe(session);
});

it('returns no UI completion after unmount', async () => {
  let finish!: (session: Session) => void;
  context.client = { connect: vi.fn(() => new Promise<Session>(resolve => { finish = resolve; })) };
  const hook = renderHook(() => useConnect());
  let pending!: Promise<Session | null>;
  act(() => { pending = hook.result.current.connect(); });
  const signal = context.client.connect.mock.calls[0][0].signal as AbortSignal;
  hook.unmount();
  expect(signal.aborted).toBe(true);
  finish({ sessionId: 'late' } as Session);
  await expect(pending).resolves.toBeNull();
});

it('aborts a reset attempt and invokes the next connection synchronously in its click', async () => {
  const session = { sessionId: 'next' } as Session;
  context.client = { connect: vi.fn()
    .mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }))
    .mockResolvedValueOnce(session) };
  const hook = renderHook(() => useConnect());
  let previous!: Promise<Session | null>;
  act(() => { previous = hook.result.current.connect(); });
  const firstSignal = context.client.connect.mock.calls[0][0].signal as AbortSignal;
  act(() => { hook.result.current.reset(); });
  expect(firstSignal.aborted).toBe(true);
  let next!: Promise<Session | null>;
  await act(async () => {
    next = hook.result.current.connect();
    expect(context.client.connect).toHaveBeenCalledTimes(2);
    await next;
    await previous;
  });
  await expect(previous).resolves.toBeNull();
  await expect(next).resolves.toBe(session);
  expect(hook.result.current.error).toBeNull();
});

it('returns the in-flight attempt for a duplicate click instead of a silent null', async () => {
  let finish!: (value: Session) => void;
  const session = { sessionId: 'connected' } as Session;
  context.client = { connect: vi.fn(() => new Promise<Session>(resolve => { finish = resolve; })) };
  const hook = renderHook(() => useConnect());
  let pending!: Promise<Session | null>;
  act(() => { pending = hook.result.current.connect(); });

  const duplicate = hook.result.current.connect();
  expect(duplicate).toBe(pending);
  expect(context.client.connect).toHaveBeenCalledTimes(1);
  expect(context.client.connect.mock.calls[0][0].signal.aborted).toBe(false);
  await act(async () => { finish(session); await pending; });
  await expect(pending).resolves.toBe(session);
  await expect(duplicate).resolves.toBe(session);
});

it('calls client.connect synchronously inside the caller, before any await', () => {
  context.client = { connect: vi.fn(() => new Promise<Session>(() => {})) };
  const hook = renderHook(() => useConnect());
  act(() => {
    void hook.result.current.connect({ walletId: 'popup-wallet' } as never);
    // Still inside the same synchronous turn as the click handler.
    expect(context.client.connect).toHaveBeenCalledTimes(1);
  });
});

it('forwards caller cancellation and removes its listener after settlement', async () => {
  const external = new AbortController();
  const add = vi.spyOn(external.signal, 'addEventListener');
  const remove = vi.spyOn(external.signal, 'removeEventListener');
  context.client = { connect: vi.fn(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
  })) };
  const hook = renderHook(() => useConnect());
  const options = { timeoutMs: 1000, signal: external.signal };
  let pending!: Promise<Session | null>;
  act(() => { pending = hook.result.current.connect(options); });
  expect(add).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
  await act(async () => { external.abort(); await pending; });
  expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
  await expect(pending).resolves.toBeNull();
});

it('does not abort a successful session on a later reset or unmount', async () => {
  const external = new AbortController();
  const remove = vi.spyOn(external.signal, 'removeEventListener');
  context.client = { connect: vi.fn().mockResolvedValue({ sessionId: 'connected' } as Session) };
  const hook = renderHook(() => useConnect());
  const options = { timeoutMs: 1000, signal: external.signal };
  await act(async () => { await hook.result.current.connect(options); });
  const signal = context.client.connect.mock.calls[0][0].signal as AbortSignal;
  expect(remove).toHaveBeenCalledTimes(1);
  act(() => { hook.result.current.reset(); });
  hook.unmount();
  external.abort();
  expect(signal.aborted).toBe(false);
});

// A custom picker: the user clicks one wallet (its QR is pending), then another.
// The second click must start that wallet's connect inside its own click and
// end the first, not hand back the first wallet's attempt.
it('starts a connect for a different wallet instead of returning the pending one', async () => {
  const session = { sessionId: 'vala', walletId: 'vala' } as unknown as Session;
  context.client = { connect: vi.fn()
    .mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }))
    .mockResolvedValueOnce(session) };
  const hook = renderHook(() => useConnect());
  let first!: Promise<Session | null>;
  act(() => { first = hook.result.current.connect({ walletId: 'loop' } as never); });
  const firstSignal = context.client.connect.mock.calls[0][0].signal as AbortSignal;

  let second!: Promise<Session | null>;
  act(() => { second = hook.result.current.connect({ walletId: 'vala' } as never); });
  expect(second).not.toBe(first);
  expect(context.client.connect).toHaveBeenCalledTimes(2);
  expect(context.client.connect.mock.calls[1][0].walletId).toBe('vala');
  expect(firstSignal.aborted).toBe(true);
  await act(async () => { await second; });
  await expect(second).resolves.toBe(session);
  await expect(first).resolves.toBeNull();
  expect(hook.result.current.error).toBeNull();
});

it('still returns the pending attempt for a duplicate click on the same wallet', () => {
  context.client = { connect: vi.fn(() => new Promise<Session>(() => {})) };
  const hook = renderHook(() => useConnect());
  let first!: Promise<Session | null>;
  act(() => { first = hook.result.current.connect({ walletId: 'loop' } as never); });
  expect(hook.result.current.connect({ walletId: 'loop' } as never)).toBe(first);
  expect(context.client.connect).toHaveBeenCalledTimes(1);
});

// The client refuses a connect while an aborted wallet still holds the
// connection ("Another wallet connection is still in progress", details.busy)
// until that aborted call settles. Switching wallets mid-connect in a custom
// picker must still end connected to the wallet picked last.
it('switching wallet mid-connect waits for the aborted attempt instead of failing busy', async () => {
  const session = { sessionId: 'vala', walletId: 'vala' } as unknown as Session;
  let busy = false;
  const busyError = () => Object.assign(new Error('Another wallet connection is still in progress.'),
    { code: 'TRANSPORT_ERROR', details: { phase: 'connect', busy: true } });
  context.client = { connect: vi.fn(({ walletId, signal }: { walletId: string; signal: AbortSignal }) => {
    if (busy) return Promise.reject(busyError());
    if (walletId === 'vala') return Promise.resolve(session);
    busy = true;
    return new Promise((_resolve, reject) => {
      // Like the native owner: the abort is seen at once, but the wallet is
      // released only when the aborted call settles a moment later.
      signal.addEventListener('abort', () => setTimeout(() => { busy = false; reject(new Error('cancelled')); }, 5), { once: true });
    });
  }) };
  const hook = renderHook(() => useConnect());
  act(() => { void hook.result.current.connect({ walletId: 'loop' } as never); });
  let second!: Promise<Session | null>;
  act(() => { second = hook.result.current.connect({ walletId: 'vala' } as never); });
  await act(async () => { await second; });
  await expect(second).resolves.toBe(session);
  expect(hook.result.current.error).toBeNull();
});

it('a busy refusal with no attempt of ours to wait for is reported as is', async () => {
  context.client = { connect: vi.fn(() => Promise.reject(Object.assign(new Error('busy'), { details: { busy: true } }))) };
  const hook = renderHook(() => useConnect());
  let result!: Promise<Session | null>;
  act(() => { result = hook.result.current.connect({ walletId: 'vala' } as never); });
  await act(async () => { await result; });
  expect(context.client.connect).toHaveBeenCalledTimes(1);
  expect(hook.result.current.error?.message).toBe('busy');
});
