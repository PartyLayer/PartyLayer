'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PartyLayerKit } from '@partylayer/react';
import { createCookieStorage } from '@partylayer/session';

// WalletConnect needs your own project id (see .env.example). Next.js inlines
// NEXT_PUBLIC_* values at build time. Without one the WalletConnect row stays
// hidden and development builds log how to enable it.
const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
const walletConnect = walletConnectProjectId ? { projectId: walletConnectProjectId } : undefined;

/**
 * Client provider boundary. cookieStorage on the client uses document.cookie
 * (synchronous, flash-free), the SAME cookie the server reads in lib/session.ts,
 * so server HTML and client hydration agree.
 *
 * The QueryClient is created with useState so each browser client gets one stable
 * instance (never shared across server requests), the SSR-safe pattern for the
 * App Router. PartyLayer's data hooks (@partylayer/react/query) read this client;
 * the base session surface works without it, but it is set up so the query hooks
 * are ready when you reach for them.
 */
export function Providers({ children }: { children: ReactNode }) {
  const storage = useMemo(() => createCookieStorage(), []);
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <PartyLayerKit
        network="devnet"
        appName="{{PROJECT_NAME}}"
        sessionOptions={{ storage }}
        walletConnect={walletConnect}
      >
        {children}
      </PartyLayerKit>
    </QueryClientProvider>
  );
}
