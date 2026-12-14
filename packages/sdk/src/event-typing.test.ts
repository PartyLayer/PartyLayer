/**
 * `client.on` infers the event from its name, as the README shows:
 * `client.on('session:connected', ({ session }) => …)`. Before, the handler
 * received the whole event union (TS2339 on `session`) and had to return
 * `void`, so `(e) => list.push(e)` did not compile. This file is type-checked
 * by `tsc --noEmit`; the runtime half proves subscribe and unsubscribe still work.
 */
import { describe, it, expect, expectTypeOf } from 'vitest';
import { createPartyLayer } from './client';
import type { ConnectOptions } from './config';
import type { PartyLayerEventOf, SessionConnectedEvent, TxStatusEvent, PartyLayerEvent } from './events';

describe('client.on event typing', () => {
  it('infers the event type from its name and accepts any handler return value', () => {
    const client = createPartyLayer({ network: 'devnet', app: { name: 'typing' } });
    const seen: PartyLayerEvent[] = [];
    const off = client.on('session:connected', ({ session }) => {
      expectTypeOf(session.partyId).toEqualTypeOf<SessionConnectedEvent['session']['partyId']>();
    });
    // A handler whose return value is not void (Array#push returns a number).
    const offPush = client.on('wallets:changed', (event) => seen.push(event));
    // The explicit form existing callers use keeps compiling.
    const offExplicit = client.on<TxStatusEvent>('tx:status', (event) => {
      expectTypeOf(event).toEqualTypeOf<TxStatusEvent>();
    });
    // @ts-expect-error an event name that does not exist
    client.on('session:nope', () => {});
    client.on('error', (event) => {
      // @ts-expect-error an error event has no session
      void event.session;
    });
    expectTypeOf<PartyLayerEventOf<'tx:status'>>().toEqualTypeOf<TxStatusEvent>();
    off(); offPush(); offExplicit();
    client.destroy();
  });

  it('accepts plain string wallet ids in connect options', () => {
    const options: ConnectOptions = { walletId: 'console', allowWallets: ['console', 'loop'] };
    expect(options.walletId).toBe('console');
  });

  it('delivers events to a handler and stops after unsubscribe', () => {
    const client = createPartyLayer({ network: 'devnet', app: { name: 'typing' } });
    const seen: string[] = [];
    const handler = (event: PartyLayerEventOf<'wallets:changed'>) => seen.push(event.reason);
    const off = client.on('wallets:changed', handler);
    (client as unknown as { emit(type: string, payload: unknown): void }).emit('wallets:changed', { type: 'wallets:changed', reason: 'registered' });
    off();
    (client as unknown as { emit(type: string, payload: unknown): void }).emit('wallets:changed', { type: 'wallets:changed', reason: 'registered' });
    client.on('wallets:changed', handler);
    client.off('wallets:changed', handler);
    (client as unknown as { emit(type: string, payload: unknown): void }).emit('wallets:changed', { type: 'wallets:changed', reason: 'registered' });
    expect(seen).toEqual(['registered']);
    client.destroy();
  });
});
