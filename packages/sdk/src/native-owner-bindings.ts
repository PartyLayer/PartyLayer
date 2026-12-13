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
