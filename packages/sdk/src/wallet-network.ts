/**
 * Read the network a CIP-0103 wallet is on, for the announce, discovery and
 * native-owner paths alike.
 */
import type { AdapterContext, CIP0103Provider } from '@partylayer/core';
import { isRecognizedNetwork, resolveReportedNetwork, type WalletNetworkReading } from '@partylayer/core';

/** The network id in a `getActiveNetwork` result: `{ networkId }`, Console's `{ id }`, or a bare string. */
function activeNetworkId(result: unknown): string | undefined {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return undefined;
  const value = result as { networkId?: unknown; id?: unknown };
  if (typeof value.networkId === 'string') return value.networkId;
  return typeof value.id === 'string' ? value.id : undefined;
}

export interface ReadWalletNetworkOptions {
  /** Wrap the `getActiveNetwork` call, for example to make it abortable. */
  wrap?: <T>(request: Promise<T>) => Promise<T>;
  /** Errors from `getActiveNetwork` that must propagate (identity loss, abort). Others are ignored. */
  rethrow?: (error: unknown) => boolean;
}

/**
 * Pick the wallet's network from what it already reported (`status`, the primary
 * account), asking `getActiveNetwork` (a mandatory CIP-0103 method) only when
 * those name no recognized network. An unrecognized network is kept as
 * reported, never replaced by `fallback`; `fallback` is used only when the
 * wallet reports nothing usable, with `reported: false`.
 */
export async function readWalletNetwork(
  provider: CIP0103Provider,
  reports: readonly unknown[],
  fallback: string,
  options: ReadWalletNetworkOptions = {},
): Promise<WalletNetworkReading> {
  const reading = resolveReportedNetwork(reports, fallback);
  if (reading.reported && isRecognizedNetwork(reading.network)) return reading;
  let active: string | undefined;
  try {
    const request = provider.request<unknown>({ method: 'getActiveNetwork' });
    active = activeNetworkId(await (options.wrap ? options.wrap(request) : request));
  } catch (error) {
    if (options.rethrow?.(error)) throw error;
    /* getActiveNetwork is unavailable; use what the wallet already reported. */
  }
  return resolveReportedNetwork([...reports, active], fallback);
}

/**
 * Say so when a wallet reported no usable network and the session records the
 * dApp's own network unverified. Tests may pass a context without a logger.
 */
export function warnUnreportedNetwork(ctx: Pick<AdapterContext, 'network'> & { logger?: AdapterContext['logger'] }, walletId: string): void {
  ctx.logger?.warn?.('Wallet reported no network; recording the configured network unverified', {
    walletId,
    network: ctx.network,
  });
}
