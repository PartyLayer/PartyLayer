// @vitest-environment jsdom
/**
 * Tabs of one origin show the same session. The saved session is shared
 * storage; when another tab saves a different one or clears it, the browser
 * fires `storage` in this tab and the client follows: its own session ends
 * locally (`session:disconnected`, `reason: 'other_tab'`, no wallet
 * disconnect) and the other tab's is restored, even after a logout here. A tab
 * that is behind never deletes a newer tab's session.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  toPartyId,
  toWalletId,
  WalletNotFoundError,
  type AdapterConnectResult,
  type AdapterDetectResult,
  type CapabilityKey,
  type PersistedSession,
  type Session,
  type StorageAdapter,
  type WalletAdapter,
} from '@partylayer/core';
import { createPartyLayer } from './client';

const KEY = 'partylayer_active_session';

/** One wallet per tab; its account is chosen by the test before a connect. */
class TabWallet implements WalletAdapter {
  readonly walletId = toWalletId('tabwallet');
  readonly name = 'Tab wallet';
  party = 'party::alice';
  restorable = true;
  disconnects = 0;
  getCapabilities(): CapabilityKey[] { return ['connect', 'restore']; }
  async detectInstalled(): Promise<AdapterDetectResult> { return { installed: true, availability: { kind: 'installed' } }; }
  async connect(): Promise<AdapterConnectResult> {
    return { partyId: toPartyId(this.party), session: { walletId: this.walletId }, capabilities: this.getCapabilities() };
  }
  async disconnect(): Promise<void> { this.disconnects += 1; }
  async restore(_ctx: unknown, persisted: PersistedSession): Promise<Session | null> {
    return this.restorable ? ({ ...persisted } as Session) : null;
  }
}

const shared = new Map<string, string>();
const storage: StorageAdapter = {
  get: async (key) => shared.get(key) ?? null,
  set: async (key, value) => { shared.set(key, value); },
  remove: async (key) => { shared.delete(key); },
  clear: async () => shared.clear(),
};

const clients: ReturnType<typeof createPartyLayer>[] = [];
afterEach(() => { clients.splice(0).forEach((client) => client.destroy()); shared.clear(); });

function tab() {
  const wallet = new TabWallet();
  const client = createPartyLayer({
    network: 'devnet',
    app: { name: 'Tabs', origin: window.location.origin },
    adapters: [wallet],
    storage,
    discovery: { announce: false },
    crypto: { encrypt: async (value) => value, decrypt: async (value) => value, generateKey: async () => 'k' },
  });
  clients.push(client);
  vi.spyOn(client.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(client.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  const events: string[] = [];
  client.on('session:connected', (event) => { events.push(`connected:${String(event.session.partyId)}`); });
  client.on('session:disconnected', (event) => { events.push(`disconnected:${event.reason ?? ''}`); });
  client.on('session:expired', () => { events.push('expired'); });
  return { client, wallet, events };
}

/** What the browser does in every OTHER tab after a write to the shared key. */
const otherTabWrote = () => window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
const party = async (client: ReturnType<typeof createPartyLayer>) => {
  const session = await client.getActiveSession();
  return session ? String(session.partyId) : null;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('multi-tab session sync', () => {
  it('a connect in tab A is reflected in tab B, even after a logout in B', async () => {
    const a = tab();
    const b = tab();
    await b.client.getActiveSession();
    await b.client.disconnect(); // B logged out: restoring is blocked in B
    await a.client.connect({ walletId: 'tabwallet' });
    otherTabWrote();
    await settle();
    expect(await party(b.client)).toBe('party::alice');
    expect(b.events).toContain('connected:party::alice');
  });

  it('a disconnect in tab A is reflected in tab B, with no wallet disconnect in B', async () => {
    const a = tab();
    await a.client.connect({ walletId: 'tabwallet' });
    const b = tab();
    expect(await party(b.client)).toBe('party::alice'); // B restored A's session on load
    await a.client.disconnect();
    otherTabWrote();
    await settle();
    expect(await party(b.client)).toBeNull();
    expect(b.events).toContain('disconnected:other_tab');
    expect(b.wallet.disconnects).toBe(0);
    expect(shared.has('active_session')).toBe(false);
  });

  it('a switch in tab A replaces the session in tab B', async () => {
    const a = tab();
    await a.client.connect({ walletId: 'tabwallet' });
    const b = tab();
    expect(await party(b.client)).toBe('party::alice');
    a.wallet.party = 'party::bob';
    await a.client.disconnect();
    await a.client.connect({ walletId: 'tabwallet' });
    otherTabWrote();
    await settle();
    expect(await party(b.client)).toBe('party::bob');
    expect(b.events).toEqual(['connected:party::alice', 'disconnected:other_tab', 'connected:party::bob']);
    expect(b.wallet.disconnects).toBe(0);
    // A is not disturbed by B's restore writing the same session back.
    otherTabWrote();
    await settle();
    expect(await party(a.client)).toBe('party::bob');
    expect(a.events.filter((event) => event.startsWith('disconnected:other_tab'))).toEqual([]);
  });

  it('a stale tab never deletes the newer tab\'s session', async () => {
    const a = tab();
    await a.client.connect({ walletId: 'tabwallet' });
    const b = tab();
    expect(await party(b.client)).toBe('party::alice');
    // A switches to bob; B has not heard yet and logs out of its stale alice.
    a.wallet.party = 'party::bob';
    await a.client.disconnect();
    await a.client.connect({ walletId: 'tabwallet' });
    const newer = shared.get('active_session');
    await b.client.disconnect();
    expect(shared.get('active_session')).toBe(newer);
    expect(await party(a.client)).toBe('party::bob');
  });

  it('a tab that cannot restore the other tab\'s session leaves it stored', async () => {
    const a = tab();
    const b = tab();
    b.wallet.restorable = false;
    await a.client.connect({ walletId: 'tabwallet' });
    const saved = shared.get('active_session');
    otherTabWrote();
    await settle();
    expect(b.events).toEqual([]);
    expect(shared.get('active_session')).toBe(saved);
    expect(await party(a.client)).toBe('party::alice');
  });
});
