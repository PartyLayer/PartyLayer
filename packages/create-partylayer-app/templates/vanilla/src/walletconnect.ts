// WalletConnect support: QR connections to mobile Canton wallets. It uses your own
// project id (see .env.example). Without one the WalletConnect row stays hidden
// and development builds log how to enable it.
import { walletConnect as enableWalletConnect } from '@partylayer/adapter-walletconnect';

const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;
export const walletConnect = projectId ? enableWalletConnect({ projectId }) : undefined;
