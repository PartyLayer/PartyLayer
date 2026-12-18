import { describe, expect, it, vi } from 'vitest';
import { PopupBlockedError, SubmissionOutcomeUnknownError, TransportError } from '@partylayer/core';
import { createProviderBridge, type BridgeableClient } from '../bridge';

const session = { sessionId: 'session', walletId: 'wallet', partyId: 'alice', network: 'devnet',
  capabilitiesSnapshot: ['connect', 'submitTransaction'] };
const params = { commandId: 'requested-command', commands: [{ CreateCommand: {} }] };

function setup(overrides: Partial<BridgeableClient> = {}) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const client: BridgeableClient = {
    connect: vi.fn(async () => session), disconnect: vi.fn(async () => {}),
    getActiveSession: vi.fn(async () => session), signMessage: vi.fn(async () => ({ signature: 'signature' })),
    signTransaction: vi.fn(async () => ({ signedTx: { encoded: 'signed' }, partyId: 'alice' })),
    submitTransaction: vi.fn(async () => ({ commandId: params.commandId })),
    getRegistryStatus: () => null,
    on: vi.fn((name, handler) => { handlers[name] = handler; return () => {}; }), ...overrides,
  };
  const provider = createProviderBridge(client);
  const events: Array<{ status: string; commandId: string; payload?: unknown }> = [];
  const statuses: unknown[] = [];
  provider.on('txChanged', (event: unknown) => events.push(event as typeof events[number]));
  provider.on('statusChanged', (event: unknown) => statuses.push(event));
  return { client, provider, events, statuses, fire: (name: string, event: unknown) => handlers[name](event) };
}

describe('bridge prepareExecuteAndWait', () => {
  it('returns the executed transaction when the receipt carries a ledger update id', async () => {
    const { client, provider } = setup({
      submitTransaction: vi.fn(async () => ({
        commandId: params.commandId, updateId: '1220abcdef', completionOffset: 42, transactionHash: '1220abcdef',
      })),
    });
    await expect(provider.request({ method: 'prepareExecuteAndWait', params })).resolves.toEqual({
      tx: { status: 'executed', commandId: params.commandId, payload: { updateId: '1220abcdef', completionOffset: 42 } },
    });
    expect(client.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    { commandId: params.commandId },
    { commandId: params.commandId, updateId: params.commandId },
    { commandId: params.commandId, updateId: '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f' },
  ])('reports an unknown outcome, never a failure or a second submit, without a real update id: %j', async (receipt) => {
    const { client, provider, events } = setup({ submitTransaction: vi.fn(async () => receipt) });
    await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toMatchObject({
      data: { originalCode: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: params.commandId } },
    });
    expect(client.submitTransaction).toHaveBeenCalledTimes(1);
    expect(events.map((event) => event.status)).toEqual(['pending']);
  });

  it('passes an unknown submission outcome through unchanged and emits no failure', async () => {
    const unknown = new SubmissionOutcomeUnknownError('Lost response', { walletId: 'loop', commandId: params.commandId });
    const { client, provider, events } = setup({ submitTransaction: vi.fn(async () => { throw unknown; }) });
    await expect(provider.request({ method: 'prepareExecute', params })).rejects.toMatchObject({
      data: { originalCode: 'SUBMISSION_OUTCOME_UNKNOWN' },
    });
    expect(client.submitTransaction).toHaveBeenCalledTimes(1);
    expect(events.map((event) => event.status)).toEqual(['pending']);
  });

  it('treats a prepare-stage error that submitted nothing as a definite failure', async () => {
    const prepare = new TransportError('Prepare rejected', undefined, { stage: 'prepare', submitted: false, commandId: params.commandId });
    const { provider, events } = setup({ submitTransaction: vi.fn(async () => { throw prepare; }) });
    await expect(provider.request({ method: 'prepareExecuteAndWait', params })).rejects.toBeTruthy();
    expect(events.map((event) => event.status)).toEqual(['pending', 'failed']);
  });

  it('passes a blocked approval window through as POPUP_BLOCKED, not a rejection', async () => {
    const { provider } = setup({
      getActiveSession: vi.fn(async () => null),
      connect: vi.fn(async () => { throw new PopupBlockedError('connect', { walletId: 'vala' }); }),
    });
    await expect(provider.request({ method: 'connect' })).rejects.toMatchObject({
      code: -32002, data: { originalCode: 'POPUP_BLOCKED' },
    });
  });
});

