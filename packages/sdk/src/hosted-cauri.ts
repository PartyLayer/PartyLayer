import { cauriAdapterFactory } from '@lithiumdigital/cauri-dapp-sdk';
import type { OfficialAdapterFactory, OfficialProvider, OfficialProviderAdapter } from '@partylayer/core';
import { explicitlyDisconnected, liveConnection } from './connection-result';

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

export const cauriHostedAdapterFactory: OfficialAdapterFactory = {
  providerId: 'cauri',
  create(host) {
    const official = cauriAdapterFactory.create(host) as unknown as OfficialProviderAdapter;
    return {
      providerId: official.providerId,
      name: official.name,
      type: official.type,
      icon: official.icon,
      detect: () => official.detect(),
      provider: () => confirmApprovedSession(official.provider()),
      restore: async () => {
        const restored = await official.restore?.();
        return restored ? confirmApprovedSession(restored) : null;
      },
      teardown: () => official.teardown?.(),
    };
  },
};
