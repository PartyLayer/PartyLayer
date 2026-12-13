/**
 * client.requestTransfer over the real Console and Nightly adapters.
 *
 * Once the wallet has the request, the client turns an error with no verdict of
 * its own into SUBMISSION_OUTCOME_UNKNOWN. These tests pin that a wallet's
 * definite answers still arrive as definite (a decline, the wallet's own failure
 * for the command this call signed, a failure before anything was sent), and
 * that an in-flight transfer still ends as unknown.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const consoleWallet = vi.hoisted(() => ({
  checkExtensionAvailability: vi.fn(async () => ({ status: 'not-installed' })),
  isConnected: vi.fn(async () => ({ isConnected: false })),
  submitCommands: vi.fn(),
  onTxStatusChanged: vi.fn(),
  onConnectionStatusChanged: vi.fn(),
}));
// ConsoleAdapter loads its own pinned copy of Console's SDK, which is not the
// one this package resolves (the SDK pins a newer one for its Console mobile
// profile), so mock the copy the adapter imports.
const adapterConsoleSdk = await vi.hoisted(async () => {
  const { createRequire } = await import('node:module');
  const adapter = createRequire(import.meta.url).resolve('@partylayer/adapter-console');
  return createRequire(adapter).resolve('@console-wallet/dapp-sdk');
});
vi.mock(adapterConsoleSdk, () => ({ consoleWallet }));

import {
  toPartyId,
  toSessionId,
  toWalletId,
  type Session,
  type TransferIntent,
  type WalletAdapter,
} from '@partylayer/core';
import { ConsoleAdapter } from '@partylayer/adapter-console';
import { NightlyAdapter } from '@partylayer/adapter-nightly';
import { createPartyLayer } from './client';

const INTENT: TransferIntent = {
  receiver: 'party::bob',
  amount: '10.5',
  instrumentId: { admin: 'party::registry', id: 'CC' },
  executeBefore: '2026-12-31T23:59:59Z',
};

let emitTx: (event: unknown) => void = () => {};

function clientWith(adapter: WalletAdapter) {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'transfer-outcomes', origin: 'https://test.example.com' },
    discovery: { announceTimeoutMs: 0 },
    adapters: [],
    storage: { get: async () => null, set: async () => {}, remove: async () => {}, clear: async () => {} } as never,
    crypto: { encrypt: async (d: unknown) => d, decrypt: async (d: unknown) => d, generateKey: async () => 'k' } as never,
  });
  client.registerAdapter(adapter);
  const session: Session = {
    sessionId: toSessionId('sess-1'),
    walletId: adapter.walletId,
    partyId: toPartyId('party::alice'),
    network: 'devnet',
    createdAt: Date.now(),
    origin: 'https://test.example.com',
    capabilitiesSnapshot: ['connect', 'transfer'],
  };
  vi.spyOn(client, 'getActiveSession').mockResolvedValue(session);
  const statuses: Array<Record<string, unknown>> = [];
  client.on('tx:status', (e) => { statuses.push(e as never); });
  return { client, statuses };
}

describe('Console transfer outcomes through the client', () => {
  beforeEach(() => {
    consoleWallet.submitCommands.mockReset();
    consoleWallet.onTxStatusChanged.mockImplementation((cb: (e: unknown) => void) => { emitTx = cb; });
  });

  it('reports a decline as USER_REJECTED with one rejected tx:status, never unknown', async () => {
    consoleWallet.submitCommands.mockResolvedValue({ status: false });
    const { client, statuses } = clientWith(new ConsoleAdapter());
    await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({ code: 'USER_REJECTED' });
    expect(statuses.map((e) => e.status)).toEqual(['rejected']);
  });

  it('reports the wallet\'s own failure for this transfer as a definite failure, once', async () => {
    consoleWallet.submitCommands.mockImplementation(async () => {
      queueMicrotask(() => {
        emitTx({ status: 'signed', commandId: 'cmd-f', payload: { signature: 'sig-f' } });
        emitTx({ status: 'failed', commandId: 'cmd-f' });
      });
      return { status: true, signature: 'sig-f' };
    });
    const { client, statuses } = clientWith(new ConsoleAdapter());
    await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({
      code: 'TRANSPORT_ERROR', details: expect.objectContaining({ transactionStatus: 'failed', commandId: 'cmd-f' }),
    });
    expect(statuses).toEqual([expect.objectContaining({ status: 'failed', commandId: 'cmd-f' })]);
  });

  it('still reports a transfer whose execution never arrives as unknown, with no terminal tx:status', async () => {
    vi.useFakeTimers();
    try {
      consoleWallet.submitCommands.mockImplementation(async () => {
        queueMicrotask(() => emitTx({ status: 'signed', commandId: 'cmd-t', payload: { signature: 'sig-t' } }));
        return { status: true, signature: 'sig-t' };
      });
      const { client, statuses } = clientWith(new ConsoleAdapter());
      const outcome = client.requestTransfer(INTENT).then(() => undefined, (error: unknown) => error);
      await vi.advanceTimersByTimeAsync(120_001);
      expect(await outcome).toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: expect.objectContaining({ commandId: 'cmd-t' }) });
      expect(statuses).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Nightly transfer outcomes through the client', () => {
  it('reports a transfer with no connected wallet as definite, never unknown', async () => {
    const { client } = clientWith(new NightlyAdapter());
    await expect(client.requestTransfer(INTENT)).rejects.toMatchObject({
      code: 'TRANSPORT_ERROR', details: expect.objectContaining({ submitted: false }),
    });
  });
});
