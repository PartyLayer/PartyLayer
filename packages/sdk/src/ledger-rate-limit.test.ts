// @vitest-environment jsdom
/**
 * Wallet ledger rate limits, for every wallet family, through the public client.
 *
 * A wallet's `ledgerApi` goes through the wallet's own ledger proxy, which may
 * refuse reads for too many requests. Each family below is driven through
 * `createPartyLayer` on the path the default client uses for it:
 *
 * - Path A, announce wallets (Console, Send, Nightly, Ekiden, Grofty):
 *   `GenericAnnounceAdapter` over the page's CIP-0103 provider;
 * - Path B, official-provider and hosted wallets (5N Loop, Cauri, Walley, Vala,
 *   Supanova, Console mobile): `GenericDiscoveryAdapter` over the vendor's
 *   provider;
 * - remote wallets reached by URL: `createRemoteWalletAdapter` over a mocked
 *   remote dApp API.
 *
 * Each rate limit signal is the one the wallet's shipped SDK produces (file and
 * line in the test name's evidence). Loop's is produced by its real
 * `Connection.ledgerApi` against a stubbed HTTP 429.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { SupaWalletError } from '@edel-finance/supanova-connect';
import { ValaRpcError } from '@vala-wallet/dapp-sdk';
import { RateLimitedError, WalletNotFoundError, toWalletId, type CIP0103Provider, type OfficialProviderAdapter, type StorageAdapter } from '@partylayer/core';
import { createPartyLayer } from './client';
import { GenericAnnounceAdapter } from './announce-adapter';
import { GenericDiscoveryAdapter } from './discovery-adapter';
import { createRemoteWalletAdapter } from './remote-wallet';
import { createWalletLedgerReader } from './wallet-ledger-reader';

const dist = dirname(createRequire(import.meta.url).resolve('@fivenorth/loop-sdk'));
const fromVendor = (file: string) => import(/* @vite-ignore */ join(dist, file));

const PARTY = 'party::alice';
const NETWORK = 'canton:da-devnet';
const WALLET = toWalletId('rate-test');
const INTERFACE = 'abc123:Splice.Api.Token.HoldingV1:Holding';

type Client = ReturnType<typeof createPartyLayer>;
type LedgerParams = { requestMethod?: string; resource?: string; body?: unknown; query?: unknown };

/** What the wallet side does with one ledgerApi request. */
interface Wallet {
  calls: LedgerParams[];
  answer: (params: LedgerParams) => Promise<unknown> | unknown;
}
let wallet: Wallet;
const ok = (params: LedgerParams) => ({ response: JSON.stringify(params.resource === '/v2/state/ledger-end' ? { offset: 7 } : []) });

const clients: Client[] = [];
beforeEach(() => {
  localStorage.clear();
  wallet = { calls: [], answer: ok };
});
afterEach(() => {
  clients.splice(0).forEach((client) => client.destroy());
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function storage(): StorageAdapter {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => { values.set(key, value); },
    remove: async (key) => { values.delete(key); },
    clear: async () => values.clear(),
  };
}

/** A CIP-0103 wallet provider whose ledgerApi is `wallet`. */
function walletProvider(): CIP0103Provider {
  const provider = {
    request: (async ({ method, params }: { method: string; params?: LedgerParams }) => {
      if (method === 'connect') return { isConnected: true };
      if (method === 'status') return { provider: { id: 'rate-test' }, connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: NETWORK } };
      if (method === 'getPrimaryAccount') return { partyId: PARTY, networkId: NETWORK, primary: true };
      if (method === 'listAccounts') return [{ partyId: PARTY, networkId: NETWORK, primary: true }];
      if (method === 'getActiveNetwork') return { networkId: NETWORK };
      if (method === 'disconnect') return null;
      if (method === 'ledgerApi') {
        wallet.calls.push(params ?? {});
        return wallet.answer(params ?? {});
      }
      throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
    }) as CIP0103Provider['request'],
    on: () => provider,
    emit: () => true,
    removeListener: () => provider,
  } as CIP0103Provider;
  return provider;
}

function makeClient(adapter: unknown): Client {
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Rate limit fixture', origin: 'https://dapp.test' },
    adapters: [adapter as never],
    storage: storage(),
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'fixture-key' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('fixture'));
  return client;
}

// ── Remote wallet: a remote dApp API reached by fetch ──

const RPC_URL = 'https://gateway.example/api/v0/dapp';
const WALLET_ORIGIN = 'https://wallet.example';
const LOGIN_URL = `${WALLET_ORIGIN}/login?session=s1`;

function fakeWindow() {
  return { closed: false, location: { href: 'about:blank', replace: vi.fn() }, close() { this.closed = true; } };
}

