// @vitest-environment jsdom
/**
 * CIP-0103 reference parity (gate:cip0103-parity).
 *
 * Drives the SAME spec-exact wallet (./spec-wallet) through the reference
 * `@canton-network/dapp-sdk` (pinned in this package) and through PartyLayer
 * (`client.asProvider()`), case by case, and requires:
 *   1. every result and event either SDK reports validates against the
 *      vendored OpenRPC definition (ajv);
 *   2. results, error codes and events are identical, except for the
 *      differences listed in ../intended-differences.json, each with a reason.
 *      An unlisted difference fails, and so does a listed one that no longer
 *      occurs, so the list stays exact;
 *   3. PartyLayer's client API reports the same outcomes in its own shapes;
 *   4. the conformance runner scores 100% against the spec wallet and against
 *      `asProvider()`.
 *
 * Error messages are not compared: CIP-0103 makes them human-readable text,
 * not something to parse. Codes are.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Official from '@canton-network/dapp-sdk';
import { createPartyLayer, type PartyLayerClient } from '@partylayer/sdk';
import type { StorageAdapter } from '@partylayer/core';
import { runCIP0103ConformanceTests } from '@partylayer/conformance-runner/dist/cip0103-tests.js';
import { announceMockWallet } from '@partylayer/testing';
import { COMMAND, PARTY, PARTY_2, SpecWallet, updateIdFor } from './spec-wallet';
import { resultErrors } from './openrpc';

type Observation = { result?: unknown; code?: number; thrown?: boolean };
type Events = Record<string, unknown[]>;
interface CaseRecord { official: Observation | Events; partylayer: Observation | Events }

const ALLOWED: Array<{ case: string; reason: string }> = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'intended-differences.json'), 'utf8'),
).differences;
const records = new Map<string, CaseRecord>();
const schemaFailures: string[] = [];
const EVENTS = ['statusChanged', 'accountsChanged', 'txChanged', 'connected', 'messageSignature'] as const;

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const newEvents = (): Events => Object.fromEntries(EVENTS.map((name) => [name, []]));
const drain = (events: Events): Events => {
  const copy = clone(events);
  for (const name of EVENTS) events[name].length = 0;
  return copy;
};

function memStorage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    async get(key) { return values.get(key) ?? null; },
    async set(key, value) { values.set(key, value); },
    async remove(key) { values.delete(key); },
    async clear() { values.clear(); },
  };
}

/** Run one call; record what it answered and check the answer against its OpenRPC schema. */
async function observe(sdk: string, schema: string | null, call: () => Promise<unknown>): Promise<Observation> {
  try {
    const result = await call();
    if (schema) for (const error of resultErrors(schema, result)) schemaFailures.push(`${sdk} ${error}`);
    return { result: clone(result) };
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    if (typeof code !== 'number') schemaFailures.push(`${sdk} ${schema ?? 'call'}: threw without a numeric code: ${String(error)}`);
    return { thrown: true, code: code as number };
  }
}

function checkEvents(sdk: string, events: Events): void {
  for (const name of EVENTS) for (const payload of events[name]) {
    for (const error of resultErrors(name === 'connected' || name === 'statusChanged' ? name : name, payload)) {
      schemaFailures.push(`${sdk} event ${error}`);
    }
  }
}

function record(name: string, official: Observation | Events, partylayer: Observation | Events): void {
  records.set(name, { official, partylayer });
}

let wallet: SpecWallet | null = null;
afterEach(() => {
  wallet?.uninstall();
  wallet = null;
  localStorage.clear();
});

