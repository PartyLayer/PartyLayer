import { afterEach, expect, it, vi } from 'vitest';
import { BronApiClient } from './api';

const client = () => new BronApiClient({ baseUrl: 'https://bron.example/api', getAccessToken: async () => 'fixture-access-token' });
const approved = { requestId: 'req-1', status: 'approved', signature: 'sig' };
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('keeps polling through a rate limited status read (HTTP 429) and resolves once approved', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429 }))
    .mockResolvedValueOnce(Response.json(approved));
  vi.stubGlobal('fetch', fetcher);
  await expect(client().pollRequestStatus('req-1', 1000, 5)).resolves.toMatchObject({ status: 'approved' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('keeps polling through a server error and an unanswered request', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(Response.json(approved));
  vi.stubGlobal('fetch', fetcher);
  await expect(client().pollRequestStatus('req-1', 1000, 5)).resolves.toMatchObject({ status: 'approved' });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('waits for a numeric Retry-After, capped by the time left', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '3' } }))
    .mockResolvedValue(Response.json(approved));
  vi.stubGlobal('fetch', fetcher);
  const poll = client().pollRequestStatus('req-1', 60000, 100);
  await vi.advanceTimersByTimeAsync(2999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(poll).resolves.toMatchObject({ status: 'approved' });
  expect(fetcher).toHaveBeenCalledTimes(2);

  fetcher.mockReset().mockResolvedValue(new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '120' } }));
  const capped = client().pollRequestStatus('req-1', 5000, 100);
  const outcome = expect(capped).rejects.toThrow('Polling timeout');
  await vi.advanceTimersByTimeAsync(5000);
  await outcome;
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('fails at once on another refusal (HTTP 404), with the status in the message', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(client().pollRequestStatus('req-1', 1000, 5)).rejects.toThrow(/HTTP 404/);
  expect(fetcher).toHaveBeenCalledOnce();
});

it('does not retry a failing token getter or other bug, only an unanswered request', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(approved));
  vi.stubGlobal('fetch', fetcher);
  const getAccessToken = vi.fn(async (): Promise<string> => { throw new TypeError("Cannot read properties of undefined (reading 'token')"); });
  const broken = new BronApiClient({ baseUrl: 'https://bron.example/api', getAccessToken });
  await expect(broken.pollRequestStatus('req-1', 1000, 5)).rejects.toThrow(/Cannot read properties/);
  expect(getAccessToken).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});

it('names the last refused status read when the deadline passes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('Service Unavailable', { status: 503 })));
  await expect(client().pollRequestStatus('req-1', 40, 5)).rejects.toThrow(/Polling timeout; last status read failed: .*HTTP 503/);
});
