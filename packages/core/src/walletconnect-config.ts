/**
 * The `walletConnect` option, shared by the SDK and the WalletConnect package.
 *
 * WalletConnect support lives in `@partylayer/adapter-walletconnect`, which an app
 * installs only when it offers WalletConnect. The SDK never imports that
 * package: it describes the option here and calls the factory the option carries.
 */
import type { WalletAdapter } from './adapters';

/** SIWX (Sign-In-With-Canton) params, forwarded verbatim to the official adapter. */
export interface SignInWithCantonParams {
  domain: string;
  uri: string;
  version: string;
  statement?: string;
  nonce?: string;
  requestId?: string;
  notBefore?: string;
  issuedAt?: string;
  expirationTime?: string;
  resources?: string[];
}

export interface WalletConnectAdapterConfig {
  /**
   * Your application's WalletConnect (Reown) project id, from https://dashboard.reown.com (required).
   * Empty or placeholder values throw `WalletConnectSetupError`.
   */
  projectId: string;
  /** dApp metadata shown to the wallet during pairing. */
  metadata?: {
    name: string;
    description: string;
    url: string;
    icons: string[];
  };
  /**
   * Called with the WalletConnect pairing URI. Wire this to the connect modal's
   * QR UI (mirrors how adapter-loop surfaces its pairing QR). The official
   * adapter fires it once the session proposal is created.
   */
  onUri?: (uri: string) => void;
  /** Optional SIWX request triggered after the session is established. */
  signInWithCanton?: SignInWithCantonParams;
  /** Callback for the SIWX result. */
  onSignInWithCanton?: (result: unknown) => void;
  /**
   * Optional explicit CAIP-2 chain override. If unset, the chain is derived
   * from the PartyLayer-configured network (`ctx.network`): 'devnet' →
   * 'canton:devnet', 'testnet' → 'canton:testnet', 'mainnet' →
   * 'canton:mainnet', the ids the official dApp SDK and Canton wallets register.
   * Canton WalletConnect chain ids are wallet-defined, so set this when your
   * wallet registers another id (for example 'canton:production'). A wallet that
   * reports exactly this chain is treated as being on the configured network.
   */
  chainId?: string;
}

/** What `walletConnect({ projectId })` from `@partylayer/adapter-walletconnect` returns. */
export interface WalletConnectOption extends WalletConnectAdapterConfig {
  /** Builds the connection from the final settings. Provided by `walletConnect()`. */
  createAdapter: (config: WalletConnectAdapterConfig) => WalletAdapter;
}
