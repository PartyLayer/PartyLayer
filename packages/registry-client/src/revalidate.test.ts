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

describe('a failed registry fetch', () => {
  function failing(headers: Record<string, string> = {}) {
    const fetchFn = vi.fn(async () => new Response('Too Many Requests', { status: 429, statusText: 'Too Many Requests', headers }));
    const client = new RegistryClient({ registryUrl: 'https://registry.test', channel: 'stable', registryPublicKeys: [], fetch: fetchFn });
    return { client, fetchFn };
  }

  it('is answered with the same error and no new request for 5 s when nothing is cached', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { client, fetchFn } = failing();
    const errors = await Promise.all([1, 2, 3].map(() => client.getRegistry().catch((error: unknown) => error)));
    expect(errors.every((error) => (error as { code?: string }).code === 'REGISTRY_FETCH_FAILED')).toBe(true);
    await client.getWallets().catch(() => {});
    await client.getRegistry().catch(() => {});
    expect(fetchFn).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1_000_000 + 5_000);
    await expect(client.getRegistry()).rejects.toMatchObject({ code: 'REGISTRY_FETCH_FAILED' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('honors a numeric Retry-After on a 429, up to 60 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { client, fetchFn } = failing({ 'Retry-After': '30' });
    await client.getRegistry().catch(() => {});
    vi.setSystemTime(1_000_000 + 29_999);
    await client.getRegistry().catch(() => {});
    expect(fetchFn).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_000_000 + 30_000);
    await client.getRegistry().catch(() => {});
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const capped = failing({ 'Retry-After': '3600' });
    await capped.client.getRegistry().catch(() => {});
    vi.setSystemTime(1_000_000 + 30_000 + 60_000);
    await capped.client.getRegistry().catch(() => {});
    expect(capped.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('is fetched again at once after clearCache(), and a success ends the hold', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    let down = true;
    const fetchFn = vi.fn(async () => down
      ? new Response('Service Unavailable', { status: 503 })
      : new Response(JSON.stringify(registry), { status: 200 }));
    const client = new RegistryClient({ registryUrl: 'https://registry.test', channel: 'stable', registryPublicKeys: [], fetch: fetchFn });
    await expect(client.getRegistry()).rejects.toMatchObject({ code: 'REGISTRY_FETCH_FAILED' });
    down = false;
    client.clearCache();
    await expect(client.getRegistry()).resolves.toEqual(registry);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('holds back no read after clearCache() when a fetch from before it fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    let release!: () => void;
    const fetchFn = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => {
        release = () => resolve(new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '60' } }));
      }))
      .mockImplementation(async () => new Response(JSON.stringify(registry), { status: 200 }));
    const client = new RegistryClient({ registryUrl: 'https://registry.test', channel: 'stable', registryPublicKeys: [], fetch: fetchFn });
    const old = client.getRegistry().catch((error: unknown) => error);
    await Promise.resolve();
    client.clearCache();
    release();
    await expect(old).resolves.toMatchObject({ code: 'REGISTRY_FETCH_FAILED' });
    await expect(client.getRegistry()).resolves.toEqual(registry);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not start another background revalidation for 5 s while a cached catalog is served', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { client, fetchFn } = setup();
    await client.getRegistry();
    fetchFn.mockImplementation(async () => new Response('', { status: 500 }) as never);
    await expect(client.getRegistry()).resolves.toEqual(registry);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 3; i++) await expect(client.getRegistry()).resolves.toEqual(registry);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // vi.waitFor moved the fake clock on while the refresh failed.
    vi.setSystemTime(1_000_000 + 6_000);
    await client.getRegistry();
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(3));
  });
});
