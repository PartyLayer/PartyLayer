import { browserSessionStore, normalizeWalletHost, ValaProvider, ValaRpcError } from '@vala-wallet/dapp-sdk';
import type { OfficialProvider, OfficialProviderAdapter, OfficialAdapterFactory } from '@partylayer/core';
import { explicitlyDisconnected, liveConnection } from './connection-result';

const AUTH_SUCCESS = 'SPLICE_WALLET_IDP_AUTH_SUCCESS';
const CLOSE_GRACE_MS = 400;

interface Login {
  popup?: Window;
  authenticated: boolean;
}

function createConnection(host: string) {
  const lifetime = new AbortController();
  const storage = browserSessionStore(host);
  let session = storage.load();
  let login: Login | undefined;
  const listeners = new Map<(event: MessageEvent) => void, (event: MessageEvent) => void>();

  // A provider being torn down must never clear a newer session saved elsewhere.
  function clearSession() {
    if (lifetime.signal.aborted) return;
    const stored = storage.load();
    if (session && stored?.token === session.token && stored.sessionId === session.sessionId) {
      storage.clear();
    }
    session = null;
  }

  const provider = new ValaProvider({
    host,
    dappOrigin: window.location.origin,
    sessionStore: {
      load: () => (session = storage.load()),
      save: (value) => {
        if (lifetime.signal.aborted) return;
        session = value;
        storage.save(value);
      },
      clear: clearSession,
    },
    messages: {
      addEventListener: (type, handler) => {
        const listener = (event: MessageEvent) => {
          const message = event.data;
          if (login?.popup && event.source === login.popup && event.origin === host &&
              message?.type === AUTH_SUCCESS && typeof message.token === 'string' && message.token &&
              typeof message.sessionId === 'string' && message.sessionId) {
            login.authenticated = true;
          }
          handler(event);
        };
        listeners.set(handler, listener);
        window.addEventListener(type, listener);
      },
      removeEventListener: (type, handler) => {
        const listener = listeners.get(handler);
        if (listener) window.removeEventListener(type, listener);
        listeners.delete(handler);
      },
    },
    openPopup: (url) => {
      const popup = window.open(url, 'vala-wallet', 'popup,width=480,height=720');
      if (login && popup) login.popup = popup;
      // Vala checks MessageEvent.source against this exact browsing context.
      return popup;
    },
    fetch: (input, init) => fetch(input, { ...init, signal: lifetime.signal }),
  });

  async function connect(): Promise<unknown> {
    if (lifetime.signal.aborted) throw new ValaRpcError(4001, 'Vala connection was cancelled');
    if (login) throw new ValaRpcError(-32002, 'Vala connection is already in progress');
    const attempt: Login = { authenticated: false };
    login = attempt;
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancel: (() => void) | undefined;
    try {
      const response = provider.request({ method: 'connect' });
      const abandoned = new Promise<never>((_, reject) => {
        cancel = () => reject(new ValaRpcError(4001, 'Vala connection was cancelled'));
        lifetime.signal.addEventListener('abort', cancel, { once: true });
        if (!attempt.popup) return;
        let closedAt: number | undefined;
        timer = setInterval(() => {
          if (attempt.authenticated || !attempt.popup?.closed) return;
          closedAt ??= Date.now();
          if (Date.now() - closedAt >= CLOSE_GRACE_MS) {
            reject(new ValaRpcError(4001, 'The Vala login window was closed'));
          }
        }, 100);
      });
      const result: unknown = await Promise.race([response, abandoned]);
      if (!explicitlyDisconnected(result)) {
        return result;
      }
      // Some Vala deployments answer with a stale connect acknowledgement after
      // login. Recover only for this attempt's authenticated popup and require
      // a positive live status. Discovery still validates the primary party.
      if (attempt.authenticated) {
        const connection = liveConnection(await provider.request({ method: 'status' }));
        if (connection) return connection;
      }
      clearSession();
      return result;
    } catch (error) {
      if (error instanceof ValaRpcError && (error.code === 401 || error.code === 4100)) clearSession();
      throw error;
    } finally {
      clearInterval(timer);
      if (cancel) lifetime.signal.removeEventListener('abort', cancel);
      login = undefined;
    }
  }

  const guarded: OfficialProvider = {
    request: async (args) => {
      if (args.method === 'connect') return connect();
      try {
        const result = await provider.request(args);
        if (args.method === 'status' && explicitlyDisconnected(result)) clearSession();
        return result;
      } catch (error) {
        if (error instanceof ValaRpcError &&
            (error.code === 4900 ||
             ((args.method === 'status' || args.method === 'getPrimaryAccount') &&
              (error.code === 401 || error.code === 4100)))) {
          clearSession();
        }
        throw error;
      }
    },
    on: (event, listener) => provider.on(event, listener),
    emit: (event, ...args) => provider.emit(event, ...args),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  };

  return {
    provider: guarded,
    restore: async () => (await provider.restore()) ? guarded : null,
    teardown() {
      lifetime.abort();
      for (const listener of listeners.values()) window.removeEventListener('message', listener);
      listeners.clear();
      provider.teardown();
    },
  };
}

function createValaHostedAdapter(host: string): OfficialProviderAdapter {
  const origin = normalizeWalletHost(host);
  let active: ReturnType<typeof createConnection> | undefined;
  const acquire = () => (active ??= createConnection(origin));
  return {
    providerId: 'vala',
    name: 'Vala',
    type: 'remote',
    detect: async () => true,
    provider: () => acquire().provider,
    restore: () => acquire().restore(),
    teardown: () => {
      active?.teardown();
      active = undefined;
    },
  };
}

export const valaHostedAdapterFactory: OfficialAdapterFactory = {
  providerId: 'vala',
  name: 'Vala',
  create: createValaHostedAdapter,
};
