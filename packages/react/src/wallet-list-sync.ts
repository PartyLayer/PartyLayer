'use client';

/**
 * Keeps the TanStack wallet-list cache in step with the client: the list is
 * refetched when the client reports `wallets:changed` (a late-announcing
 * extension) or `registry:updated`, and dropped and reloaded when the app swaps
 * the client (for example devnet to mainnet), so a picker never shows the
 * previous network's wallets.
 */
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PartyLayerClient } from '@partylayer/sdk';
import { partyLayerKeys } from './query-keys';

export function useWalletListSync(client: PartyLayerClient): void {
  const queryClient = useQueryClient();
  const previous = useRef(client);

  useEffect(() => {
    if (previous.current !== client) {
      previous.current = client;
      void queryClient.resetQueries({ queryKey: partyLayerKeys.wallets() });
    }
  }, [client, queryClient]);

  useEffect(() => {
    if (typeof client.on !== 'function') return;
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: partyLayerKeys.wallets() }); };
    const offChanged = client.on('wallets:changed', refresh);
    const offUpdated = client.on('registry:updated', refresh);
    return () => {
      if (typeof offChanged === 'function') offChanged();
      if (typeof offUpdated === 'function') offUpdated();
    };
  }, [client, queryClient]);
}
