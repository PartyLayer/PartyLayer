import { GenericAnnounceAdapter, GenericDiscoveryAdapter } from '@partylayer/sdk';

/**
 * A stable, human-readable name for the adapter that serves a wallet: its
 * walletId plus the integration path. `constructor.name` is not usable for
 * this: a production build minifies it (to `e`, for example).
 */
export function describeAdapter(adapter: { walletId: unknown } | undefined | null): string | null {
  if (!adapter) return null;
  const path = adapter instanceof GenericAnnounceAdapter
    ? 'generic CIP-0103 announce'
    : adapter instanceof GenericDiscoveryAdapter
      ? 'generic provider adapter (Path B)'
      : 'bundled wallet adapter';
  return `${String(adapter.walletId)} (${path})`;
}
