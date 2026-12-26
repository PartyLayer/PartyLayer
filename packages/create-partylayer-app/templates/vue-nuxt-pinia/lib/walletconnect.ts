// WalletConnect support: QR connections to mobile Canton wallets. It uses your own
// project id (NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID, see .env.example). Without one
// the WalletConnect entry stays hidden and development builds log how to enable it.
import { walletConnect } from '@partylayer/adapter-walletconnect';

export function walletConnectOption(projectId: string) {
  return projectId ? walletConnect({ projectId }) : undefined;
}