async function officialSession(w: SpecWallet) {
  const sdk = new Official.DappSDK({
    walletPicker: async (entries: Array<{ providerId: string; name: string; type: string }>) => {
      const entry = entries.find((e) => e.providerId === `browser:ext:${w.id}`);
      if (!entry) throw new Error(`The reference SDK did not list the spec wallet: ${JSON.stringify(entries.map((e) => e.providerId))}`);
      return { providerId: entry.providerId, name: entry.name, type: entry.type };
    },
  });
  const events = newEvents();
  sdk.onStatusChanged((e: unknown) => events.statusChanged.push(clone(e)));
  sdk.onAccountsChanged((e: unknown) => events.accountsChanged.push(clone(e)));
  sdk.onTxChanged((e: unknown) => events.txChanged.push(clone(e)));
  sdk.onConnected((e: unknown) => events.connected.push(clone(e)));
  sdk.onMessageSignature((e: unknown) => events.messageSignature.push(clone(e)));
  const connect = () => sdk.connect({ defaultAdapters: [], enableSuggestedWallets: false });
  const request = (method: string, params?: unknown) => {
    const provider = sdk.getConnectedProvider();
    if (!provider) return Promise.reject(Object.assign(new Error('Not connected'), { code: 4100 }));
    // Any method name, unknown ones included: the reference provider's typed
    // `request` lists only the methods it defines.
    const untyped = provider as unknown as { request: (args: { method: string; params?: unknown }) => Promise<unknown> };
    return untyped.request(params === undefined ? { method } : { method, params });
  };
  return { sdk, events, connect, request };
}

async function partylayerSession() {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'cip0103-parity', origin: window.location.origin },
    discovery: { announceTimeoutMs: 300 },
    storage: memStorage(),
  }) as PartyLayerClient & { registryClient: { getRegistry: () => Promise<unknown> } };
  vi.spyOn(client.registryClient, 'getRegistry').mockResolvedValue({ version: '1.0.0', metadata: { channel: 'stable' }, wallets: [] });
  const provider = client.asProvider();
  const events = newEvents();
  for (const name of EVENTS) provider.on(name, (...args: unknown[]) => events[name].push(clone(args[0])));
  const connect = async (walletId: string) => {
    await client.listWallets({ includeExperimental: true });
    return client.connect({ walletId: walletId as never });
  };
  const request = (method: string, params?: unknown) => provider.request(params === undefined ? { method } : { method, params: params as Record<string, unknown> });
  return { client, provider, events, connect, request };
}

