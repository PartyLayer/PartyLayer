'use client';

import { useMemo, useRef } from 'react';
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { createWalletLedgerReader, createApplicationLedgerReader, type ApplicationLedgerReaderOptions, type WalletHoldingsSnapshot, type WalletHoldingsV2Snapshot, type WalletLedgerReader, type WalletLedgerReaderOptions } from '@partylayer/sdk';
import { detectNetworkMismatch, toCAIP2Network } from '@partylayer/core';
import { usePartyLayerContext } from './context';

let serial = 0;
const sources = new WeakMap<object, number>();
function sourceId(client: object) {
  let id = sources.get(client);
  if (id === undefined) { id = ++serial; sources.set(client, id); }
  return id;
}

/**
 * How long a holdings snapshot counts as fresh by default: 30 seconds.
 *
 * Every wallet read is two calls to the wallet's ledger proxy (ledger end, then
 * active contracts), and a proxy may rate limit them (`RATE_LIMITED`). With
 * TanStack Query's own default (`staleTime: 0`) every component mount, focus
 * and reconnect read again. Holdings change only when a transaction for the
 * party commits; refetch after your own transaction completes, and pass a
 * shorter `staleTime` or a `refetchInterval` if you need faster updates.
 */
const WALLET_HOLDINGS_STALE_TIME_MS = 30_000;

export interface UseWalletTokenHoldingsParameters extends WalletLedgerReaderOptions {
  holdingInterfaceId: string;
  /** Optional same-origin, server-authorized transport instead of wallet ledgerApi. */
  application?: Pick<ApplicationLedgerReaderOptions, 'endpoint' | 'sourceId' | 'origin' | 'fetch'>;
  /**
   * TanStack Query options. Previous-account placeholder/initial data and custom
   * query functions are intentionally excluded. Defaults that differ from
   * TanStack's: `staleTime` 30 000 ms
   * and `refetchOnWindowFocus: false`, so mounts and tab switches do not read
   * the wallet's ledger proxy again. Failed reads are never retried.
   */
  query?: Pick<UseQueryOptions<WalletHoldingsSnapshot, Error>, 'staleTime' | 'gcTime' | 'refetchInterval' | 'refetchOnWindowFocus'> & { enabled?: boolean };
}

export interface UseWalletTokenHoldingsV2Parameters extends Omit<UseWalletTokenHoldingsParameters, 'holdingInterfaceId' | 'query'> {
  holdingV2InterfaceId: string;
  query?: Pick<UseQueryOptions<WalletHoldingsV2Snapshot, Error>, 'staleTime' | 'gcTime' | 'refetchInterval' | 'refetchOnWindowFocus'> & { enabled?: boolean };
}

/**
 * Ready, authenticated holdings read via the connected wallet's CIP-0103
 * ledgerApi. Reads are cached for 30 seconds and not repeated on window focus
 * unless `query` says otherwise; a rate limited read fails with `RATE_LIMITED`.
 */
export function useWalletTokenHoldings(parameters: UseWalletTokenHoldingsParameters) {
  return useScopedHoldings(parameters, 'v1', (reader, signal) => reader.readHoldings(signal));
}

/** Explicit HoldingV2 read. Preserves managed account identity; returns owned accounts only. */
export function useWalletTokenHoldingsV2(parameters: UseWalletTokenHoldingsV2Parameters) {
  return useScopedHoldings(parameters, 'v2', (reader, signal) => reader.readHoldingsV2(signal));
}

function useScopedHoldings<T extends WalletHoldingsSnapshot | WalletHoldingsV2Snapshot>(
  { query, application, ...options }: WalletLedgerReaderOptions & {
    application?: UseWalletTokenHoldingsParameters['application'];
    query?: Pick<UseQueryOptions<T, Error>, 'staleTime' | 'gcTime' | 'refetchInterval' | 'refetchOnWindowFocus'> & { enabled?: boolean };
  },
  version: 'v1' | 'v2',
  readSnapshot: (reader: WalletLedgerReader, signal: AbortSignal) => Promise<T>,
) {
  const { client, session } = usePartyLayerContext();
  const { networkId, holdingInterfaceId, holdingV2InterfaceId, holdingQueryInterfaceId, holdingV2QueryInterfaceId, timeoutMs, maxContracts } = options;
  // An inline `application` object or `fetch` is new on every render. The
  // reader and the query key depend only on its values, and a read calls the
  // latest `fetch`, so a rerender never starts another read.
  const fetchRef = useRef(application?.fetch);
  fetchRef.current = application?.fetch;
  const hasApplication = Boolean(application);
  const endpoint = application?.endpoint;
  const applicationSourceId = application?.sourceId;
  const origin = application?.origin;
  const customFetch = Boolean(application?.fetch);
  const reader = useMemo(() => {
    if (!client) return null;
    const config = { networkId, holdingInterfaceId, holdingV2InterfaceId, holdingQueryInterfaceId, holdingV2QueryInterfaceId, timeoutMs, maxContracts };
    if (!hasApplication) return createWalletLedgerReader(client, config);
    const fetch: typeof globalThis.fetch | undefined = customFetch
      ? (input, init) => (fetchRef.current ?? globalThis.fetch)(input, init)
      : undefined;
    return createApplicationLedgerReader(client, { ...config, endpoint: endpoint as string, sourceId: applicationSourceId as string, origin, fetch });
  }, [client, networkId, holdingInterfaceId, holdingV2InterfaceId, holdingQueryInterfaceId, holdingV2QueryInterfaceId, timeoutMs, maxContracts,
    hasApplication, endpoint, applicationSourceId, origin, customFetch]);
  const activeNetwork = session ? toCAIP2Network(session.network).networkId : null;
  const onExpectedNetwork = Boolean(activeNetwork && !detectNetworkMismatch(networkId, activeNetwork));
  const result = useQuery<T, Error>({
    ...query,
    // Each read is two wallet ledger proxy calls, which a wallet may rate
    // limit: fresh for 30 s and no refetch on focus, unless the app says so.
    staleTime: query?.staleTime ?? WALLET_HOLDINGS_STALE_TIME_MS,
    refetchOnWindowFocus: query?.refetchOnWindowFocus ?? false,
    queryKey: ['partylayer', 'wallet-holdings', client ? sourceId(client) : null, session?.sessionId ?? null,
      session?.walletId ?? null, session?.partyId ?? null, activeNetwork, networkId, holdingInterfaceId, maxContracts ?? 1000,
      application?.endpoint ?? null, application?.sourceId ?? null, version, holdingV2InterfaceId ?? null,
      application?.origin ?? null, customFetch ? 'custom-fetch' : null,
      holdingQueryInterfaceId ?? null, holdingV2QueryInterfaceId ?? null],
    queryFn: ({ signal }) => { if (!reader) throw new Error('PartyLayer client is not ready'); return readSnapshot(reader, signal); },
    enabled: Boolean(client && session && !session.networkMismatch && onExpectedNetwork) && query?.enabled !== false,
    // A failing authorization, schema or snapshot check must not be hidden by retries.
    retry: false,
  });
  // Mask stale data on disconnect/mismatch even if a consumer manually refetches a disabled query.
  const snapshot = session && !session.networkMismatch && onExpectedNetwork && result.data?.partyId === String(session.partyId) &&
    result.data.walletId === String(session.walletId) && result.data.networkId === networkId ? result.data : undefined;
  return { ...result, data: snapshot, snapshot, holdings: snapshot?.holdings as T['holdings'] | undefined };
}