async function connectRemote(): Promise<Client> {
  const tokens = new Set<string>();
  const authorized = (init: RequestInit) => tokens.has(String(new Headers(init.headers).get('Authorization')).replace(/^Bearer /, ''));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith(`${RPC_URL}/events?`)) return new Response(new ReadableStream(), { headers: { 'Content-Type': 'text/event-stream' } });
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params?: LedgerParams };
    const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result });
    if (method === 'connect') return reply({ isConnected: false, isNetworkConnected: false, userUrl: LOGIN_URL });
    if (method === 'status') {
      return reply(authorized(init)
        ? { provider: { id: 'rate-test', providerType: 'remote' }, connection: { isConnected: true, isNetworkConnected: true }, network: { networkId: NETWORK } }
        : { provider: { id: 'rate-test', providerType: 'remote' }, connection: { isConnected: false, isNetworkConnected: false } });
    }
    if (method === 'getPrimaryAccount') return reply({ partyId: PARTY, networkId: NETWORK, primary: true });
    if (method === 'ledgerApi') {
      wallet.calls.push(params ?? {});
      const answer = await wallet.answer(params ?? {});
      return answer instanceof Response ? answer : reply(answer);
    }
    return reply(null);
  }));
  const popup = fakeWindow();
  vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  const client = makeClient(createRemoteWalletAdapter({ id: 'rate-test', name: 'Rate test', url: RPC_URL, networks: ['devnet'] }));
  await client.prewarm();
  const connection = client.connect({ walletId: WALLET });
  await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(LOGIN_URL));
  tokens.add('tok');
  window.dispatchEvent(new MessageEvent('message', {
    source: popup as unknown as Window, origin: WALLET_ORIGIN, data: { type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', token: 'tok', sessionId: 's1' },
  }));
  await connection;
  return client;
}

// ── The families and the rate limit each one's SDK reports ──

interface Signal {
  /** The wallet and where its SDK produces this signal. */
  evidence: string;
  /** Make the wallet side refuse one ledgerApi request this way. */
  refuse: () => Promise<unknown> | unknown;
  /** What PartyLayer reports in details. */
  expected: { rpcCode?: number; httpStatus?: number };
}

interface Family {
  name: string;
  connect: () => Promise<Client>;
  signals: Signal[];
}

/** Loop's real `Connection.ledgerApi` answering a stubbed HTTP 429 from its proxy. */
async function loopProxy429(body: unknown): Promise<never> {
  const { Connection } = await fromVendor('connection.js');
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status: 429 })) as typeof fetch;
  try {
    return await new Connection({ network: 'devnet' }).ledgerApi('auth-token', { requestMethod: 'get', resource: '/v2/state/ledger-end' });
  } finally {
    globalThis.fetch = realFetch;
  }
}