describe('bridge events', () => {
  it('maps session:expired to a disconnected status', () => {
    const { statuses, fire } = setup();
    fire('session:expired', { type: 'session:expired', sessionId: 'session' });
    expect(statuses).toEqual([expect.objectContaining({
      connection: { isConnected: false, isNetworkConnected: false, reason: 'Unauthenticated', networkReason: 'Unauthenticated' },
    })]);
  });

  it('reports one failure under the bridge command id when the wallet names another command', async () => {
    let fireEvent: (name: string, event: unknown) => void = () => {};
    const submit = vi.fn(async (_params: unknown, options?: { requestCommandId?: string }) => {
      // The client reports the failure for the wallet's command id before throwing.
      fireEvent('tx:status', { type: 'tx:status', sessionId: 'session', status: 'failed',
        requestCommandId: options?.requestCommandId,
        raw: { commandId: 'wallet-command', status: 'failed' } });
      throw new TransportError('Command failed', undefined, { transactionStatus: 'failed', commandId: 'wallet-command' });
    });
    const bridge = setup({
      getActiveSession: vi.fn(async () => ({ ...session, capabilitiesSnapshot: ['signTransaction', 'submitTransaction'] })),
      submitTransaction: submit as BridgeableClient['submitTransaction'],
    });
    fireEvent = bridge.fire;
    await expect(bridge.provider.request({ method: 'prepareExecute', params })).rejects.toThrow('Command failed');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(bridge.events).toEqual([
      { status: 'pending', commandId: params.commandId },
      { status: 'failed', commandId: params.commandId },
    ]);
  });

  // Console and Cantor8 report the raw CIP-0103 `executed` themselves, and the
  // receipt then reports it again.
  const walletExecuted = (requestCommandId?: string) => ({
    type: 'tx:status', sessionId: 'session', status: 'committed', requestCommandId,
    commandId: params.commandId, updateId: '1220feed', txId: '1220feed',
    raw: { commandId: params.commandId, status: 'executed', payload: { updateId: '1220feed', completionOffset: 7 } },
  });
  const executedReceipt = {
    commandId: params.commandId, updateId: '1220feed', completionOffset: 7, transactionHash: '1220feed',
  };

  it('reports executed once when the wallet reports it before the receipt returns', async () => {
    let fireEvent: (name: string, event: unknown) => void = () => {};
    const submit = vi.fn(async (_params: unknown, options?: { requestCommandId?: string }) => {
      fireEvent('tx:status', walletExecuted(options?.requestCommandId));
      return executedReceipt;
    });
    const bridge = setup({ submitTransaction: submit as BridgeableClient['submitTransaction'] });
    fireEvent = bridge.fire;
    await bridge.provider.request({ method: 'prepareExecute', params });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(bridge.events.map((event) => event.status)).toEqual(['pending', 'executed']);
  });

  it('reports executed once when the wallet reports it after the receipt returns', async () => {
    const bridge = setup({ submitTransaction: vi.fn(async () => executedReceipt) });
    await bridge.provider.request({ method: 'prepareExecute', params });
    bridge.fire('tx:status', walletExecuted());
    bridge.fire('tx:status', { ...walletExecuted(), status: 'pending', raw: { commandId: params.commandId, status: 'pending' } });
    expect(bridge.events.map((event) => event.status)).toEqual(['pending', 'executed']);
  });

  it('reports a later submission that reuses a command id afresh', async () => {
    const bridge = setup({ submitTransaction: vi.fn(async () => executedReceipt) });
    await bridge.provider.request({ method: 'prepareExecute', params });
    await bridge.provider.request({ method: 'prepareExecute', params });
    expect(bridge.events.map((event) => event.status)).toEqual(['pending', 'executed', 'pending', 'executed']);
  });

  it('reports executed once for wallet events outside a bridge submission', () => {
    const bridge = setup();
    bridge.fire('tx:status', walletExecuted());
    bridge.fire('tx:status', walletExecuted());
    expect(bridge.events.map((event) => event.status)).toEqual(['executed']);
  });
});
