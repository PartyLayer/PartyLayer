/**
 * CAIP-2 Network Identity Utilities
 *
 * All CIP-0103 network identifiers use CAIP-2 format: "namespace:reference"
 * e.g. "canton:da-mainnet", "canton:da-devnet"
 *
 * Reference: https://github.com/ChainAgnostic/CAIPs/blob/main/CAIPs/caip-2.md
 */

import type { CIP0103Network } from './cip0103-types';

// ─── Well-known Canton CAIP-2 Network IDs ───────────────────────────────────

export const CANTON_NETWORKS: Record<string, string> = {
  mainnet: 'canton:da-mainnet',
  testnet: 'canton:da-testnet',
  devnet: 'canton:da-devnet',
  local: 'canton:da-local',
};

// ─── Reverse lookup ─────────────────────────────────────────────────────────

const CAIP2_TO_SHORT: Record<string, string> = Object.fromEntries(
  Object.entries(CANTON_NETWORKS).map(([short, full]) => [full, short]),
);

/**
 * Convert a legacy PartyLayer NetworkId (e.g. "devnet") or already-CAIP-2
 * string to a CIP-0103 Network object.
 *
 * @throws {Error} if the resulting network ID is not valid CAIP-2
 */
export function toCAIP2Network(networkId: string): CIP0103Network {
  let result: string;

  if (networkId.includes(':')) {
    // Already CAIP-2 format
    result = networkId;
  } else {
    // Map well-known short names, and the bare environment labels wallets
    // report (Console's CANTON_NETWORK_DEV), to the canonical id: prefixing a
    // label would make an id no comparison recognizes.
    const caip2 = CANTON_NETWORKS[networkId] ?? BARE_NETWORK_ALIASES.get(networkId);
    result = caip2 ?? `canton:${networkId}`;
  }

  if (!isValidCAIP2(result)) {
    throw new Error(
      `Invalid CAIP-2 network identifier: "${result}". Expected format: "namespace:reference"`,
    );
  }

  return { networkId: result };
}

/**
 * Extract the short network name from a CAIP-2 ID.
 * Returns the original string if no reverse mapping exists.
 */
export function fromCAIP2Network(caip2: string): string {
  const short = CAIP2_TO_SHORT[caip2];
  if (short) return short;

  // Extract reference part after ':'
  const colonIndex = caip2.indexOf(':');
  return colonIndex >= 0 ? caip2.slice(colonIndex + 1) : caip2;
}

/**
 * Validate that a string conforms to CAIP-2 format.
 *
 * CAIP-2 format: namespace:reference
 * - namespace: [-a-z0-9]{3,8}
 * - reference: [-_a-zA-Z0-9]{1,32}
 */
export function isValidCAIP2(networkId: string): boolean {
  return /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/.test(networkId);
}

// ─── Network mismatch detection ─────────────────────────────────────────────

/** The recognized, well-known Canton CAIP-2 ids (e.g. canton:da-mainnet). */
const KNOWN_CAIP2 = new Set(Object.values(CANTON_NETWORKS));

// Other names wallets report for the same Canton environments. Compare the
// equivalents locally while preserving the wallet's wire identifier.
const CANTON_NETWORK_ALIASES = new Map([
  // CAIP-2 references reported by Send Connect, the official dApp SDK's
  // WalletConnect default and other CIP-0103 wallets.
  ['canton:devnet', CANTON_NETWORKS.devnet],
  ['canton:testnet', CANTON_NETWORKS.testnet],
  ['canton:mainnet', CANTON_NETWORKS.mainnet],
  // Short environment names some CIP-0103 wallets report (`dev`, `test`,
  // `main`). Only these three: any other name stays unrecognized.
  ['canton:dev', CANTON_NETWORKS.devnet],
  ['canton:test', CANTON_NETWORKS.testnet],
  ['canton:main', CANTON_NETWORKS.mainnet],
  // Console's environment labels (account.networkId / getActiveNetwork().id).
  // @console-wallet/dapp-sdk 2.2.8 dist/esm/types/token.types.js:6-14 maps
  // CANTON_NETWORK_DEV -> canton:devnet, CANTON_NETWORK_TEST -> canton:testnet and
  // CANTON_NETWORK -> canton:mainnet. CANTON_NETWORK is mainnet, not a neutral label.
  ['CANTON_NETWORK_DEV', CANTON_NETWORKS.devnet],
  ['CANTON_NETWORK_TEST', CANTON_NETWORKS.testnet],
  ['CANTON_NETWORK', CANTON_NETWORKS.mainnet],
]);

/** The aliases above that are bare labels rather than CAIP-2 ids. */
const BARE_NETWORK_ALIASES = new Map([...CANTON_NETWORK_ALIASES].filter(([name]) => !name.includes(':')));

