// @vitest-environment jsdom
/**
 * "Last used" marks the last successful connection, also one made through
 * `useConnect()` or the client, not only through the modal.
 */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

type Handler = (event: unknown) => void;
const sdk = vi.hoisted(() => ({ handlers: new Set<(event: unknown) => void>() }));
vi.mock('@partylayer/sdk', () => ({ createPartyLayer: () => ({
  initialize: vi.fn(),
  destroy: vi.fn(),
  on: (type: string, handler: Handler) => {
    if (type !== 'session:connected') return () => {};
    sdk.handlers.add(handler);
    return () => sdk.handlers.delete(handler);
  },
}) }));
vi.mock('./context', () => ({ PartyLayerProvider: ({ children }: { children: React.ReactNode }) => children }));
import { PartyLayerKit } from './kit';
import { LAST_WALLET_KEY } from './last-wallet';

afterEach(() => { cleanup(); sdk.handlers.clear(); localStorage.clear(); });

const connected = (reason: string, extra: Record<string, unknown> = {}) => {
  for (const handler of sdk.handlers) {
    handler({ type: 'session:connected', reason, session: { walletId: 'console', network: 'devnet', ...extra } });
  }
};

it('remembers a connection made outside the modal', () => {
  render(<PartyLayerKit network="devnet" appName="Last used">Ready</PartyLayerKit>);
  connected('restore');
  expect(localStorage.getItem(LAST_WALLET_KEY)).toBeNull();
  connected('connect', { networkMismatch: { expected: 'canton:da-devnet', actual: 'canton:da-mainnet' } });
  expect(localStorage.getItem(LAST_WALLET_KEY)).toBeNull();
  connected('connect');
  expect(JSON.parse(localStorage.getItem(LAST_WALLET_KEY)!)).toEqual({ walletId: 'console', network: 'devnet' });
});

it('remembers nothing with rememberLastWallet={false}', () => {
  render(<PartyLayerKit network="devnet" appName="Last used" rememberLastWallet={false}>Ready</PartyLayerKit>);
  connected('connect');
  expect(localStorage.getItem(LAST_WALLET_KEY)).toBeNull();
});
