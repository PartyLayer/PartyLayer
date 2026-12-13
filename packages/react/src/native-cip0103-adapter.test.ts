/**
 * The public NativeCIP0103Adapter connects with the SDK's generic CIP-0103
 * rules: no invented "unknown" party, an explicit refusal is refused, and the
 * wallet's own network is reported so the client can detect a mismatch.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AdapterContext, CIP0103Provider } from '@partylayer/sdk';
import { NativeCIP0103Adapter } from './native-cip0103-adapter';

function provider(answers: Record<string, unknown | (() => unknown)>): CIP0103Provider {
  const p: CIP0103Provider = {
    request: vi.fn(async ({ method }: { method: string }) => {
      const answer = answers[method];
      if (typeof answer === 'function') return (answer as () => unknown)();
      if (answer === undefined) throw Object.assign(new Error(`${method} not supported`), { code: -32601 });
      return answer;
    }) as CIP0103Provider['request'],
    on: () => p, removeListener: () => p, emit: () => false,
  };
  return p;
}
const ctx = { network: 'devnet', appName: 'test', origin: 'https://dapp.test',
  logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } } as unknown as AdapterContext;

describe('NativeCIP0103Adapter.connect', () => {
  it('refuses a wallet that returns no primary party instead of connecting party "unknown"', async () => {
    const adapter = new NativeCIP0103Adapter('x', 'X', provider({
      connect: { isConnected: true }, getPrimaryAccount: () => { throw new Error('nope'); },
      status: { connection: { isConnected: true }, session: { userId: '' } },
    }));
    await expect(adapter.connect(ctx)).rejects.toBeTruthy();
  });

  it('reports the wallet network so the client can see a mismatch', async () => {
    const adapter = new NativeCIP0103Adapter('x', 'X', provider({
      connect: { isConnected: true },
      getPrimaryAccount: { partyId: 'party::a', networkId: 'canton:da-mainnet', primary: true },
      status: { connection: { isConnected: true }, network: { networkId: 'canton:da-mainnet' } },
    }));
    const result = await adapter.connect(ctx);
    expect(String(result.partyId)).toBe('party::a');
    expect(String(result.session.network)).toBe('canton:da-mainnet');
  });
});
