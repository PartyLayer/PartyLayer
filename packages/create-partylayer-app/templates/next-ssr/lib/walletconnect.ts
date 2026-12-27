// WalletConnect support: QR connections to mobile Canton wallets. It uses your own
// project id (see .env.example). Without one the WalletConnect row stays hidden
// and development builds log how to enable it. Next.js inlines NEXT_PUBLIC_*
// values at build time.
import { walletConnect as enableWalletConnect } from '@partylayer/adapter-walletconnect';

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
export const walletConnect = projectId ? enableWalletConnect({ projectId }) : undefined;
