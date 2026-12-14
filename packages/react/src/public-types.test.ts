/**
 * The README imports these types from `@partylayer/react`
 * (`import type { Session, WalletInfo, UseSessionReturn } from '@partylayer/react'`);
 * before, `Session` and `WalletInfo` were not exported (TS2459). Type-checked by
 * `tsc --noEmit`.
 */
import { describe, it, expectTypeOf } from 'vitest';
import type * as sdk from '@partylayer/sdk';
import type { Session, WalletInfo, WalletId, PartyId, ConnectOptions } from './index';

describe('@partylayer/react public types', () => {
  it('re-exports the SDK types its hooks return and accept', () => {
    expectTypeOf<Session>().toEqualTypeOf<sdk.Session>();
    expectTypeOf<WalletInfo>().toEqualTypeOf<sdk.WalletInfo>();
    expectTypeOf<WalletId>().toEqualTypeOf<sdk.WalletId>();
    expectTypeOf<PartyId>().toEqualTypeOf<sdk.PartyId>();
    expectTypeOf<ConnectOptions>().toEqualTypeOf<sdk.ConnectOptions>();
    // A plain string wallet id is accepted, as the README shows.
    expectTypeOf<{ walletId: 'console' }>().toMatchTypeOf<ConnectOptions>();
  });
});