const families: Family[] = [
  {
    name: 'Path A: announce wallet (Console, Send, Nightly, Ekiden, Grofty)',
    connect: async () => {
      const client = makeClient(new GenericAnnounceAdapter({ announceId: 'rate-test', provider: walletProvider(), walletId: WALLET, config: { ledgerApi: true } }));
      await client.connect({ walletId: WALLET });
      return client;
    },
    signals: [
      {
        // The extension's error object, passed through as is
        // (@console-wallet/dapp-sdk 3.0.0 dist/esm/requests/ledgerApi.js:22), with
        // the SDK's own LimitExceeded entry (dist/esm/types/error.type.js:38,57).
        evidence: 'Console: a plain { code: -32005, message: "Limit exceeded." } object',
        refuse: () => { throw { code: -32005, message: 'Limit exceeded.' }; },
        expected: { rpcCode: -32005 },
      },
      {
        // Sigilry's LIMIT_EXCEEDED (packages/adapters/send/src/errors.ts:41).
        evidence: 'Send: an Error with code -32005',
        refuse: () => { throw Object.assign(new Error('Request limit exceeded.'), { code: -32005 }); },
        expected: { rpcCode: -32005 },
      },
    ],
  },
  {
    name: 'Path B: official-provider and hosted wallets (Loop, Walley, Cauri, Supanova, Vala)',
    connect: async () => {
      const provider = walletProvider();
      const source: OfficialProviderAdapter = {
        providerId: 'rate-test', name: 'Rate test', type: 'browser',
        detect: async () => true, provider: () => provider, restore: async () => provider,
      };
      const client = makeClient(new GenericDiscoveryAdapter({ official: source, capabilities: { ledgerApi: true } }));
      await client.connect({ walletId: WALLET });
      return client;
    },
    signals: [
      {
        evidence: 'Loop: Connection.ledgerApi on HTTP 429 (@fivenorth/loop-sdk 0.18.0 dist/connection.js:21)',
        refuse: () => loopProxy429({}),
        expected: { rpcCode: -32005 },
      },
      {
        evidence: 'Loop: the proxy\'s own JSON-RPC -32005 on HTTP 429 (dist/connection.js:18-19)',
        refuse: () => loopProxy429({ error: { code: -32005, message: 'Too many ledger requests' } }),
        expected: { rpcCode: -32005 },
      },
      {
        // rpcErrors.internal({ message: `ledger proxy ${status} ${statusText} — ${body}` })
        evidence: 'Walley: -32603 "ledger proxy 429 Too Many Requests" (@k2flabs/walley-dapp-sdk 1.2.0 dist/walley-dapp-sdk.js:837-840)',
        refuse: () => { throw Object.assign(new Error('ledger proxy 429 Too Many Requests — slow down'), { code: -32603 }); },
        expected: { rpcCode: -32603, httpStatus: 429 },
      },
      {
        evidence: 'Cauri: Error "Cauri gateway ledgerApi failed with HTTP 429" (@lithiumdigital/cauri-dapp-sdk 0.2.0 dist/index.js:202)',
        refuse: () => { throw new Error('Cauri gateway ledgerApi failed with HTTP 429'); },
        expected: { httpStatus: 429 },
      },
      {
        evidence: 'Cauri: Error "returned non-JSON body (HTTP 429)" (dist/index.js:199)',
        refuse: () => { throw new Error('Cauri gateway ledgerApi returned non-JSON body (HTTP 429): Too Many Requests'); },
        expected: { httpStatus: 429 },
      },
      {
        evidence: 'Supanova: SupaWalletError(-32603, "Unexpected gateway response (429)") (@edel-finance/supanova-connect 0.9.0 dist/wallet-IIhjsqki.js:602)',
        refuse: () => { throw new SupaWalletError(-32603, 'Unexpected gateway response (429)'); },
        expected: { rpcCode: -32603, httpStatus: 429 },
      },
      {
        evidence: 'Supanova: the gateway\'s JSON-RPC LimitExceeded -32005, passed through (dist/wallet-IIhjsqki.js:603; supanova-core lite-KoWM8hBX.js:490)',
        refuse: () => { throw new SupaWalletError(-32005, 'Limit exceeded'); },
        expected: { rpcCode: -32005 },
      },
      {
        evidence: 'Vala: the server\'s JSON-RPC -32005, passed through (@vala-wallet/dapp-sdk 0.1.0 dist/json-rpc.js:37)',
        refuse: () => { throw new ValaRpcError(-32005, 'Request limit exceeded'); },
        expected: { rpcCode: -32005 },
      },
    ],
  },
  {
    name: 'remote wallet (createRemoteWalletAdapter)',
    connect: connectRemote,
    signals: [
      {
        evidence: 'remote dApp API: HTTP 429 (remote-wallet.ts httpError, as core-rpc-transport 1.22.0 dist/index.js:140)',
        refuse: () => new Response('Too Many Requests', { status: 429 }),
        expected: { rpcCode: -32005, httpStatus: 429 },
      },
      {
        evidence: 'remote dApp API: a JSON-RPC -32005 body',
        refuse: () => Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'Request limit exceeded' } }, { status: 429 }),
        expected: { rpcCode: -32005 },
      },
    ],
  },
];

const ledgerEnd = { requestMethod: 'GET', resource: '/v2/state/ledger-end' } as const;
const reader = (client: Client) => createWalletLedgerReader(client, { networkId: NETWORK, holdingInterfaceId: INTERFACE });

/** A wallet answer the test releases. */
function held() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { gate, release };
}

