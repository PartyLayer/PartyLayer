import { describe, expect, it } from 'vitest';
import type { CIP0103Provider } from '@partylayer/core';
import { runCIP0103ConformanceTests } from './cip0103-tests';

describe('mandatory method evidence', () => {
  it.each([4200, -32601, 4900])('distinguishes unsupported mandatory methods from a disconnected supported method: %j', async code => {
    const provider = {
      request: async ({ method }: { method: string }) => {
        if (method === 'getPrimaryAccount') throw Object.assign(new Error('Controlled provider response'), { code });
        if (method === 'connect') return { isConnected: true };
        if (method === '__cip0103_conformance_nonexistent__') throw Object.assign(new Error('Unsupported'), { code: 4200 });
        return undefined;
      },
      on: () => provider, removeListener: () => provider, emit: () => false,
    } as unknown as CIP0103Provider;
    const report = await runCIP0103ConformanceTests(provider);
    const method = report.results.find(result => result.name === 'Method "getPrimaryAccount" is handled');
    expect(method?.passed).toBe(code === 4900);
  });
});

/** A provider answering exactly as openrpc-dapp-api.json 0.5.0 defines. */
function specProvider(overrides: Record<string, (params?: unknown) => unknown> = {}) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((listener) => listener(payload));
  let connected = false;
  const account = {
    primary: true, partyId: 'alice::1220ab', status: 'allocated', hint: 'alice', publicKey: 'cGs=',
    namespace: '1220ab', networkId: 'canton:da-devnet', signingProviderId: 'participant',
  };
  const connection = () => (connected ? { isConnected: true, isNetworkConnected: true }
    : { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated' });
  const status = () => ({ provider: { id: 'spec', providerType: 'browser' }, connection: connection() });
  const methods: Record<string, (params?: unknown) => unknown> = {
    connect: () => { connected = true; emit('statusChanged', status()); return connection(); },
    disconnect: () => { connected = false; emit('statusChanged', status()); return null; },
    isConnected: () => connection(),
    status,
    getActiveNetwork: () => ({ networkId: 'canton:da-devnet' }),
    listAccounts: () => [account],
    getPrimaryAccount: () => account,
    signMessage: (params) => ({ signature: `sig:${(params as { message: string }).message}` }),
    ledgerApi: () => ({ offset: 1 }),
    prepareExecute: (params) => {
      const p = params as { commands?: unknown; commandId?: string };
      if (!Array.isArray(p?.commands)) throw Object.assign(new Error('Invalid params'), { code: -32602 });
      const commandId = p.commandId ?? 'cmd';
      emit('txChanged', { status: 'pending', commandId });
      emit('txChanged', { status: 'executed', commandId, payload: { updateId: '1220cd', completionOffset: 7 } });
      return null;
    },
    ...overrides,
  };
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      const handler = methods[method];
      if (!handler) throw Object.assign(new Error('Method not found'), { code: -32601 });
      const needsSession = !['connect', 'disconnect', 'isConnected', 'status'].includes(method);
      if (needsSession && !connected) throw Object.assign(new Error('Unauthorized'), { code: 4100 });
      return handler(params);
    },
    on: (event: string, listener: (...args: unknown[]) => void) => { (listeners.get(event) ?? listeners.set(event, new Set()).get(event)!).add(listener); return provider; },
    removeListener: (event: string, listener: (...args: unknown[]) => void) => { listeners.get(event)?.delete(listener); return provider; },
    emit: () => false,
    emitEvent: emit,
  };
  return provider as unknown as CIP0103Provider;
}

const COMMAND = { commands: [{ CreateCommand: { templateId: '#p:M:T', createArguments: {} } }], commandId: 'conf-1' };

describe('OpenRPC conformance', () => {
  it('scores a spec-exact provider at 100%, with the lifecycle run', async () => {
    const report = await runCIP0103ConformanceTests(specProvider(), { prepareExecuteParams: COMMAND });
    expect(report.results.filter((r) => !r.passed && !r.skipped)).toEqual([]);
    expect(report.skipped).toBe(0);
    expect(report.openRpcVersion).toBe('0.5.0');
  });

  it('skips the lifecycle, without failing or passing it, when no command is given', async () => {
    const report = await runCIP0103ConformanceTests(specProvider());
    expect(report.failed).toBe(0);
    expect(report.skipped).toBe(1);
    expect(report.results.find((r) => r.skipped)?.category).toBe('lifecycle');
  });

  it('does not require a signed txChanged', async () => {
    const report = await runCIP0103ConformanceTests(specProvider(), { prepareExecuteParams: COMMAND });
    expect(report.results.some((r) => /signed/.test(r.name) && !r.passed)).toBe(false);
  });

  it.each([
    ['a bare-string signature', { signMessage: () => 'sig' }, 'signMessage result matches the OpenRPC schema'],
    ['a ConnectResult without isNetworkConnected', { isConnected: () => ({ isConnected: true }) }, 'isConnected result matches the OpenRPC schema'],
    ['an account outside the Wallet schema', { getPrimaryAccount: () => ({ partyId: 'alice::1220ab', primary: true }) }, 'getPrimaryAccount result matches the OpenRPC schema'],
    ['an undefined disconnect result', { disconnect: () => undefined }, 'disconnect returns null'],
  ])('fails %s, as the earlier PartyLayer bridge answered', async (_label, override, failing) => {
    const report = await runCIP0103ConformanceTests(specProvider(override), { prepareExecuteParams: COMMAND });
    expect(report.results.find((r) => r.name === failing)?.passed).toBe(false);
  });

  it('fails an event payload outside its schema', async () => {
    let emitEvent: (event: string, payload: unknown) => void = () => {};
    const provider = specProvider({
      getActiveNetwork: () => {
        // A ConnectResult where CIP-0103 defines a StatusEvent.
        emitEvent('connected', { isConnected: true });
        return { networkId: 'canton:da-devnet' };
      },
    });
    emitEvent = (provider as unknown as { emitEvent: typeof emitEvent }).emitEvent;
    const report = await runCIP0103ConformanceTests(provider, { prepareExecuteParams: COMMAND });
    expect(report.results.find((r) => r.name === 'connected event payload matches the OpenRPC schema')?.passed).toBe(false);
  });
});
