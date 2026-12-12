import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupanovaHostedAdapter } from './hosted-supanova';

const devnet = 'https://connect-devnet.supanova.app';
const mainnet = 'https://connect.supanova.app';
const projectId = `prj_${'1'.repeat(32)}`;

afterEach(() => vi.unstubAllGlobals());

describe('Supanova default hosted provider', () => {
  it('uses the official network and optional project routes with no consumer SDK setup', async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const call = JSON.parse(String(init.body));
      return Response.json({ jsonrpc: '2.0', id: call.id, result: { isConnected: false } });
    });
    vi.stubGlobal('fetch', fetch);
    const generic = createSupanovaHostedAdapter('devnet').create(devnet);
    const registered = createSupanovaHostedAdapter('mainnet', projectId).create(mainnet);
    expect(generic.provider()).toBe(createSupanovaHostedAdapter('devnet').create(devnet).provider());
    expect(registered.provider()).not.toBe(generic.provider());
    await generic.provider().request({ method: 'isConnected' });
    await registered.provider().request({ method: 'isConnected' });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${devnet}/v1/rpc`, `${mainnet}/v1/rpc/${projectId}`]);
    await expect(generic.restore?.()).resolves.toBeNull();
    await expect(registered.provider().request({ method: 'supa_requestAllowance', params: {} }))
      .rejects.toMatchObject({ code: 4200 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('refuses other origins, swapped networks, unsupported networks and malformed project IDs', () => {
    const factory = createSupanovaHostedAdapter('devnet');
    for (const host of [mainnet, 'https://connect-devnet.supanova.app.example.org', `${devnet}/extra`]) {
      expect(() => factory.create(host)).toThrow(/gateway does not match/);
    }
    expect(() => createSupanovaHostedAdapter('testnet')).toThrow(/Devnet and Mainnet/);
    expect(() => createSupanovaHostedAdapter('devnet', '../project')).toThrow(/Invalid Supanova project ID/);
  });
});
