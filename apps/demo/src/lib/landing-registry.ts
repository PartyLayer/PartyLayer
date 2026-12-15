/**
 * Server side of the landing page's wallet data: reads the bundled stable and
 * beta manifests at build time. Import this only from server components (the
 * landing page.tsx); the client gets the small summaries below as props, so
 * neither manifest ships to the browser.
 */
import stableRegistry from '../../../../registry/v1/stable/registry.json';
import betaRegistry from '../../../../registry/v1/beta/registry.json';
import { mergeRegistryWallets, type LandingWallet, type RegistryEntryInput } from './landing-wallets';
import type { RegistryCardSummary } from './demo-registry';
import reactPackage from '../../../../packages/react/package.json';
import sdkPackage from '../../../../packages/sdk/package.json';

/** Every wallet the landing page lists: stable, plus any wallet only in beta. */
export function getLandingWallets(): LandingWallet[] {
  return mergeRegistryWallets(
    stableRegistry.wallets as RegistryEntryInput[],
    betaRegistry.wallets as RegistryEntryInput[],
  );
}

/** The Registry-Backed card: the stable registry's header and first entry. */
export function getRegistryCardSummary(): RegistryCardSummary {
  const first = stableRegistry.wallets[0] as RegistryEntryInput;
  return {
    path: 'registry.partylayer.xyz/v1/stable/registry.json',
    schemaVersion: stableRegistry.metadata.schemaVersion,
    channel: stableRegistry.metadata.channel,
    sequence: stableRegistry.metadata.sequence,
    publishedAt: stableRegistry.metadata.publishedAt,
    wallets: stableRegistry.wallets.length,
    entry: {
      id: first.id,
      name: first.name,
      supportedNetworks: first.supportedNetworks ?? [],
      transport: first.adapter?.transport,
      native: first.cip0103?.native === true,
    },
  };
}

/** What an install step in the quickstart shows of a package. */
export interface PackageFact {
  readonly name: string;
  readonly version: string;
  /** The @partylayer packages it depends on, adapters aside. */
  readonly includes: readonly string[];
  /** How many @partylayer/adapter-* packages it depends on. */
  readonly adapters: number;
  readonly peers: readonly (readonly [string, string])[];
}
export type PackageFacts = { readonly react: PackageFact; readonly sdk: PackageFact };

function packageFact(pkg: { name: string; version: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }): PackageFact {
  const own = Object.keys(pkg.dependencies ?? {}).filter(name => name.startsWith('@partylayer/')).sort();
  return {
    name: pkg.name,
    version: pkg.version,
    includes: own.filter(name => !name.startsWith('@partylayer/adapter-')),
    adapters: own.filter(name => name.startsWith('@partylayer/adapter-')).length,
    peers: Object.entries(pkg.peerDependencies ?? {}),
  };
}

/** The quickstart's install facts, read from the packages' package.json. */
export function getPackageFacts(): PackageFacts {
  return { react: packageFact(reactPackage), sdk: packageFact(sdkPackage) };
}
