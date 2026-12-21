/**
 * Bron adapter: no invented transaction hash.
 *
 * Bron reports a `transactionHash` only sometimes. When it did not, the adapter
 * returned `toTransactionHash('pending')` — the literal word "pending" typed as
 * a hash. These two sites survived an earlier survey of this repository's
 * placeholder values precisely because they were ternaries rather than `??`
 * chains, which is its own small lesson about grepping for known shapes.
 *
 * With `SignedTransaction.transactionHash` optional, an absent hash is now
 * absent.
 */
import { describe, it, expect, vi } from 'vitest';
import { BronAdapter } from './bron-adapter';
import type { AdapterContext, Session } from '@partylayer/core';
import { toPartyId, toSessionId, toWalletId } from '@partylayer/core';

function ctx(): AdapterContext {
  return {
    appName: 'Test',
    origin: 'https://test.example.com',
    network: 'devnet',
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    registry: { getWallet: vi.fn() },
    crypto: {} as never,
    storage: {} as never,
    timeout: (() => new Promise(() => {})) as never,
  } as unknown as AdapterContext;
}

function session(): Session {
  return {
    sessionId: toSessionId('s-1'),
    walletId: toWalletId('bron'),
    partyId: toPartyId('party::alice'),
    network: 'devnet',
    createdAt: Date.now(),
    origin: 'https://test.example.com',
    capabilitiesSnapshot: ['connect'],
    metadata: { sessionId: 'bron-session-1' },
  };
}

/** A Bron adapter whose API client is replaced with a scripted double. */
function makeAdapter(requestSignature: () => unknown): BronAdapter {
  const adapter = new BronAdapter({
    auth: {
      authorizationUrl: 'https://auth.example/authorize',
      tokenUrl: 'https://auth.example/token',
      clientId: 'client',
      redirectUri: 'https://app.example/callback',
    },
    api: { baseUrl: 'https://api.example' },
  } as never);
  (adapter as unknown as { apiClient: unknown }).apiClient = {
    requestSignature: vi.fn(async () => requestSignature()),
    pollRequestStatus: vi.fn(async () => requestSignature()),
  };
  return adapter;
}

describe('BronAdapter omits a transaction hash it does not have', () => {
  it('omits transactionHash when Bron reports none', async () => {
    // Was `toTransactionHash('pending')`.
    const signed = await makeAdapter(() => ({
      requestId: 'req-1',
      status: 'approved',
      signature: 'sig-real',
    })).signTransaction(ctx(), session(), { tx: { commands: [] } });

    expect(signed.transactionHash).toBeUndefined();
    expect('transactionHash' in signed).toBe(false);
    // The signature it does have is still reported, on the signed payload.
    expect(signed.signedTx).toMatchObject({ signature: 'sig-real' });
  });

  it('reports transactionHash when Bron does supply one', async () => {
    const signed = await makeAdapter(() => ({
      requestId: 'req-2',
      status: 'approved',
      signature: 'sig-real',
      transactionHash: 'hash-real',
    })).signTransaction(ctx(), session(), { tx: { commands: [] } });

    expect(String(signed.transactionHash)).toBe('hash-real');
  });

  it('never reports the word "pending" as a hash', async () => {
    const signed = await makeAdapter(() => ({
      requestId: 'req-3',
      status: 'approved',
      signature: 'sig',
    })).signTransaction(ctx(), session(), { tx: { commands: [] } });

    expect(signed.transactionHash).not.toBe('pending');
  });
});

describe('Bron ledgerApi forwards every request field', () => {
  it('passes query and path to the proxy instead of dropping them', async () => {
    const adapter = makeAdapter(() => ({}));
    const proxyLedgerApi = vi.fn(async () => ({ response: '[]' }));
    (adapter as unknown as { apiClient: { proxyLedgerApi: unknown } }).apiClient.proxyLedgerApi = proxyLedgerApi;

    await adapter.ledgerApi(ctx(), session(), {
      requestMethod: 'post',
      resource: '/v2/commands/completions',
      body: { parties: ['party::alice'], beginExclusive: 10 },
      query: { limit: 100, stream_idle_timeout_ms: 500 },
      path: { id: 'x' },
    } as never);

    expect(proxyLedgerApi).toHaveBeenCalledWith(expect.objectContaining({
      requestMethod: 'POST',
      resource: '/v2/commands/completions',
      query: JSON.stringify({ limit: 100, stream_idle_timeout_ms: 500 }),
      path: JSON.stringify({ id: 'x' }),
      sessionId: 'bron-session-1',
    }));
  });

  it('sends no query or path fields when the request has none', async () => {
    const adapter = makeAdapter(() => ({}));
    const proxyLedgerApi = vi.fn(async () => ({ response: '{}' }));
    (adapter as unknown as { apiClient: { proxyLedgerApi: unknown } }).apiClient.proxyLedgerApi = proxyLedgerApi;
    await adapter.ledgerApi(ctx(), session(), { requestMethod: 'get', resource: '/v2/state/ledger-end' } as never);
    const sent = (proxyLedgerApi.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('query');
    expect(sent).not.toHaveProperty('path');
  });
});

describe('Bron ledgerApi: a rate limited proxy', () => {
  it('keeps the HTTP status of a refused proxy request, so a 429 is reported as RATE_LIMITED', async () => {
    const { BronApiClient } = await import('./api');
    const fetch = vi.fn(async () => new Response('Too Many Requests', { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    try {
      const adapter = makeAdapter(() => ({}));
      (adapter as unknown as { apiClient: unknown }).apiClient = new BronApiClient({ baseUrl: 'https://api.example', getAccessToken: async () => 'token' } as never);
      const error = await adapter.ledgerApi(ctx(), session(), { requestMethod: 'get', resource: '/v2/state/ledger-end' } as never).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'RATE_LIMITED', details: { httpStatus: 429, phase: 'ledgerApi', walletId: 'bron' } });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