describe.each(families)('$name', (family) => {
  describe.each(family.signals)('$evidence', (signal) => {
    it('client.ledgerApi reports RATE_LIMITED, never TRANSPORT_ERROR or INSUFFICIENT_TRAFFIC, and keeps the session', async () => {
      const client = await family.connect();
      const expired = vi.fn();
      client.on('session:expired', expired);
      wallet.answer = () => signal.refuse();
      const error = await client.ledgerApi(ledgerEnd).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RateLimitedError);
      expect(error).toMatchObject({ code: 'RATE_LIMITED', retryable: true, isOperational: true, details: { phase: 'ledgerApi', ...signal.expected } });
      expect(await client.getActiveSession()).toMatchObject({ partyId: PARTY });
      expect(expired).not.toHaveBeenCalled();
      // Never retried by PartyLayer.
      expect(wallet.calls).toHaveLength(1);
      // The session still reads once the proxy accepts reads again.
      wallet.answer = ok;
      await expect(client.ledgerApi(ledgerEnd)).resolves.toEqual({ response: '{"offset":7}' });
    });

    it('the wallet ledger reader reports RATE_LIMITED', async () => {
      const client = await family.connect();
      wallet.answer = () => signal.refuse();
      const error = await reader(client).readHoldings().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RateLimitedError);
      expect(error).toMatchObject({ code: 'RATE_LIMITED', details: { phase: 'ledgerApi', resource: '/v2/state/ledger-end' } });
      // The read stopped at the refusal: no active-contracts request followed.
      expect(wallet.calls.map((call) => call.resource)).toEqual(['/v2/state/ledger-end']);
    });
  });

  it('client.ledgerApi: concurrent identical reads make one wallet call; each caller gets its own copy', async () => {
    const client = await family.connect();
    const { gate, release } = held();
    wallet.answer = async (params) => { await gate; return ok(params); };
    const reads = Array.from({ length: 5 }, () => client.ledgerApi(ledgerEnd));
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(1));
    release();
    const answers = await Promise.all(reads);
    expect(answers.every((answer) => answer.response === '{"offset":7}')).toBe(true);
    expect(new Set(answers).size).toBe(5);
    expect(wallet.calls).toHaveLength(1);
    // Nothing is cached: the next read asks the wallet again.
    await client.ledgerApi(ledgerEnd);
    expect(wallet.calls).toHaveLength(2);
  });

  it('client.ledgerApi: one refusal reaches every joined caller, from one wallet call', async () => {
    const client = await family.connect();
    const { gate, release } = held();
    wallet.answer = async () => { await gate; return family.signals[0].refuse(); };
    const reads = Array.from({ length: 3 }, () => client.ledgerApi(ledgerEnd).catch((e: unknown) => e));
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(1));
    release();
    for (const error of await Promise.all(reads)) expect(error).toMatchObject({ code: 'RATE_LIMITED' });
    expect(wallet.calls).toHaveLength(1);
  });

  it('asProvider() ledgerApi: concurrent identical reads make one wallet call', async () => {
    const client = await family.connect();
    const { gate, release } = held();
    wallet.answer = async (params) => { await gate; return ok(params); };
    const provider = client.asProvider();
    const reads = Array.from({ length: 4 }, () => provider.request({ method: 'ledgerApi', params: { requestMethod: 'get', resource: '/v2/state/ledger-end' } }));
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(1));
    release();
    await Promise.all(reads);
    expect(wallet.calls).toHaveLength(1);
  });

  it('two holdings reads at once share both wallet calls (ledger end and the same active-contracts query)', async () => {
    const client = await family.connect();
    const { gate, release } = held();
    wallet.answer = async (params) => { await gate; return ok(params); };
    const first = reader(client).readHoldings();
    const second = reader(client).readHoldings();
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(1));
    release();
    await Promise.all([first, second]);
    expect(wallet.calls.map((call) => call.resource)).toEqual(['/v2/state/ledger-end', '/v2/state/active-contracts']);
  });

  it('different reads and writes are never shared', async () => {
    const client = await family.connect();
    const { gate, release } = held();
    wallet.answer = async (params) => { await gate; return ok(params); };
    const reads = [
      client.ledgerApi(ledgerEnd),
      client.ledgerApi({ requestMethod: 'POST', resource: '/v2/state/active-contracts', body: { activeAtOffset: 1 } }),
      client.ledgerApi({ requestMethod: 'POST', resource: '/v2/state/active-contracts', body: { activeAtOffset: 2 } }),
      client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end', query: { x: 1 } }),
      // A write, twice: each one goes to the wallet.
      client.ledgerApi({ requestMethod: 'POST', resource: '/v2/commands/submit-and-wait', body: { commands: [] } }),
      client.ledgerApi({ requestMethod: 'POST', resource: '/v2/commands/submit-and-wait', body: { commands: [] } }),
    ];
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(6));
    release();
    await Promise.all(reads);
    expect(wallet.calls).toHaveLength(6);
  });
});

describe('a session change is never shared', () => {
  it('a read for a new session goes to the wallet even while the old session\'s identical read is in flight', async () => {
    const client = await families[1].connect();
    const { gate, release } = held();
    wallet.answer = async (params) => { await gate; return ok(params); };
    const old = client.ledgerApi(ledgerEnd).catch((e: unknown) => e);
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(1));
    await client.disconnect();
    await client.connect({ walletId: WALLET });
    const current = client.ledgerApi(ledgerEnd);
    await vi.waitFor(() => expect(wallet.calls).toHaveLength(2));
    release();
    await expect(current).resolves.toEqual({ response: '{"offset":7}' });
    await old;
  });
});
