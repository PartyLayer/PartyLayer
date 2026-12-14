/**
 * A scripted stand-in for PartyLayerClient, for the /ui-states review page.
 *
 * It implements only what PartyLayerProvider, the hooks and the connect UI
 * call: listWallets, getActiveSession, connect, disconnect, prewarm, on, and a
 * CIP-0103 provider for the session store. Every wallet here is fictional and
 * every outcome is scripted, so each state renders with no wallet installed.
 */
import type { PartyLayerClient, Session, WalletInfo } from '@partylayer/sdk';

type Handler = (event: unknown) => void;

export type NetworkName = 'devnet' | 'testnet' | 'mainnet';

/** What a connect to a given wallet does. */
export type Outcome =
  | { kind: 'success'; after?: number }
  | { kind: 'pending' }
  /** Extension attempt waits; the mobile fallback ("Can't connect? Try mobile") shows a pairing QR. */
  | { kind: 'dual' }
  | { kind: 'qr'; uri?: string; thenSuccessAfter?: number }
  | { kind: 'error'; code: string; message?: string; after?: number; name?: string; extra?: Record<string, unknown> }
  | { kind: 'flaky'; code: string; message?: string; after?: number };

export interface Scenario {
  wallets?: WalletInfo[] | 'loading' | 'fail';
  /** A session that is already active when the page loads. */
  session?: Partial<Session> | null;
  /** The saved session never answers, so the button stays in "Connecting...". */
  restoring?: boolean;
  network?: NetworkName;
  /** Per wallet id; wallets not listed connect successfully after 1.2 s. */
  outcomes?: Record<string, Outcome>;
  /** The party a successful connect returns. */
  partyId?: string;
}

const FINGERPRINT = '1220' + '7f3a9c2e5b81d4f6a0c9e2b7d5f18a3c6e9b2d4f7a1c8e5b3d6f9a2c4e7b1d3f';
export const PARTY = `alice::${FINGERPRINT}`;

function icon(background: string, path: string, stroke = '#FFFFFF'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${background}"/><path d="${path}" fill="none" stroke="${stroke}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function wallet(id: string, name: string, extra: Partial<WalletInfo> & { native?: boolean; transport?: string; caps?: string[]; beta?: boolean; announced?: boolean; iconUrl?: string }): WalletInfo {
  const metadata: Record<string, string> = {};
  if (extra.transport) metadata.transport = extra.transport;
  if (extra.beta) metadata.beta = 'true';
  if (extra.announced) metadata.announced = 'true';
  return {
    walletId: id,
    name,
    website: `https://${id}.wallet.example`,
    docs: [],
    networks: ['devnet', 'testnet', 'mainnet'],
    capabilities: ['connect', ...(extra.caps ?? [])],
    adapter: { packageName: 'mock', versionRange: '*' },
    icons: extra.iconUrl ? { sm: extra.iconUrl } : {},
    metadata,
    ...(extra.native ? { cip0103: { native: true, evidence: 'announces canton:announceProvider' } } : {}),
  } as unknown as WalletInfo;
}

/** Fictional wallets, one per transport shape the picker distinguishes. */
export const WALLETS = {
  lumen: wallet('lumen', 'Lumen Wallet', { native: true, transport: 'extension', caps: ['injected'], iconUrl: icon('#4F46E5', 'M20 40l12-18 12 18z') }),
  harbor: wallet('harbor', 'Harbor', { native: true, transport: 'extensionMobile', caps: ['injected', 'deeplink', 'remoteSigner'], iconUrl: icon('#0F766E', 'M18 36c6 6 22 6 28 0M22 26h20') }),
  quill: wallet('quill', 'Quill', { transport: 'popup', iconUrl: icon('#B45309', 'M22 42l20-20M30 22h12v12') }),
  relay: wallet('relay', 'Relay Connect', { transport: 'relay', caps: ['remoteSigner', 'deeplink'], iconUrl: icon('#2563EB', 'M20 32a12 12 0 0 1 24 0M26 32a6 6 0 0 1 12 0') }),
  atlas: wallet('atlas', 'Atlas', { transport: 'enterprise', beta: true, iconUrl: icon('#334155', 'M22 42V24l10-6 10 6v18') }),
  meridian: wallet('meridian', 'Meridian', { transport: 'mobile', caps: ['deeplink'], iconUrl: icon('#BE123C', 'M24 22h16v20H24zM30 38h4') }),
  swift: wallet('swift', 'Swift', { transport: 'popup', announced: true, iconUrl: icon('#7C3AED', 'M22 38l10-14 10 14') }),
  vanta: wallet('vanta', 'Vanta', { transport: 'extension', caps: ['injected'], iconUrl: icon('#111827', 'M22 24l10 18 10-18') }),
  pair: wallet('pair', 'Paircode', { transport: 'relay', caps: ['remoteSigner'] }),
  config: wallet('config', 'Configured Wallet', { transport: 'popup' }),
} as const;

export const FIVE = [WALLETS.lumen, WALLETS.harbor, WALLETS.quill, WALLETS.relay, WALLETS.atlas];
export const MANY = [...FIVE, WALLETS.meridian, WALLETS.swift, WALLETS.vanta];

const WC_URI = 'wc:7f3a9c2e5b81d4f6a0c9e2b7d5f18a3c6e9b2d4f7a1c8e5b3d6f9a2c4e7b1d3f@2?relay-protocol=irn&symKey=0c9e2b7d5f18a3c6e9b2d4f7a1c8e5b3d6f9a2c4e7b1d3f7f3a9c2e5b81d4f6';

export const LIVE_OUTCOMES: Record<string, Outcome> = {
  lumen: { kind: 'success', after: 1400 },
  harbor: { kind: 'dual' },
  quill: { kind: 'flaky', code: 'USER_REJECTED', message: 'User rejected the request', after: 1600 },
  relay: { kind: 'qr', uri: WC_URI, thenSuccessAfter: 20000 },
  atlas: { kind: 'flaky', code: 'TRANSPORT_ERROR', message: 'WebSocket closed (1006) while waiting for approve_session', after: 1200 },
  meridian: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 600 },
  swift: { kind: 'success', after: 80 },
  vanta: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 500 },
};

