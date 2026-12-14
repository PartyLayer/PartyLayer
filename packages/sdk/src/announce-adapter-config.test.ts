/**
 * GenericAnnounceAdapter — capability config.
 *
 * Proves: (a) NO config → the CIP-0103 baseline (restore, ledgerApi and events on,
 * minimal session), and each can be switched off; (b) events → on()/off() bridges txChanged→txStatus + 'events'
 * cap; (c) restore → silent probe + party-match (+ expiry/mismatch → null);
 * (d) ledgerApi → standard call + 'ledgerApi' cap; (e) metadata populated when the
 * provider returns it, minimal when not; (f) mapError translates a configured
 * error, falls through otherwise; (g) signMessage:false → the capability is omitted
 * and the method is absent (default true keeps the baseline). A method switched
 * off is not assigned, so feature detection (`'x' in adapter`) stays honest.
 */
import { describe, it, expect, vi } from 'vitest';
import { toPartyId, toWalletId, type CIP0103Provider } from '@partylayer/core';
import { GenericAnnounceAdapter, announceConfigFromRegistry, type AnnounceAdapterConfig } from './announce-adapter';
import { nativeOwnerBindings } from './native-owner-bindings';
import type { NativeConnectionOwner } from './native-owner';

type Handlers = Record<string, unknown>;

function mockProvider(handlers: Handlers = {}) {
  const bus = new Map<string, Set<(...a: unknown[]) => void>>();
  const provider = {
    request: vi.fn(async (args: { method: string }) => {
      const h = handlers[args.method];
      if (h && typeof h === 'object' && '__throw' in (h as object)) throw (h as { __throw: unknown }).__throw;
      return h;
    }) as CIP0103Provider['request'],
    on: vi.fn((event: string, listener: (...a: unknown[]) => void) => {
      let s = bus.get(event);
      if (!s) { s = new Set(); bus.set(event, s); }
      s.add(listener);
      return provider;
    }),
    emit: (event: string, ...a: unknown[]) => {
      bus.get(event)?.forEach((l) => l(...a));
      return true;
    },
    removeListener: vi.fn((event: string, listener: (...a: unknown[]) => void) => {
      bus.get(event)?.delete(listener);
      return provider;
    }),
  };
  return provider as unknown as CIP0103Provider & { emit: (e: string, ...a: unknown[]) => boolean };
}

const ctx = { network: 'canton:devnet' } as never;
const session = {} as never;
const ACCOUNT = {
  primary: true,
  partyId: 'party::gen-1',
  status: 'allocated',
  hint: 'gen',
  publicKey: 'PUBKEY',
  namespace: 'NS',
  networkId: 'canton:devnet',
  signingProviderId: 'webauthn-prf',
};

function make(config?: AnnounceAdapterConfig, handlers?: Handlers) {
  const provider = mockProvider({
    connect: { isConnected: true },
    getPrimaryAccount: ACCOUNT,
    status: { isConnected: true, network: { networkId: 'canton:devnet', ledgerApi: { baseUrl: 'https://api.example' } }, session: { userId: 'u1' } },
    disconnect: null,
    ...handlers,
  });
  const adapter = new GenericAnnounceAdapter({ announceId: 'genid', name: 'Gen', provider, config });
  return { adapter, provider };
}