function comparableNetworkId(networkId: string): string {
  const alias = CANTON_NETWORK_ALIASES.get(networkId);
  if (alias) return alias;
  const id = toCAIP2Network(networkId).networkId;
  // A bare label already converted to CAIP-2 form (`canton:CANTON_NETWORK_DEV`)
  // by older code or a stored record names the same environment.
  const label = id.startsWith('canton:') ? BARE_NETWORK_ALIASES.get(id.slice('canton:'.length)) : undefined;
  return CANTON_NETWORK_ALIASES.get(id) ?? label ?? id;
}

/**
 * Whether `networkId` normalizes to a recognized, well-known Canton network
 * (mainnet/testnet/devnet/local, in short or CAIP-2 form). `canton:unknown`,
 * other-namespace ids, and unparseable values are NOT recognized.
 *
 * Used by the SDK's discovery-adapter bridge to decide whether a
 * wallet-reported network is trustworthy or should fall back to the dApp's
 * configured network (so an unrecognized report like `canton:unknown` never
 * overrides a known `ctx.network`).
 */
export function isRecognizedNetwork(networkId: string): boolean {
  try {
    return KNOWN_CAIP2.has(comparableNetworkId(networkId));
  } catch {
    return false;
  }
}

/**
 * Detect a DIFFERENT-network mismatch between an `expected` (dApp-configured)
 * and `actual` (wallet-reported) network.
 *
 * Normalize short names and known Canton aliases to CAIP-2 for comparison.
 *   - EQUAL  → `null` (no mismatch) — same network, INCLUDING two equal
 *     unrecognized values (e.g. both `canton:unknown`). This protects a
 *     legitimate same-network restore from a false positive.
 *   - UNEQUAL → mismatch. This INCLUDES a recognized network vs an
 *     unrecognized-but-different one (e.g. `canton:da-mainnet` vs
 *     `canton:unknown`): we do NOT fail open. A wallet reporting an unknown
 *     network that differs from the dApp's configured network is treated as a
 *     mismatch (refused under enforcement), not silently accepted.
 *
 * Unparseable inputs fall back to a RAW string comparison (same equality rule),
 * so an exotic-but-different network can never slip through as "no mismatch".
 *
 * NOTE: this is intentionally stricter than the prior behavior, which returned
 * `null` whenever either side was not a well-known CAIP-2 id (a fail-open that
 * let a wallet on an unknown network silently restore/transact against a
 * different configured network — the `canton:unknown` case observed with
 * popup/remote wallets). The SDK feeds this a recognized network on the normal
 * path (see the bridge's network capture), so the legitimate same-network flow
 * stays silent.
 */
export function detectNetworkMismatch(
  expected: string,
  actual: string,
): { expected: string; actual: string } | null {
  const normalize = (v: string): string => {
    try {
      return comparableNetworkId(v);
    } catch {
      return v; // unparseable → compare raw (never fail open on difference)
    }
  };
  const ne = normalize(expected);
  const na = normalize(actual);
  return ne === na ? null : { expected: ne, actual: na };
}

// ─── Reading the network a wallet reports ───────────────────────────────────

/**
 * Whether a wallet's network report says only that the wallet does not know its
 * network (`canton:unknown`, or an empty value). Such a report carries no
 * information: it neither confirms nor contradicts the dApp's network.
 */
export function isUnknownNetworkReport(networkId: unknown): boolean {
  if (typeof networkId !== 'string') return true;
  const value = networkId.trim().toLowerCase();
  return value === '' || value === 'unknown' || value === 'canton:unknown';
}

/** The network to record for a wallet session, and whether the wallet reported it. */
export interface WalletNetworkReading {
  /**
   * The wallet's own network whenever it reported one: the first recognized
   * report, else the first unrecognized one, verbatim. `fallback` only when the
   * wallet reported nothing usable.
   */
  network: string;
  /** False when nothing usable was reported and `network` is the fallback. */
  reported: boolean;
}

/**
 * Pick the network a wallet session is on from the wallet's own reports (for
 * example `status().network.networkId`, `getPrimaryAccount().networkId`,
 * `getActiveNetwork()`), in order of preference.
 *
 * A recognized report wins. Failing that, an UNRECOGNIZED report is returned as
 * is, never replaced by `fallback`: a wallet that names a network the SDK cannot
 * map is not on the dApp's network as far as anyone can tell, and
 * `detectNetworkMismatch` then reports it instead of the session silently
 * claiming the dApp's network. Only when the wallet reported nothing usable
 * (no value, or `canton:unknown`) is `fallback` used, with `reported: false`.
 */
export function resolveReportedNetwork(
  reports: readonly unknown[],
  fallback: string,
): WalletNetworkReading {
  const values = reports.filter(
    (value): value is string => typeof value === 'string' && !isUnknownNetworkReport(value),
  );
  const network = values.find(isRecognizedNetwork) ?? values[0];
  return network === undefined ? { network: fallback, reported: false } : { network, reported: true };
}
