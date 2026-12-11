'use client';

import { useMemo } from 'react';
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

export interface UseWalletTokenHoldingsParameters extends WalletLedgerReaderOptions {
  holdingInterfaceId: string;
  /** Optional same-origin, server-authorized transport instead of wallet ledgerApi. */
  application?: Pick<ApplicationLedgerReaderOptions, 'endpoint' | 'sourceId' | 'origin' | 'fetch'>;
  /** Previous-account placeholder/initial data and custom query functions are intentionally excluded. */
  query?: Pick<UseQueryOptions<WalletHoldingsSnapshot, Error>, 'staleTime' | 'gcTime' | 'refetchInterval' | 'refetchOnWindowFocus'> & { enabled?: boolean };
}

export interface UseWalletTokenHoldingsV2Parameters extends Omit<UseWalletTokenHoldingsParameters, 'holdingInterfaceId' | 'query'> {
  holdingV2InterfaceId: string;
  query?: Pick<UseQueryOptions<WalletHoldingsV2Snapshot, Error>, 'staleTime' | 'gcTime' | 'refetchInterval' | 'refetchOnWindowFocus'> & { enabled?: boolean };
}

/** Ready, authenticated holdings read via the connected wallet's CIP-0103 ledgerApi. */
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
  const reader = useMemo(() => {
    if (!client) return null;
    const config = { networkId, holdingInterfaceId, holdingV2InterfaceId, holdingQueryInterfaceId, holdingV2QueryInterfaceId, timeoutMs, maxContracts };
    return application
      ? createApplicationLedgerReader(client, { ...config, ...application })
      : createWalletLedgerReader(client, config);
  }, [client, networkId, holdingInterfaceId, holdingV2InterfaceId, holdingQueryInterfaceId, holdingV2QueryInterfaceId, timeoutMs, maxContracts, application]);
  const activeNetwork = session ? toCAIP2Network(session.network).networkId : null;
  const onExpectedNetwork = Boolean(activeNetwork && !detectNetworkMismatch(networkId, activeNetwork));
  const result = useQuery<T, Error>({
    ...query,
    queryKey: ['partylayer', 'wallet-holdings', client ? sourceId(client) : null, session?.sessionId ?? null,
      session?.walletId ?? null, session?.partyId ?? null, activeNetwork, networkId, holdingInterfaceId, maxContracts ?? 1000,
      application?.endpoint ?? null, application?.sourceId ?? null, version, holdingV2InterfaceId ?? null,
      application?.origin ?? null, application?.fetch ? sourceId(application.fetch) : null,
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
