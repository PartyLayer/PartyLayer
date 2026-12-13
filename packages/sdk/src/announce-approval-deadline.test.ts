// @vitest-environment jsdom
/**
 * An announced CIP-0103 extension may take longer than 30 s to approve a
 * connect (unlock, then a passkey). The connect must follow the caller's
 * `timeoutMs`, not a fixed channel limit: a channel that gave up first reported
 * a timeout while the extension still showed the approval, and the later
 * approval connected the wallet with no PartyLayer session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@console-wallet/dapp-sdk', () => ({
  consoleWallet: {
    checkExtensionAvailability: async () => ({ status: 'not-installed' }),
    isConnected: async () => ({ isConnected: false }),
  },
}));

import { toWalletId, WalletNotFoundError } from '@partylayer/core';
import { EXTENSION_APPROVAL_TIMEOUT_MS } from '@partylayer/provider';
import { createPartyLayer } from './client';

const ANNOUNCE_ID = 'slow-ext';
const WALLET_ID = toWalletId(`browser:ext:${ANNOUNCE_ID}`);
const ACCOUNT = {
  primary: true, partyId: 'party::slow', status: 'allocated', hint: 'h', publicKey: 'PK', namespace: 'NS',
  networkId: 'canton:devnet', signingProviderId: 'ext',
};
const HANDLERS: Record<string, unknown> = {
  connect: { isConnected: true },
  status: { connection: { isConnected: true }, network: { networkId: 'canton:devnet' } },
  getPrimaryAccount: ACCOUNT,
};

/**
 * A fake extension that answers `connect` only after `connectDelayMs`. Methods
 * in `silent` are never answered (a dead extension).
 */
function installResponder(connectDelayMs: number, silent: ReadonlySet<string> = new Set()) {
  const seen = { connect: false };
  const onRequest = (event: MessageEvent) => {
    if (event.origin !== '' && event.origin !== window.location.origin) return;
    const data = event.data as { type?: string; request?: { id: string; method: string } } | undefined;
    if (!data || data.type !== 'SPLICE_WALLET_REQUEST' || !data.request) return;
    const { id, method } = data.request;
    const reply = () => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id, result: HANDLERS[method] ?? null } },
      origin: window.location.origin, source: window,
    }));
    if (method === 'connect') seen.connect = true;
    if (silent.has(method)) return;
    if (method === 'connect') setTimeout(reply, connectDelayMs);
    else reply();
  };
  window.addEventListener('message', onRequest as EventListener);
  const off = () => window.removeEventListener('message', onRequest as EventListener);
  return Object.assign(off, { seen });
}

function makeClient() {
  const client = createPartyLayer({
    network: 'devnet', app: { name: 'deadline', origin: 'https://deadline.example.com' }, adapters: [],
    discovery: { announceTimeoutMs: 0 },
  });
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ wallets: [] } as never);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockImplementation(async (id: string) => {
    throw new WalletNotFoundError(id);
  });
  return client;
}

describe('announced extension connect deadline', () => {
  let off: (() => void) | undefined;
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { off?.(); off = undefined; vi.useRealTimers(); });

  async function settleAfter(connectDelayMs: number, timeoutMs: number, advanceMs: number) {
    const responder = installResponder(connectDelayMs);
    off = responder;
    const client = makeClient();
    window.dispatchEvent(new CustomEvent('canton:announceProvider', {
      detail: { id: ANNOUNCE_ID, name: 'Slow Extension', target: ANNOUNCE_ID },
    }));
    await client.listWallets({ includeExperimental: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let outcome: unknown = 'pending';
    client.connect({ walletId: WALLET_ID, timeoutMs }).then(
      (session) => { outcome = { partyId: String(session.partyId) }; },
      (error: { code?: string; message?: string }) => { outcome = { code: error.code, message: error.message }; },
    );
    // The connect path loads code lazily, which takes real time, not fake time:
    // start the clock only once the request has reached the extension, and let
    // the steps after the approval finish in real time.
    await vi.waitFor(() => expect(responder.seen.connect).toBe(true), { timeout: 5_000 });
    for (let elapsed = 0; elapsed < advanceMs && outcome === 'pending'; elapsed += 1_000) {
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await vi.waitFor(() => expect(outcome).not.toBe('pending'), { timeout: 5_000 });
    return { client, outcome };
  }

  it('waits for an approval given after 35 s when the caller allows 300 s', async () => {
    const { client, outcome } = await settleAfter(35_000, 300_000, 40_000);
    expect(outcome).toEqual({ partyId: 'party::slow' });
    expect((await client.getActiveSession())?.partyId).toBe('party::slow');
    client.destroy();
  });

  it("ends at the caller's deadline and names it", async () => {
    const { client, outcome } = await settleAfter(60_000, 45_000, 50_000);
    expect(outcome).toMatchObject({ code: 'TIMEOUT', message: expect.stringContaining('45000ms') });
    client.destroy();
  });
});

/**
 * Submits and signs over an extension take no caller deadline. A dead extension
 * (service worker restarted, extension disabled mid-request) never answers; the
 * submit must still settle, and as outcome unknown, never as failed.
 */
describe('announced extension submit that is never answered', () => {
  let off: (() => void) | undefined;
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { off?.(); off = undefined; vi.useRealTimers(); });

  async function pendingSubmit() {
    off = installResponder(0, new Set(['prepareExecute', 'prepareExecuteAndWait']));
    const client = makeClient();
    window.dispatchEvent(new CustomEvent('canton:announceProvider', {
      detail: { id: ANNOUNCE_ID, name: 'Slow Extension', target: ANNOUNCE_ID },
    }));
    await client.listWallets({ includeExperimental: true });
    await client.connect({ walletId: WALLET_ID });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const statuses: string[] = [];
    client.on('tx:status', (event) => { statuses.push((event as { status: string }).status); });
    let outcome: unknown = 'pending';
    client.submitTransaction({ signedTx: { commandId: 'cmd-dead-ext', commands: [] } }).then(
      () => { outcome = 'resolved'; },
      (error: { code?: string }) => { outcome = { code: error.code }; },
    );
    await vi.advanceTimersByTimeAsync(0);
    return { client, statuses, outcome: () => outcome };
  }

  it('settles as SUBMISSION_OUTCOME_UNKNOWN at the approval ceiling', async () => {
    const { client, statuses, outcome } = await pendingSubmit();
    await vi.advanceTimersByTimeAsync(EXTENSION_APPROVAL_TIMEOUT_MS - 1_000);
    expect(outcome()).toBe('pending');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(outcome()).toEqual({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(statuses).not.toContain('failed');
    client.destroy();
  });

  it('settles as SUBMISSION_OUTCOME_UNKNOWN when the app disconnects meanwhile', async () => {
    const { client, statuses, outcome } = await pendingSubmit();
    // jsdom delivers postMessage on a timer, so drive the clock while it runs.
    const disconnected = client.disconnect();
    await vi.advanceTimersByTimeAsync(10);
    await disconnected;
    expect(outcome()).toEqual({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
    expect(statuses).not.toContain('failed');
    client.destroy();
  });
});
