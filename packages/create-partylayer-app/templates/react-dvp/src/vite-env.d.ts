/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** WalletConnect project id from https://dashboard.reown.com (optional; see .env.example). */
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string;
}
