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
import { LoopAdapter } from '@partylayer/adapter-loop';
import { Cantor8Adapter } from '@partylayer/adapter-cantor8';
import { NightlyAdapter } from '@partylayer/adapter-nightly';
import { SendAdapter as SendAdapterClass } from '@partylayer/adapter-send';

// Note: BronAdapter requires OAuth config and is not included by default.
// Import it separately: import { BronAdapter } from '@partylayer/adapter-bron';

/**
 * Get all built-in adapters
 *
 * Returns new instances of the legacy, configuration-free adapters, for an
 * application that passes its own `adapters` list and wants to keep them.
 * `createPartyLayer()` without `adapters` registers the same wallets itself:
 * Loop and Nightly when the client is created, and Cantor8 on demand, when the
 * registry lists it for the client's network.
 *
 * Included adapters (returned by this function):
 * - LoopAdapter: 5N Loop mobile/web wallet
 * - Cantor8Adapter: Cantor8 wallet with deep link transport
 * - NightlyAdapter: Nightly multichain wallet with Canton support
 *
 * Served via the generic CIP-0103 announce path (registry transport:'announce'),
 * NOT in this default list:
 * - Console Wallet (browser extension). `ConsoleAdapter` is deprecated.
 * - Send Connect (passkey / WebAuthn-PRF browser extension). `SendAdapter` is
 *     deprecated.
 *
 * Note: BronAdapter is NOT included by default because it requires OAuth configuration.
 * To use Bron with the full default catalog, set config.bron; no separate install is needed.
 */
export function getBuiltinAdapters(): WalletAdapter[] {
  return [
    new LoopAdapter(),      // 5N Loop - QR code / popup
    new Cantor8Adapter(),   // Cantor8 - deep link transport
    new NightlyAdapter(),   // Nightly - multichain wallet (injected)
  ];
}

/**
 * Built-in adapter classes (for advanced usage)
 */
export { LoopAdapter, Cantor8Adapter, NightlyAdapter };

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
