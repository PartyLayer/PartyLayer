/**
 * Built-in wallet adapters
 *
 * The adapter classes PartyLayer ships, re-exported for applications that
 * register adapters themselves. `createPartyLayer()` does not use this module:
 * it registers its defaults from `default-wallets.ts`, which loads Cantor8 on
 * demand, so a dApp that only creates a client does not bundle classes it
 * never uses.
 */

import type { WalletAdapter } from '@partylayer/core';
import { ConsoleAdapter as ConsoleAdapterClass } from '@partylayer/adapter-console';
import type {
  ConsoleAdapterConfig as ConsoleAdapterClassConfig,
  ConsoleConnectionTarget as ConsoleAdapterTarget,
} from '@partylayer/adapter-console';
import { LoopAdapter as LoopAdapterClass } from '@partylayer/adapter-loop';
import { Cantor8Adapter } from '@partylayer/adapter-cantor8';
import { NightlyAdapter as NightlyAdapterClass } from '@partylayer/adapter-nightly';
import { SendAdapter as SendAdapterClass } from '@partylayer/adapter-send';

// Note: BronAdapter requires OAuth config and is not included by default.
// Import it separately: import { BronAdapter } from '@partylayer/adapter-bron';

/**
 * Get the legacy built-in adapters
 *
 * Returns new instances of the legacy, configuration-free adapters, for an
 * application that passes its own `adapters` list. Such a client does not run
 * the registry loaders, so these are the only way it reaches the wallets below.
 * `createPartyLayer()` without `adapters` registers none of them: it connects
 * Loop through Loop's own CIP-0103 provider and Cantor8 on demand, where the
 * registry lists them for the client's network.
 *
 * Included adapters (returned by this function):
 * - LoopAdapter (deprecated): 5N Loop mobile/web wallet
 * - Cantor8Adapter: Cantor8 wallet with deep link transport
 *
 * Served via the generic CIP-0103 announce path (registry transport:'announce'),
 * for every client including one with its own `adapters` list, NOT in this list:
 * - Console Wallet (browser extension). `ConsoleAdapter` is deprecated.
 * - Send Connect (passkey / WebAuthn-PRF browser extension). `SendAdapter` is
 *     deprecated.
 * - Nightly (browser extension). `NightlyAdapter` is deprecated.
 *
 * Note: BronAdapter is NOT included by default because it requires OAuth configuration.
 * To use Bron with the full default catalog, set config.bron; no separate install is needed.
 */
export function getBuiltinAdapters(): WalletAdapter[] {
  return [
    new LoopAdapterClass(), // 5N Loop - QR code / popup (deprecated adapter)
    new Cantor8Adapter(),   // Cantor8 - deep link transport
  ];
}

/**
 * Built-in adapter classes (for advanced usage)
 */
export { Cantor8Adapter };

/**
 * @deprecated The default client connects Loop through Loop's own CIP-0103
 * provider (the generic discovery path). To keep the old path during the
 * deprecation window, pass `new LoopAdapter()` in `adapters` or
 * `additionalAdapters`; it then shadows the default path, and the two never
 * both initialize Loop on one page.
 */
export const LoopAdapter = LoopAdapterClass;
/** @deprecated See {@link LoopAdapter}: the default client connects Loop through Loop's own CIP-0103 provider. */
export type LoopAdapter = LoopAdapterClass;

/**
 * @deprecated The default client connects Nightly through the generic CIP-0103
 * announce path (Canton Mainnet). Nightly extension 1.51.54 and later no
 * longer has the methods this adapter submits and transfers with. Passing
 * `new NightlyAdapter()` in `adapters` or `additionalAdapters` still shadows
 * the generic path, for connect, signMessage and ledgerApi only.
 */
export const NightlyAdapter = NightlyAdapterClass;
/** @deprecated See {@link NightlyAdapter}: the default client connects Nightly through the generic CIP-0103 announce path. */
export type NightlyAdapter = NightlyAdapterClass;

/** @deprecated use the default client; Send connects through the generic CIP-0103 announce path */
export const SendAdapter = SendAdapterClass;
/** @deprecated use the default client; Send connects through the generic CIP-0103 announce path */
export type SendAdapter = SendAdapterClass;

/** @deprecated use the default client; Console connects through the generic CIP-0103 announce path */
export const ConsoleAdapter = ConsoleAdapterClass;
/** @deprecated use the default client; Console connects through the generic CIP-0103 announce path */
export type ConsoleAdapter = ConsoleAdapterClass;
/** @deprecated use the default client; Console connects through the generic CIP-0103 announce path */
export type ConsoleAdapterConfig = ConsoleAdapterClassConfig;
/** @deprecated use the default client; Console connects through the generic CIP-0103 announce path */
export type ConsoleConnectionTarget = ConsoleAdapterTarget;

/**
 * Re-export BronAdapter for convenience (requires config)
 *
 * @example
 * ```typescript
 * import { BronAdapter } from '@partylayer/sdk';
 *
 * const client = createPartyLayer({
 *   // ... config
 *   adapters: [
 *     ...getBuiltinAdapters(),
 *     new BronAdapter({
 *       auth: { clientId: '...', redirectUri: '...', ... },
 *       api: { baseUrl: '...', getAccessToken: async () => '...' },
 *     }),
 *   ],
 * });
 * ```
 */
export { BronAdapter } from '@partylayer/adapter-bron';
export type { BronAdapterConfig, BronAuthConfig, BronApiConfig } from '@partylayer/adapter-bron';
