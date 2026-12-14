import { createSupaWallet, SupaWalletError, type SupaWallet } from '@edel-finance/supanova-connect';
import { detectNetworkMismatch, TransportError, type NetworkId, type OfficialAdapterFactory, type OfficialProvider } from '@partylayer/core';
import { liveConnection } from './connection-result';
import { guardHostedProvider, isAuthSuccess, markOwnWindowRules } from './hosted-window';

const services = {
  devnet: { network: 'canton:devnet', host: 'https://connect-devnet.supanova.app' },
  mainnet: { network: 'canton:mainnet', host: 'https://connect.supanova.app' },
} as const;

/** After approval the vendor waits for `statusChanged` with no deadline; PartyLayer bounds it. */
const POST_APPROVAL_TIMEOUT_MS = 15_000;
const POST_APPROVAL_POLL_MS = 500;

interface Entry {
  wallet: SupaWallet;
  provider: OfficialProvider;
  /** Windows this provider opened that may still be open. */
  windows: Set<Window>;
}

// The vendor attaches browser listeners and opens a stream when it restores a
// session. Reuse its provider for the same gateway and project on this page.
const providers = new Map<string, Entry>();

/** Accept short names, CAIP-2 ids and known aliases such as `canton:da-devnet`. */
function serviceFor(network: NetworkId) {
  if (!detectNetworkMismatch(network, 'devnet')) return services.devnet;
  if (!detectNetworkMismatch(network, 'mainnet')) return services.mainnet;
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Once the window approves, the session token is set; confirm it with `status`
 * instead of waiting forever for a stream event that may have been dropped.
 */
function boundedApproval(wallet: SupaWallet) {
  return (response: Promise<unknown>, approval: Promise<void>, popup: Window): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let settled = false;
      const finish = (run: () => void) => {
        if (settled) return;
        settled = true;
        run();
      };
      response.then((value) => finish(() => resolve(value)), (error: unknown) => finish(() => reject(error)));
      void approval.then(async () => {
        const deadline = Date.now() + POST_APPROVAL_TIMEOUT_MS;
        while (!settled && Date.now() < deadline) {
          await sleep(POST_APPROVAL_POLL_MS);
          if (settled) return;
          try {
            const connection = liveConnection(await wallet.request({ method: 'status' }));
            if (connection) {
              finish(() => resolve(connection));
              try { popup.close(); } catch { /* The window may already be gone. */ }
              return;
            }
          } catch {
            /* Keep waiting until the deadline. */
          }
        }
        finish(() => reject(new TransportError('Supanova approved the connection but did not confirm the session in time')));
      });
    });
}

/** How long a Supanova transaction may wait for its outcome after its window closed. */
export const SUPANOVA_OUTCOME_TIMEOUT_MS = 60_000;

export function createSupanovaHostedAdapter(network: NetworkId, projectId?: string): OfficialAdapterFactory {
  const service = serviceFor(network);
  if (!service) throw new Error('Supanova supports Canton Devnet and Mainnet');
  if (projectId !== undefined && !/^prj_[\da-f]{32}$/.test(projectId)) throw new Error('Invalid Supanova project ID');
  return markOwnWindowRules({
    providerId: 'supanova',
    create(host) {
      if (host !== service.host) throw new Error('Supanova gateway does not match the selected Canton network');
      const key = `${host}/${projectId ?? ''}`;
      const getEntry = (): Entry => {
        const saved = providers.get(key);
        if (saved) return saved;
        const wallet = createSupaWallet({ network: service.network, gatewayUrl: host, projectId, discovery: false });
        const windows = new Set<Window>();
        const official: OfficialProvider = {
          request: (args: Parameters<SupaWallet['request']>[0]) => args.method.startsWith('supa_')
            ? Promise.reject(new SupaWalletError(4200, 'PartyLayer exposes the Supanova CIP-0103 methods'))
            : wallet.request(args),
          on: wallet.on.bind(wallet),
          emit: wallet.emit.bind(wallet),
          removeListener: wallet.removeListener.bind(wallet),
        };
        const guarded = guardHostedProvider(official, {
          walletId: 'supanova',
          origin: new URL(host).origin,
          approved: isAuthSuccess,
          // The vendor settles transactions from the gateway's own outcome.
          afterApproval: boundedApproval(wallet),
          // ...and waits for it with no deadline. Its event stream reopens
          // without a Last-Event-ID, so an outcome pushed in the gap is lost:
          // bound the wait once the transaction window is closed.
          outcomeAfterCloseMs: SUPANOVA_OUTCOME_TIMEOUT_MS,
          onOpen: (popup) => {
            for (const previous of windows) if (previous.closed) windows.delete(previous);
            windows.add(popup);
          },
        });
        const created = { wallet, provider: guarded, windows };
        providers.set(key, created);
        return created;
      };
      return {
        providerId: 'supanova',
        name: 'Supanova Wallet',
        type: 'remote',
        detect: async () => typeof window !== 'undefined',
        provider: () => getEntry().provider,
        async restore() {
          const { wallet, provider } = getEntry();
          await wallet.ready();
          return wallet.hasSession || wallet.isExtension ? provider : null;
        },
        /**
         * A cancelled or failed attempt must not leave a window that can still
         * approve it. Without a session the cached vendor instance is dropped,
         * so the next attempt starts clean; a live session stays restorable.
         */
        teardown() {
          const entry = providers.get(key);
          if (!entry) return;
          for (const popup of entry.windows) {
            try { if (!popup.closed) popup.close(); } catch { /* Cross-origin close is best effort. */ }
          }
          entry.windows.clear();
          if (!entry.wallet.hasSession && !entry.wallet.isExtension) providers.delete(key);
        },
      };
    },
  });
}
