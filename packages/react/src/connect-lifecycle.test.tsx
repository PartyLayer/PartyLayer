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

  context.client = { connect: vi.fn(() => new Promise<Session>(resolve => { finishCurrent = resolve; })) };
  hook.rerender();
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
  hook.unmount();
  finish({ sessionId: 'late' } as Session);
  await expect(pending).resolves.toBeNull();
});