export { WC_URI };

const caip = (network: NetworkName) => `canton:da-${network}`;

export function createMockClient(scenario: Scenario): PartyLayerClient {
  const handlers = new Map<string, Set<Handler>>();
  const network = scenario.network ?? 'devnet';
  let session: Session | null = scenario.session
    ? ({ sessionId: 'mock-session', walletId: 'lumen', partyId: PARTY, network, createdAt: Date.now(), origin: '', capabilitiesSnapshot: [], ...scenario.session } as Session)
    : null;
  const attempts = new Map<string, number>();

  const emit = (name: string, event: unknown) => {
    for (const handler of [...(handlers.get(name) ?? [])]) handler(event);
  };
  const providerListeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const provider = {
    async request({ method }: { method: string }) {
      if (method === 'status') {
        return { connection: { isConnected: !!session }, provider: { id: 'mock', version: '1', providerType: 'browser' },
          network: { networkId: caip(network) } };
      }
      if (method === 'listAccounts') {
        return session ? [{ primary: true, partyId: String(session.partyId), status: 'allocated', hint: 'alice',
          publicKey: '', namespace: '', networkId: caip(network), signingProviderId: 'mock' }] : [];
      }
      if (method === 'getActiveNetwork') return { networkId: caip(network) };
      if (method === 'disconnect') {
        session = null;
        emit('session:disconnected', { type: 'session:disconnected' });
        return undefined;
      }
      throw Object.assign(new Error(`${method} is not part of the UI mock`), { code: 4200 });
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      let set = providerListeners.get(event);
      if (!set) providerListeners.set(event, (set = new Set()));
      set.add(listener);
      return provider;
    },
    emit() { return false; },
    removeListener(event: string, listener: (...args: unknown[]) => void) {
      providerListeners.get(event)?.delete(listener);
      return provider;
    },
  };

  const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('Cancelled'), { code: 'USER_REJECTED' })); }, { once: true });
  });
  const never = (signal?: AbortSignal) => new Promise<never>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled'), { code: 'USER_REJECTED' })), { once: true });
  });

  const succeed = (walletId: string): Session => {
    session = {
      sessionId: `mock-${Date.now()}`, walletId, partyId: scenario.partyId ?? PARTY, network, createdAt: Date.now(),
      origin: '', capabilitiesSnapshot: [],
    } as unknown as Session;
    // The SDK announces a new session on its event bus; the provider listens.
    setTimeout(() => emit('session:connected', { type: 'session:connected', session }), 0);
    return session;
  };

  const client = {
    async listWallets() {
      const wallets = scenario.wallets ?? FIVE;
      if (wallets === 'loading') return new Promise<WalletInfo[]>(() => {});
      if (wallets === 'fail') throw Object.assign(new Error('Registry request failed: 503'), { code: 'NETWORK_ERROR' });
      return wallets;
    },
    async getActiveSession() {
      if (scenario.restoring) return new Promise<Session | null>(() => {});
      return session;
    },
    async prewarm() { /* nothing to warm */ },
    getRegistryStatus: () => null,
    asProvider: () => provider,
    on(name: string, handler: Handler) {
      let set = handlers.get(name);
      if (!set) handlers.set(name, (set = new Set()));
      set.add(handler);
      return () => { set!.delete(handler); };
    },
    async disconnect() {
      session = null;
      emit('session:disconnected', { type: 'session:disconnected' });
    },
    async connect(options: { walletId?: string; signal?: AbortSignal; onDisplayUri?: (uri: string) => void; preferInstalled?: boolean }) {
      const walletId = String(options.walletId ?? '');
      const outcome = scenario.outcomes?.[walletId] ?? { kind: 'success', after: 1200 };
      const attempt = (attempts.get(walletId) ?? 0) + 1;
      attempts.set(walletId, attempt);
      switch (outcome.kind) {
        case 'success':
          await wait(outcome.after ?? 1200, options.signal);
          return succeed(walletId);
        case 'pending':
          return never(options.signal);
        case 'dual':
          if (options.preferInstalled === false) setTimeout(() => options.onDisplayUri?.(WC_URI), 400);
          return never(options.signal);
        case 'qr':
          setTimeout(() => options.onDisplayUri?.(outcome.uri ?? WC_URI), 250);
          if (outcome.thenSuccessAfter) {
            await wait(outcome.thenSuccessAfter, options.signal);
            return succeed(walletId);
          }
          return never(options.signal);
        case 'flaky':
          // The first attempt fails, Try Again succeeds: shows the retry path end to end.
          await wait(outcome.after ?? 1200, options.signal);
          if (attempt % 2 === 1) throw Object.assign(new Error(outcome.message ?? 'Failed'), { code: outcome.code });
          return succeed(walletId);
        case 'error': {
          await wait(outcome.after ?? 800, options.signal);
          const error = Object.assign(new Error(outcome.message ?? outcome.code), { code: outcome.code, ...outcome.extra });
          if (outcome.name) Object.defineProperty(error, 'name', { value: outcome.name });
          throw error;
        }
      }
    },
  };
  return client as unknown as PartyLayerClient;
}
