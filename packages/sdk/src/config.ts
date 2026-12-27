/** Browser options extend the transport-independent client configuration. */
import type { BronAdapterConfig } from '@partylayer/adapter-bron';
import type { WalletConnectOption } from '@partylayer/core';
import type { PartyLayerBaseConfig } from './config-base';
export * from './config-base';

export interface PartyLayerConfig extends PartyLayerBaseConfig {
  /**
   * Offer WalletConnect: `walletConnect({ projectId })` from
   * `@partylayer/adapter-walletconnect`, installed separately, with your
   * application's project id.
   */
  walletConnect?: WalletConnectOption;
  /** Enable the Bron remote signer with your application's OAuth/API configuration. */
  bron?: BronAdapterConfig;
  /** Optional public Supanova project ID for the dApp identity shown during approval. */
  supanova?: { projectId: string };
}
