import { cauriAdapterFactory } from '@lithiumdigital/cauri-dapp-sdk';
import type { OfficialAdapterFactory, OfficialProvider, OfficialProviderAdapter } from '@partylayer/core';
import { explicitlyDisconnected, liveConnection } from './connection-result';
import { guardHostedProvider, isAuthSuccess } from './hosted-window';

function confirmApprovedSession(official: OfficialProvider): OfficialProvider {
  return {
    request: async (args) => {
      const result = await official.request(args);
      if (args.method !== 'connect' || !explicitlyDisconnected(result)) return result;
      // The vendor SDK resolves connect only after the popup's approval. Its
      // returned flags come from the earlier, pre-approval session creation.
      // A live probe must confirm this same provider has actually connected.
      return liveConnection(await official.request({ method: 'status' })) ?? result;
    },
    on: (event, listener) => official.on(event, listener),
    emit: (event, ...args) => official.emit(event, ...args),
    removeListener: (event, listener) => official.removeListener(event, listener),
  };
}

/**
 * Cauri 0.2 creates the command with `prepareExecute` before it shows the
 * approval window, then reports a closed window or an approval deadline as
 * 4001 (`reason` popup_closed / timeout). Neither proves the command did not
 * run. An explicit wallet refusal (`rejected`) and a reported failure still do.
 */
function guardCauri(official: OfficialProvider, origin: string): OfficialProvider {
  return guardHostedProvider(confirmApprovedSession(official), {
    walletId: 'cauri',
    origin,
    approved: isAuthSuccess,
    maySubmit: (error) => {
      const reason = (error as { reason?: unknown } | null)?.reason;
      return reason === 'popup_closed' || reason === 'timeout';
    },
  });
}

export const cauriHostedAdapterFactory: OfficialAdapterFactory = {
  providerId: 'cauri',
  create(host) {
    const official = cauriAdapterFactory.create(host) as unknown as OfficialProviderAdapter;
    const origin = new URL(host).origin;
    return {
      providerId: official.providerId,
      name: official.name,
      type: official.type,
      icon: official.icon,
      detect: () => official.detect(),
      provider: () => guardCauri(official.provider(), origin),
      restore: async () => {
        const restored = await official.restore?.();
        return restored ? guardCauri(restored, origin) : null;
      },
      teardown: () => official.teardown?.(),
    };
  },
};
