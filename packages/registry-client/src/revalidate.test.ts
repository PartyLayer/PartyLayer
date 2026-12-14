import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegistryClient } from './client';
import type { WalletRegistryV1 } from './schema';

const registry: WalletRegistryV1 = {
  metadata: { registryVersion: '1', schemaVersion: '1', publishedAt: '2026-01-01T00:00:00.000Z', channel: 'stable', sequence: 1 },
  wallets: [],
};

function setup() {
  const fetchFn = vi.fn(async () => ({
    ok: true, status: 200, headers: new Headers(), json: async () => registry, text: async () => JSON.stringify(registry),
  }) as unknown as Response);
  const client = new RegistryClient({
    registryUrl: 'https://registry.test', channel: 'stable', registryPublicKeys: [], fetch: fetchFn, cacheTtl: 60_000,
  });
  return { client, fetchFn };
}

afterEach(() => vi.useRealTimers());

describe('revalidate: false reads', () => {
  it('start no background fetch within the cache TTL, and one after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { client, fetchFn } = setup();
    await client.getRegistry();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i++) await client.getRegistry({ revalidate: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1_000_000 + 60_000);
    await client.getRegistry({ revalidate: false });
    await client.getRegistry({ revalidate: false });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('leave the default read revalidating in the background', async () => {
    const { client, fetchFn } = setup();
    await client.getRegistry();
    await client.getRegistry();
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
  });
});

describe('revalidation reads every response body', () => {
  // A browser reports a response whose body is never read as a failed request
  // (net::ERR_ABORTED) once it is discarded: every 304 revalidation looked like
  // a registry outage in devtools.
  it('reads the empty body of a 304', async () => {
    const read = vi.fn(async () => '');
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: true, status: 200, headers: new Headers({ ETag: '"v1"' }), text: async () => JSON.stringify(registry) } as unknown as Response;
      }
      return { ok: false, status: 304, headers: new Headers(), text: read } as unknown as Response;
    });
    const client = new RegistryClient({
      registryUrl: 'https://registry.test', channel: 'stable', registryPublicKeys: [], fetch: fetchFn, cacheTtl: 60_000,
    });
    await client.getRegistry();
    await client.getRegistry();
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  });
});
