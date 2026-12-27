import type { WalletConnectAdapterConfig, WalletConnectOption } from '@partylayer/core';
import { WalletConnectAdapter } from './walletconnect-adapter';

/**
 * Enable WalletConnect with your own project id (free at https://dashboard.reown.com).
 *
 * ```tsx
 * import { walletConnect } from '@partylayer/adapter-walletconnect';
 *
 * <PartyLayerKit network="devnet" appName="My dApp" walletConnect={walletConnect({ projectId })}>
 * ```
 *
 * An empty or placeholder id does not throw: the WalletConnect row stays hidden
 * and a development build says why.
 */
export function walletConnect(config: WalletConnectAdapterConfig): WalletConnectOption {
  return { ...config, createAdapter: (resolved) => new WalletConnectAdapter(resolved) };
}