describe('CIP-0103 reference parity', () => {
  it('drives the spec wallet through the reference dApp SDK and through PartyLayer', async () => {
    // ── Reference dApp SDK ────────────────────────────────────────────────
    let w = (wallet = new SpecWallet().install());
    const off = await officialSession(w);
    const o: Record<string, Observation | Events> = {};
    o['before.status'] = await observe('official', 'status', () => off.sdk.status());
    o['before.isConnected'] = await observe('official', 'isConnected', () => off.sdk.isConnected());
    o['before.listAccounts'] = await observe('official', 'listAccounts', () => off.sdk.listAccounts());
    o['before.getPrimaryAccount'] = await observe('official', 'getPrimaryAccount', () => off.request('getPrimaryAccount'));
    o['before.getActiveNetwork'] = await observe('official', 'getActiveNetwork', () => off.request('getActiveNetwork'));
    o['connect'] = await observe('official', 'connect', () => off.connect());
    expect(w.readyMessages.length, 'the reference SDK checks the extension with EXT_READY').toBeGreaterThan(0);
    await settle();
    o['connect.events'] = drain(off.events);
    o['status'] = await observe('official', 'status', () => off.sdk.status());
    o['isConnected'] = await observe('official', 'isConnected', () => off.sdk.isConnected());
    o['listAccounts'] = await observe('official', 'listAccounts', () => off.sdk.listAccounts());
    o['getPrimaryAccount'] = await observe('official', 'getPrimaryAccount', () => off.request('getPrimaryAccount'));
    o['getActiveNetwork'] = await observe('official', 'getActiveNetwork', () => off.request('getActiveNetwork'));
    o['signMessage'] = await observe('official', 'signMessage', () => off.sdk.signMessage({ message: 'hello canton' }));
    o['ledgerApi'] = await observe('official', 'ledgerApi', () => off.sdk.ledgerApi({ requestMethod: 'get', resource: '/v2/state/ledger-end' }));
    o['ledgerApi.invalid'] = await observe('official', null, () => off.sdk.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' } as never));
    o['unknownMethod'] = await observe('official', null, () => off.request('fooBar'));
    await settle();
    drain(off.events);
    o['prepareExecute'] = await observe('official', 'prepareExecute', () => off.sdk.prepareExecute({ commands: [COMMAND], commandId: 'cmd-pe' }));
    await settle();
    o['prepareExecute.events'] = drain(off.events);
    o['prepareExecuteAndWait'] = await observe('official', 'prepareExecuteAndWait', () => off.sdk.prepareExecuteAndWait({ commands: [COMMAND], commandId: 'cmd-peaw' }));
    await settle();
    o['prepareExecuteAndWait.events'] = drain(off.events);
    w.sign = 'userRejects';
    o['signMessage.userRejects'] = await observe('official', null, () => off.sdk.signMessage({ message: 'no' }));
    w.sign = 'ledgerRejects';
    o['signMessage.providerRejects'] = await observe('official', null, () => off.sdk.signMessage({ message: 'no' }));
    w.sign = 'ok';
    w.execute = 'userRejects';
    o['prepareExecuteAndWait.userRejects'] = await observe('official', null, () => off.sdk.prepareExecuteAndWait({ commands: [COMMAND], commandId: 'cmd-user' }));
    w.execute = 'ledgerRejects';
    o['prepareExecuteAndWait.ledgerRejects'] = await observe('official', null, () => off.sdk.prepareExecuteAndWait({ commands: [COMMAND], commandId: 'cmd-ledger' }));
    w.execute = 'ok';
    await settle();
    o['failures.events'] = drain(off.events);
    w.switchAccount();
    await settle();
    o['accountSwitch.events'] = drain(off.events);
    o['disconnect'] = await observe('official', 'disconnect', () => off.sdk.disconnect());
    await settle();
    o['disconnect.events'] = drain(off.events);
    o['after.listAccounts'] = await observe('official', 'listAccounts', () => off.sdk.listAccounts());
    o['after.hint'] = { result: localStorage.getItem('splice_discovery_client_session') };
    w.uninstall();

    w = (wallet = new SpecWallet().install());
    const off2 = await officialSession(w);
    await off2.connect();
    await settle();
    drain(off2.events);
    w.walletSideDisconnect();
    await settle(150);
    o['walletSideDisconnect.events'] = drain(off2.events);
    o['walletSideDisconnect.listAccounts'] = await observe('official', 'listAccounts', () => off2.sdk.listAccounts());
    w.uninstall();
    localStorage.clear();

    // ── PartyLayer ────────────────────────────────────────────────────────
    w = (wallet = new SpecWallet().install());
    const pl = await partylayerSession();
    const p: Record<string, Observation | Events> = {};
    p['before.status'] = await observe('partylayer', 'status', () => pl.request('status'));
    p['before.isConnected'] = await observe('partylayer', 'isConnected', () => pl.request('isConnected'));
    p['before.listAccounts'] = await observe('partylayer', 'listAccounts', () => pl.request('listAccounts'));
    p['before.getPrimaryAccount'] = await observe('partylayer', 'getPrimaryAccount', () => pl.request('getPrimaryAccount'));
    p['before.getActiveNetwork'] = await observe('partylayer', 'getActiveNetwork', () => pl.request('getActiveNetwork'));
    await pl.client.listWallets({ includeExperimental: true });
    p['connect'] = await observe('partylayer', 'connect', () => pl.request('connect', { walletId: `browser:ext:${w.id}` }));
    await settle();
    p['connect.events'] = drain(pl.events);
    p['status'] = await observe('partylayer', 'status', () => pl.request('status'));
    p['isConnected'] = await observe('partylayer', 'isConnected', () => pl.request('isConnected'));
    p['listAccounts'] = await observe('partylayer', 'listAccounts', () => pl.request('listAccounts'));
    p['getPrimaryAccount'] = await observe('partylayer', 'getPrimaryAccount', () => pl.request('getPrimaryAccount'));
    p['getActiveNetwork'] = await observe('partylayer', 'getActiveNetwork', () => pl.request('getActiveNetwork'));
    p['signMessage'] = await observe('partylayer', 'signMessage', () => pl.request('signMessage', { message: 'hello canton' }));
    p['ledgerApi'] = await observe('partylayer', 'ledgerApi', () => pl.request('ledgerApi', { requestMethod: 'get', resource: '/v2/state/ledger-end' }));
    p['ledgerApi.invalid'] = await observe('partylayer', null, () => pl.request('ledgerApi', { requestMethod: 'GET', resource: '/v2/state/ledger-end' }));
    p['unknownMethod'] = await observe('partylayer', null, () => pl.request('fooBar'));
    // A second connect while connected: answered, with no second login.
    const before = w.received.length;
    p['reconnect'] = await observe('partylayer', 'connect', () => pl.request('connect'));
    expect(w.received.slice(before).map((r) => r.method)).not.toContain('connect');
    await settle();
    drain(pl.events);
    p['prepareExecute'] = await observe('partylayer', 'prepareExecute', () => pl.request('prepareExecute', { commands: [COMMAND], commandId: 'cmd-pe' }));
    await settle();
    p['prepareExecute.events'] = drain(pl.events);
    p['prepareExecuteAndWait'] = await observe('partylayer', 'prepareExecuteAndWait', () => pl.request('prepareExecuteAndWait', { commands: [COMMAND], commandId: 'cmd-peaw' }));
    await settle();
    p['prepareExecuteAndWait.events'] = drain(pl.events);
    w.sign = 'userRejects';
    p['signMessage.userRejects'] = await observe('partylayer', null, () => pl.request('signMessage', { message: 'no' }));
    w.sign = 'ledgerRejects';
    p['signMessage.providerRejects'] = await observe('partylayer', null, () => pl.request('signMessage', { message: 'no' }));
    w.sign = 'ok';
    w.execute = 'userRejects';
    p['prepareExecuteAndWait.userRejects'] = await observe('partylayer', null, () => pl.request('prepareExecuteAndWait', { commands: [COMMAND], commandId: 'cmd-user' }));
    w.execute = 'ledgerRejects';
    p['prepareExecuteAndWait.ledgerRejects'] = await observe('partylayer', null, () => pl.request('prepareExecuteAndWait', { commands: [COMMAND], commandId: 'cmd-ledger' }));
    w.execute = 'ok';
    await settle();
    p['failures.events'] = drain(pl.events);
    w.switchAccount();
    await settle(200);
    p['accountSwitch.events'] = drain(pl.events);
    expect((await pl.client.getActiveSession())?.partyId, 'the session follows the wallet\'s new primary account').toBe(PARTY_2);
    p['disconnect'] = await observe('partylayer', 'disconnect', () => pl.request('disconnect'));
    await settle();
    p['disconnect.events'] = drain(pl.events);
    p['after.listAccounts'] = await observe('partylayer', 'listAccounts', () => pl.request('listAccounts'));
    p['after.hint'] = { result: localStorage.getItem('splice_discovery_client_session') };
    pl.client.destroy();
    w.uninstall();

    w = (wallet = new SpecWallet().install());
    const pl2 = await partylayerSession();
    await pl2.connect(`browser:ext:${w.id}`);
    await settle();
    drain(pl2.events);
    w.walletSideDisconnect();
    await settle(200);
    p['walletSideDisconnect.events'] = drain(pl2.events);
    p['walletSideDisconnect.listAccounts'] = await observe('partylayer', 'listAccounts', () => pl2.request('listAccounts'));
    expect(await pl2.client.getActiveSession()).toBeNull();
    pl2.client.destroy();

    for (const [name, value] of Object.entries(o)) {
      if (name.endsWith('.events')) {
        checkEvents('official', value as Events);
        checkEvents('partylayer', p[name] as Events);
      }
      record(name, value, p[name]);
    }
  }, 60_000);

  it('reports the same outcomes through the PartyLayer client API', async () => {
    const w = (wallet = new SpecWallet().install());
    const pl = await partylayerSession();
    const statuses: Array<{ status: string; commandId?: string; updateId?: string }> = [];
    pl.client.on('tx:status', (event: { status: string; commandId?: string; updateId?: string }) => {
      statuses.push({ status: event.status, ...(event.commandId ? { commandId: event.commandId } : {}), ...(event.updateId ? { updateId: event.updateId } : {}) });
    });
    const session = await pl.connect(`browser:ext:${w.id}`);
    expect(session).toMatchObject({ partyId: PARTY, network: 'canton:da-devnet' });
    await expect(pl.client.signMessage({ message: 'hello canton' })).resolves.toMatchObject({ signature: 'sig:hello canton', partyId: PARTY });
    await expect(pl.client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' })).resolves.toEqual({ response: JSON.stringify({ offset: 42 }) });
    const receipt = await pl.client.submitTransaction({ signedTx: { commands: [COMMAND], commandId: 'cmd-client' } } as never);
    expect(receipt).toMatchObject({ commandId: 'cmd-client', updateId: updateIdFor(1), completionOffset: 101 });
    await settle();
    expect(statuses.filter((s) => s.commandId === 'cmd-client').map((s) => s.status)).toEqual(['pending', 'submitted', 'committed']);
    w.sign = 'userRejects';
    await expect(pl.client.signMessage({ message: 'no' })).rejects.toMatchObject({ code: 'USER_REJECTED' });
    w.sign = 'ledgerRejects';
    await expect(pl.client.signMessage({ message: 'no' })).rejects.toMatchObject({ code: 'TRANSACTION_REJECTED' });
    w.sign = 'ok';
    w.execute = 'userRejects';
    await expect(pl.client.submitTransaction({ signedTx: { commands: [COMMAND], commandId: 'cmd-c-user' } } as never)).rejects.toMatchObject({ code: 'USER_REJECTED' });
    w.execute = 'ledgerRejects';
    await expect(pl.client.submitTransaction({ signedTx: { commands: [COMMAND], commandId: 'cmd-c-ledger' } } as never)).rejects.toMatchObject({ code: 'TRANSACTION_REJECTED' });
    w.execute = 'ok';
    await pl.client.disconnect();
    expect(localStorage.getItem('splice_discovery_client_session'), 'the hint naming the disconnected wallet is cleared').toBeNull();
    pl.client.destroy();
  }, 30_000);

  it('lists @partylayer/testing\'s announceMockWallet in the reference SDK, as it lists a real extension', async () => {
    const mock = announceMockWallet({ id: 'parity-mock' });
    try {
      const adapter = new Official.ExtensionAdapter({ providerId: 'browser:ext:parity-mock', target: 'parity-mock' });
      await expect(adapter.detect()).resolves.toBe(true);
      const report = await runCIP0103ConformanceTests(adapter.provider() as never, {
        prepareExecuteParams: { commands: [COMMAND], commandId: 'mock-conformance' },
      });
      expect(report.results.filter((r) => !r.passed && !r.skipped), 'announceMockWallet').toEqual([]);
    } finally {
      mock.dispose();
    }
  }, 30_000);

  it('scores 100% in the conformance runner, for the spec wallet and for asProvider()', async () => {
    const options = { prepareExecuteParams: { commands: [COMMAND], commandId: 'conformance-1' } };
    let w = (wallet = new SpecWallet().install());
    const reference = new Official.ExtensionAdapter({ providerId: `browser:ext:${w.id}`, target: w.id }).provider();
    const spec = await runCIP0103ConformanceTests(reference as never, options);
    expect(spec.results.filter((r) => !r.passed && !r.skipped), 'spec wallet').toEqual([]);
    expect(spec.skipped).toBe(0);
    w.uninstall();

    w = (wallet = new SpecWallet().install());
    const pl = await partylayerSession();
    await pl.client.listWallets({ includeExperimental: true });
    // The runner connects with a bare `connect`: with one wallet listed the client picks it.
    await pl.connect(`browser:ext:${w.id}`);
    const report = await runCIP0103ConformanceTests(pl.provider, { ...options, prepareExecuteParams: { ...options.prepareExecuteParams, commandId: 'conformance-2' } });
    expect(report.results.filter((r) => !r.passed && !r.skipped), 'asProvider()').toEqual([]);
    expect(report.skipped).toBe(0);
    pl.client.destroy();
  }, 60_000);
});

/**
 * The reference SDK release itself: the docs must name the version this test
 * pins, so a dependency bump cannot pass with the page still naming the old
 * one, and every wallet the reference SDK suggests must be listed in the
 * PartyLayer registry, so a wallet it adds is noticed with the bump.
 */
describe('the pinned reference dApp SDK release', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

  it('is the version the CIP-0103 docs page names', () => {
    const page = readFileSync(join(root, 'apps/demo/content/docs/cip-0103.mdx'), 'utf8');
    const named = [...page.matchAll(/\[@canton-network\/dapp-sdk\]\([^)]*\) (\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    expect(named.length, 'apps/demo/content/docs/cip-0103.mdx no longer names the reference SDK version').toBeGreaterThan(0);
    expect([...new Set(named)], 'Update the reference SDK version and the review date on the CIP-0103 docs page').toEqual([Official.SDK_VERSION]);
  });

  it('suggests no wallet the PartyLayer registry does not list', async () => {
    await new Official.DappSDK().init();
    const suggested = JSON.parse(localStorage.getItem('splice_wallet_picker_suggested_entries') ?? 'null') as
      Array<{ name: string; providerId?: string; installUrls?: Array<{ url: string }> }> | null;
    expect(Array.isArray(suggested) && suggested.length > 0, 'the reference SDK stored no suggested wallets').toBe(true);
    const registry = JSON.parse(readFileSync(join(root, 'registry/v1/stable/registry.json'), 'utf8')) as {
      wallets: Array<{ id: string; installation?: { extensionId?: string }; providerDetection?: { matchers?: Array<{ field: string; values?: string[] }> } }>;
    };
    const listed = (entry: NonNullable<typeof suggested>[number]) => {
      const extensionIds = (entry.installUrls ?? []).map((u) => new URL(u.url).pathname.split('/').filter(Boolean).pop());
      const announcedId = entry.providerId?.startsWith('browser:ext:') ? entry.providerId.slice('browser:ext:'.length) : undefined;
      return registry.wallets.some((w) => (w.installation?.extensionId && extensionIds.includes(w.installation.extensionId)) ||
        (announcedId !== undefined && (w.providerDetection?.matchers ?? []).some((m) => m.field === 'provider.id' && m.values?.includes(announcedId))));
    };
    const missing = (suggested ?? []).filter((entry) => !listed(entry)).map((entry) => `${entry.name} (${entry.providerId ?? 'no providerId'})`);
    expect(missing, 'Wallets the reference SDK suggests that registry/v1/stable/registry.json does not list').toEqual([]);
  });
});

afterAll(() => {
  const listed = new Map(ALLOWED.map((entry) => [entry.case, entry.reason]));
  const differing: string[] = [];
  for (const [name, { official, partylayer }] of records) {
    if (JSON.stringify(official) !== JSON.stringify(partylayer)) differing.push(name);
  }
  const report = differing.map((name) => {
    const { official, partylayer } = records.get(name)!;
    return `${name}\n  reference:  ${JSON.stringify(official)}\n  partylayer: ${JSON.stringify(partylayer)}`;
  });
  const unlisted = differing.filter((name) => !listed.has(name));
  const stale = [...listed.keys()].filter((name) => records.size > 0 && !differing.includes(name));
  // Reported as one assertion each, so a run shows every problem at once.
  expect(schemaFailures, 'results and events must validate against openrpc-dapp-api.json').toEqual([]);
  expect(unlisted, `Differences from the reference dApp SDK not listed in intended-differences.json:\n${report.join('\n')}`).toEqual([]);
  expect(stale, 'Listed differences that no longer occur: remove them from intended-differences.json').toEqual([]);
});
