import { createSupaWallet, SupaWalletError, type SupaWallet } from '@edel-finance/supanova-connect';
import type { NetworkId, OfficialAdapterFactory, OfficialProvider } from '@partylayer/core';

const services = {
  devnet: { network: 'canton:devnet', host: 'https://connect-devnet.supanova.app' },
  mainnet: { network: 'canton:mainnet', host: 'https://connect.supanova.app' },
} as const;

// The vendor attaches browser listeners and opens a stream when it restores a
// session. Reuse its provider for the same gateway and project on this page.
const providers = new Map<string, { wallet: SupaWallet; provider: OfficialProvider }>();

export function createSupanovaHostedAdapter(network: NetworkId, projectId?: string): OfficialAdapterFactory {
  const service = network === 'devnet' ? services.devnet : network === 'mainnet' ? services.mainnet : undefined;
  if (!service) throw new Error('Supanova supports Canton Devnet and Mainnet');
  if (projectId !== undefined && !/^prj_[\da-f]{32}$/.test(projectId)) throw new Error('Invalid Supanova project ID');
  return {
    providerId: 'supanova',
    create(host) {
      if (host !== service.host) throw new Error('Supanova gateway does not match the selected Canton network');
      const key = `${host}/${projectId ?? ''}`;
      const getProvider = () => {
        const saved = providers.get(key);
        if (saved) return saved;
        const wallet = createSupaWallet({ network: service.network, gatewayUrl: host, projectId, discovery: false });
        const provider: OfficialProvider = {
          request: (args: Parameters<SupaWallet['request']>[0]) => args.method.startsWith('supa_')
            ? Promise.reject(new SupaWalletError(4200, 'PartyLayer exposes the Supanova CIP-0103 methods'))
            : wallet.request(args),
          on: wallet.on.bind(wallet),
          emit: wallet.emit.bind(wallet),
          removeListener: wallet.removeListener.bind(wallet),
        };
        const created = { wallet, provider };
        providers.set(key, created);
        return created;
      };
      return {
        providerId: 'supanova',
        name: 'Supanova Wallet',
        type: 'remote',
        detect: async () => typeof window !== 'undefined',
        provider: () => getProvider().provider,
        async restore() {
          const { wallet, provider } = getProvider();
          await wallet.ready();
          return wallet.hasSession || wallet.isExtension ? provider : null;
        },
      };
    },
  };
}