describe('GenericAnnounceAdapter — opt-in config', () => {
  it('copies the wallet-reported payout preapproval at connect, only when present and well formed', async () => {
    const reported = await make(undefined, { getPrimaryAccount: { ...ACCOUNT, hasPreapproval: false, utilityPreapprovalAdmins: ['party::admin'] } })
      .adapter.connect(ctx);
    expect(reported.session).toMatchObject({ hasPreapproval: false, utilityPreapprovalAdmins: ['party::admin'] });
    const malformed = await make(undefined, { getPrimaryAccount: { ...ACCOUNT, hasPreapproval: 'yes', utilityPreapprovalAdmins: [1] } })
      .adapter.connect(ctx);
    expect(malformed.session).not.toHaveProperty('hasPreapproval');
    expect(malformed.session).not.toHaveProperty('utilityPreapprovalAdmins');
  });

  it.each([false, { isConnected: false }])('rejects a negative handshake before reading a cached primary account: %j', async connect => {
    const { adapter } = make(undefined, { connect });
    await expect(adapter.connect(ctx)).rejects.toThrow(/did not establish a connection/);
  });
  it('rejects an empty primary party instead of reporting a connected session', async () => {
    const { adapter } = make(undefined, { getPrimaryAccount: { ...ACCOUNT, partyId: '' } });
    await expect(adapter.connect(ctx)).rejects.toThrow(/primary party/);
  });
  it('(a) NO config → the CIP-0103 baseline: restore, ledgerApi and events on, minimal session', async () => {
    // status, getPrimaryAccount, ledgerApi and txChanged are mandatory in CIP-0103,
    // so a wallet the catalog does not know still restores and reads the ledger.
    const { adapter } = make();
    expect(adapter.getCapabilities()).toEqual(['connect', 'signMessage', 'submitTransaction', 'restore', 'ledgerApi', 'events']);
    expect(typeof adapter.restore).toBe('function');
    expect(typeof adapter.on).toBe('function');
    expect(typeof adapter.ledgerApi).toBe('function');
    const res = await adapter.connect(ctx);
    expect(res.partyId).toEqual(toPartyId('party::gen-1'));
    expect(res.session.metadata).toBeUndefined(); // minimal session
    expect(res.session.walletId).toEqual(toWalletId('browser:ext:genid'));
  });

  it('(a-off) registry config can only switch the baseline off', () => {
    const { adapter } = make({ restore: false, ledgerApi: false, events: false });
    expect(adapter.getCapabilities()).toEqual(['connect', 'signMessage', 'submitTransaction']);
    expect(adapter.restore).toBeUndefined();
    expect(adapter.on).toBeUndefined();
    expect(adapter.ledgerApi).toBeUndefined();
  });

  it('(b) events → on()/off() bridges txChanged→txStatus, and "events" is a capability', async () => {
    const { adapter, provider } = make({ events: true });
    expect(adapter.getCapabilities()).toContain('events');
    expect(typeof adapter.on).toBe('function');

    const seen: unknown[] = [];
    const off = adapter.on!('txStatus', (p) => seen.push(p));
    (provider as { emit: (e: string, ...a: unknown[]) => boolean }).emit('txChanged', { status: 'executed', commandId: 'c1' });
    expect(seen).toEqual([{ status: 'committed', commandId: 'c1', raw: { status: 'executed', commandId: 'c1' } }]);

    off();
    (provider as { emit: (e: string, ...a: unknown[]) => boolean }).emit('txChanged', { status: 'failed', commandId: 'c2' });
    expect(seen).toHaveLength(1); // unsubscribed
  });

  it('maps explicit rejected status but ignores unknown transaction states', () => {
    const { adapter, provider } = make({ events: true });
    const seen: unknown[] = [];
    adapter.on!('txStatus', p => seen.push(p));
    provider.emit('txChanged', { status: 'processing', commandId: 'c1' });
    // A status naming no command cannot be tied to a submission: dropped.
    provider.emit('txChanged', { status: 'failed' });
    provider.emit('txChanged', { status: 'rejected', commandId: 'c2' });
    // A user rejection reaches tx:status as rejected, not as a ledger failure.
    expect(seen).toEqual([{ status: 'rejected', commandId: 'c2', raw: { status: 'rejected', commandId: 'c2' } }]);
  });

  it('pushedFailureNotFinal: a pushed failed or rejected is never forwarded; progress and commits are', () => {
    const { adapter, provider } = make({ events: true, pushedFailureNotFinal: true });
    const seen: unknown[] = [];
    adapter.on!('txStatus', p => seen.push(p));
    provider.emit('txChanged', { status: 'signed', commandId: 'c1' });
    provider.emit('txChanged', { status: 'failed', commandId: 'c1' });
    provider.emit('txChanged', { status: 'rejected', commandId: 'c2' });
    provider.emit('txChanged', { status: 'executed', commandId: 'c3' });
    expect(seen.map((p) => (p as { status: string }).status)).toEqual(['submitted', 'committed']);
  });

  it('pushedFailureNotFinal comes from registry data only when set to true', () => {
    expect(announceConfigFromRegistry({ adapter: { config: { pushedFailureNotFinal: true } } }).pushedFailureNotFinal).toBe(true);
    expect('pushedFailureNotFinal' in announceConfigFromRegistry({ adapter: { config: { pushedFailureNotFinal: 'yes' } } })).toBe(false);
    expect('pushedFailureNotFinal' in announceConfigFromRegistry({ adapter: { config: {} } })).toBe(false);
  });

  it('unsubscribes txChanged from the provider it subscribed to, even after a wallet switch', () => {
    // A native owner projects the provider only while this wallet is the active
    // one; after a switch getProvider throws. The unsubscribe must still reach the
    // provider the listener was added to, or each connect cycle leaks a listener.
    const { adapter, provider } = make({ events: true });
    let active = true;
    nativeOwnerBindings.set(adapter, {
      getProvider: () => {
        if (!active) throw new Error('Native wallet connection is no longer active');
        return provider;
      },
    } as unknown as NativeConnectionOwner);
    const seen: unknown[] = [];
    const off = adapter.on!('txStatus', p => seen.push(p));
    active = false; // another wallet is connected now
    expect(() => off()).not.toThrow();
    expect(provider.removeListener).toHaveBeenCalledWith('txChanged', expect.any(Function));
    provider.emit('txChanged', { status: 'executed', commandId: 'late' });
    expect(seen).toEqual([]);
  });

  it('(c) restore → silent probe + party-match; mismatch and expiry → null', async () => {
    const { adapter } = make({ restore: true });
    expect(adapter.getCapabilities()).toContain('restore');

    const persisted = { partyId: toPartyId('party::gen-1'), network: 'canton:da-devnet' };
    const ok = await adapter.restore!(ctx, persisted as never);
    expect(ok).not.toBeNull();
    expect(String((ok as { walletId: unknown }).walletId)).toBe('browser:ext:genid');

    const mismatch = await adapter.restore!(ctx, { ...persisted, partyId: toPartyId('party::other') } as never);
    expect(mismatch).toBeNull();

    const expired = await adapter.restore!(ctx, { ...persisted, expiresAt: 1 } as never);
    expect(expired).toBeNull();
  });

  it('(d) ledgerApi → standard call + result shaping, "ledgerApi" capability', async () => {
    const { adapter } = make({ ledgerApi: true }, { ledgerApi: { response: '{"ok":true}' } });
    expect(adapter.getCapabilities()).toContain('ledgerApi');
    const r = await adapter.ledgerApi!(ctx, session, { requestMethod: 'GET', resource: '/v2/state' });
    expect(r).toEqual({ response: '{"ok":true}' });
  });

  it('does not revive the same party on a different live network', async () => {
    const { adapter } = make({ restore: true }, {
      status: { connection: { isConnected: true }, network: { networkId: 'canton:da-mainnet' } },
      getPrimaryAccount: { ...ACCOUNT, networkId: 'canton:da-mainnet' },
    });
    expect(await adapter.restore!(ctx, { partyId: ACCOUNT.partyId, network: 'devnet' } as never)).toBeNull();
  });

  it('(e) metadata: populated when configured + provider returns it; minimal otherwise', async () => {
    const withMeta = await make({ metadata: true }).adapter.connect(ctx);
    expect(withMeta.session.metadata).toMatchObject({
      publicKey: 'PUBKEY', networkId: 'canton:devnet', ledgerApiBaseUrl: 'https://api.example', userId: 'u1',
    });
    const without = await make().adapter.connect(ctx);
    expect(without.session.metadata).toBeUndefined();
  });

  it('(e-kernelId) metadata:true + status.kernel.id present → metadata.kernelId set', async () => {
    const { adapter } = make(
      { metadata: true },
      { status: { isConnected: true, kernel: { id: 'kernel-abc' }, network: { networkId: 'canton:devnet' } } },
    );
    const res = await adapter.connect(ctx);
    expect(res.session.metadata?.kernelId).toBe('kernel-abc');
  });

  it('(e-kernelId) metadata:true + status WITHOUT kernel → no kernelId key (put skips)', async () => {
    const { adapter } = make(
      { metadata: true },
      { status: { isConnected: true, network: { networkId: 'canton:devnet' } } }, // no kernel
    );
    const res = await adapter.connect(ctx);
    expect(res.session.metadata).toBeDefined();
    expect('kernelId' in (res.session.metadata as object)).toBe(false);
  });

  it('(e-kernelId) no-config → buildMetadata not called, no kernelId, minimal session', async () => {
    const { adapter } = make(
      undefined,
      { status: { isConnected: true, kernel: { id: 'kernel-abc' }, network: { networkId: 'canton:devnet' } } },
    );
    const res = await adapter.connect(ctx);
    expect(res.session.metadata).toBeUndefined(); // metadataEnabled false ⇒ never built
  });

  it('(static-a) staticMetadata fills the gap: signingMethod present + RPC fields present', async () => {
    const { adapter } = make({ metadata: true, staticMetadata: { signingMethod: 'webauthn-prf' } });
    const res = await adapter.connect(ctx);
    expect(res.session.metadata?.signingMethod).toBe('webauthn-prf'); // static
    expect(res.session.metadata?.publicKey).toBe('PUBKEY'); // RPC still present
  });

  it('(static-b) COLLISION: RPC wins over staticMetadata on the same key (precedence proof)', async () => {
    const { adapter } = make({
      metadata: true,
      staticMetadata: { networkId: 'STATIC-NET', signingMethod: 'webauthn-prf' },
    });
    const res = await adapter.connect(ctx);
    expect(res.session.metadata?.networkId).toBe('canton:devnet'); // RPC (account.networkId) WINS
    expect(res.session.metadata?.signingMethod).toBe('webauthn-prf'); // static-only key kept
  });

  it('(static-c) metadata:true + NO staticMetadata → byte-identical to the kernelId step', async () => {
    const { adapter } = make({ metadata: true });
    const res = await adapter.connect(ctx);
    expect(res.session.metadata).toEqual({
      publicKey: 'PUBKEY', namespace: 'NS', networkId: 'canton:devnet',
      signingProviderId: 'webauthn-prf', hint: 'gen',
      ledgerApiBaseUrl: 'https://api.example', userId: 'u1',
    });
    expect('signingMethod' in (res.session.metadata as object)).toBe(false);
  });

  it('(static-d) no-config → session.metadata undefined (metadata stays opt-in)', async () => {
    const { adapter } = make(undefined, { status: { isConnected: true, network: { networkId: 'canton:devnet' } } });
    const res = await adapter.connect(ctx);
    expect(res.session.metadata).toBeUndefined();
  });

  it('(static-f) restore merges staticMetadata: persisted < static < RPC', async () => {
    const { adapter } = make({ restore: true, staticMetadata: { signingMethod: 'webauthn-prf', networkId: 'STATIC-NET' } });
    const restored = await adapter.restore!(ctx, {
      partyId: toPartyId('party::gen-1'),
      network: 'canton:da-devnet',
      metadata: { signingMethod: 'OLD', keepme: 'yes' },
    } as never);
    const meta = (restored as { metadata: Record<string, string> }).metadata;
    expect(meta.signingMethod).toBe('webauthn-prf'); // static beats persisted
    expect(meta.networkId).toBe('canton:devnet'); // RPC beats static
    expect(meta.keepme).toBe('yes'); // persisted-only key preserved
    expect(meta.publicKey).toBe('PUBKEY'); // RPC present
  });

  it('(f) mapError: translates a configured error, falls through otherwise', async () => {
    const mapError = (err: unknown) =>
      err instanceof Error && err.message === 'boom' ? new Error('MAPPED') : undefined;

    const boom = make({ mapError }, { connect: { __throw: new Error('boom') } }).adapter;
    await expect(boom.connect(ctx)).rejects.toThrow('MAPPED');

    const other = make({ mapError }, { connect: { __throw: new Error('different') } }).adapter;
    await expect(other.connect(ctx)).rejects.toThrow('different'); // fell through, original preserved
  });

  it('(f) mapError never remaps a submission whose outcome is unknown', async () => {
    const mapError = vi.fn(() => new Error('MAPPED'));
    const timeout = Object.assign(new Error('Request timed out'), { code: -32603 });
    const { adapter } = make({ mapError }, { prepareExecuteAndWait: { __throw: timeout } });
    await expect(adapter.submitTransaction(ctx, {} as never, { signedTx: { commandId: 'cmd-1', commands: [] } }))
      .rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', details: { commandId: 'cmd-1' } });
    expect(mapError).not.toHaveBeenCalled();
  });

  it('(g) signMessage:false → capability omitted and the method absent (honest, not permissive)', () => {
    const { adapter } = make({ signMessage: false, restore: false, ledgerApi: false, events: false });
    expect(adapter.getCapabilities()).not.toContain('signMessage');
    expect(adapter.getCapabilities()).toEqual(['connect', 'submitTransaction']);
    expect(adapter.signMessage).toBeUndefined();
  });

  it('(g) default (no signMessage flag) → capability and method present (baseline unchanged)', () => {
    const { adapter } = make();
    expect(adapter.getCapabilities()).toContain('signMessage');
    expect(typeof adapter.signMessage).toBe('function');
  });

  it('(g) signMessage:true → explicit true keeps the capability and method', () => {
    const { adapter } = make({ signMessage: true });
    expect(adapter.getCapabilities()).toContain('signMessage');
    expect(typeof adapter.signMessage).toBe('function');
  });
});
