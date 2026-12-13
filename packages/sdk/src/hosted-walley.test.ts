import { afterEach, describe, expect, it, vi } from 'vitest';
import { walleyHostedAdapterFactory } from './hosted-walley';
import { canonicalLedgerApiParams } from './ledger-response';

const wallet = 'https://dev.walley.cc';
const proxy = 'https://api.dev.walley.cc';
const fixture = {
  partyId: 'walley::fixture', publicKeyBase64: 'fixture-key', networkId: 'canton:da-devnet',
  apiBaseUrl: proxy, accessToken: 'fixture-session-token',
};

async function restore(apiBaseUrl = proxy) {
  const storage = { getItem: vi.fn(() => JSON.stringify({ ...fixture, apiBaseUrl })), removeItem: vi.fn() };
  vi.stubGlobal('localStorage', storage);
  const reader = vi.fn(async () => Response.json({ offset: 42 }));
  vi.stubGlobal('fetch', reader);
  const adapter = walleyHostedAdapterFactory.create(wallet);
  const provider = await adapter.restore?.();
  if (!provider) throw new Error('Walley fixture did not restore');
  return { provider, reader };
}

afterEach(() => vi.unstubAllGlobals());

describe('Walley public hosted provider with canonical ledger parameters', () => {
  it('passes a normal Devnet ledger-end read without a body', async () => {
    const { provider, reader } = await restore();
    await expect(provider.request({ method: 'ledgerApi', params: {
      requestMethod: 'get', resource: '/v2/state/ledger-end',
    } })).resolves.toEqual({ response: '{"offset":42}' });
    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader).toHaveBeenCalledWith(
      `${proxy}/v1/proxy/v2/state/ledger-end`,
      { method: 'GET', headers: { Authorization: 'Bearer fixture-session-token' } },
    );
  });

  it('serializes Canton JSON request bodies and carries query and path values to the official proxy', async () => {
    const { provider, reader } = await restore();
    const body = { activeAtOffset: 42, eventFormat: { filtersByParty: {} } };
    await provider.request({ method: 'ledgerApi', params: {
      requestMethod: 'post', resource: '/v2/state/active-contracts', body,
    } });
    const update = { updateId: 'update-fixture', updateFormat: { includeTransactions: {} } };
    await provider.request({ method: 'ledgerApi', params: {
      requestMethod: 'post', resource: '/v2/updates/update-by-id', body: update,
    } });
    await provider.request({ method: 'ledgerApi', params: {
      requestMethod: 'get', resource: '/v2/packages/{packageId}', path: { packageId: 'abc/def' },
      query: { limit: 100, value: ['one', 'two'] },
    } });
    expect(reader).toHaveBeenNthCalledWith(1, `${proxy}/v1/proxy/v2/state/active-contracts`, expect.objectContaining({
      method: 'POST', body: JSON.stringify(body), headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    }));
    expect(reader).toHaveBeenNthCalledWith(2, `${proxy}/v1/proxy/v2/updates/update-by-id`, expect.objectContaining({
      method: 'POST', body: JSON.stringify(update),
    }));
    expect(reader).toHaveBeenNthCalledWith(3, `${proxy}/v1/proxy/v2/packages/abc%2Fdef?limit=100&value=one&value=two`, expect.objectContaining({
      method: 'GET',
    }));
  });

  it('rejoins the query the generic bridge moved out of the resource', async () => {
    const { provider, reader } = await restore();
    // The bridge sends `?limit=1&party=a&party=b` in the resource as `query`.
    await provider.request({ method: 'ledgerApi', params: canonicalLedgerApiParams({
      requestMethod: 'GET', resource: '/v2/state/ledger-end?limit=1&party=a&party=b', query: { limit: 5 },
    }) });
    expect(reader).toHaveBeenCalledWith(`${proxy}/v1/proxy/v2/state/ledger-end?limit=5&party=a&party=b`, expect.objectContaining({
      method: 'GET',
    }));
  });

  it('retains vendor token scoping and refuses malformed paths before contacting the proxy', async () => {
    const { provider, reader } = await restore('https://outside.example');
    await expect(provider.request({ method: 'ledgerApi', params: {
      requestMethod: 'get', resource: '/v2/state/ledger-end',
    } })).rejects.toThrow(/outside the permitted set/);
    await expect(async () => provider.request({ method: 'ledgerApi', params: {
      requestMethod: 'get', resource: '//outside.example/v2/state/ledger-end',
    } })).rejects.toThrow(/relative ledger API resource/);
    expect(reader).not.toHaveBeenCalled();
  });
});
