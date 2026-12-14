/** Shared bindings without loading the browser DiscoveryClient implementation. */
import type { AdapterContext, WalletAdapter } from '@partylayer/core';
import type { NativeConnectionOwner } from './native-owner';

export const nativeOwnerBindings = new WeakMap<object, NativeConnectionOwner>();
export const nativeAdapterCopies = new WeakMap<object, () => WalletAdapter>();

/**
 * Disconnect through the connection owner. The owner has already ended the
 * session when the wallet's own revoke call fails (an expired token, an
 * unreachable gateway, a hanging call), so the disconnect resolves and the
 * failure is reported through the logger instead of thrown.
 */
export async function disconnectThroughOwner(
  owner: Pick<NativeConnectionOwner, 'disconnect'>,
  walletId: string,
  ctx?: AdapterContext,
): Promise<void> {
  try {
    await owner.disconnect();
  } catch (error) {
    ctx?.logger?.warn(
      `[PartyLayer] ${walletId}: the wallet could not revoke its session on disconnect; the session was ended locally.`,
      { walletId, error: error instanceof Error ? error.message : String(error) },
    );
  }
}

/**
 * Errors a wallet raised to say its session is over (an explicit
 * `isConnected: false`, another party or network than the saved one, no
 * primary party). Anything else that fails a silent restore only means the
 * wallet could not be asked yet.
 */
export const sessionEndedErrors = new WeakSet<object>();

const SESSION_END_CODES = [401, 403, 4100, 4900];

/**
 * Whether a failed silent restore proves the saved session is over, so it may
 * be deleted. An unreachable wallet (offline, a slow gateway, a script that did
 * not load) does not: the saved session is kept and checked again later.
 */
export function restoreFailureEndsSession(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (sessionEndedErrors.has(error)) return true;
  const value = error as { code?: unknown; error?: { code?: unknown } };
  if (value.code === 'SESSION_EXPIRED') return true;
  return [value.code, value.error?.code].some((code) => typeof code === 'number' && SESSION_END_CODES.includes(code));
}
