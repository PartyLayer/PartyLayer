import type { Metadata } from 'next';
import HomeContent from './content';
import stableRegistry from '../../../../registry/v1/stable/registry.json';
import type { RegistryCardSummary } from '../lib/demo-registry';

const title = 'PartyLayer — Canton Wallet SDK & React Connect Kit';
const description =
  'CIP-0103 compliant Canton wallet integration. Install the React kit once for supported wallet runtimes, a branded Connect Wallet button, themes and typed APIs.';
// Next.js normalizes this to the origin with no trailing slash in the emitted
// <link rel="canonical">; Google treats the two forms as the same URL.
const url = 'https://partylayer.xyz/';

export const metadata: Metadata = {
  alternates: { canonical: url },
  openGraph: { title, description, url },
};

// Read on the server: the card shows the stable registry's real header and
// first entry without shipping the manifest to the browser.
const firstStable = stableRegistry.wallets[0] as {
  id: string;
  name: string;
  supportedNetworks?: string[];
  adapter?: { transport?: string };
  cip0103?: { native?: boolean };
};
const registryCard: RegistryCardSummary = {
  path: 'registry.partylayer.xyz/v1/stable/registry.json',
  schemaVersion: stableRegistry.metadata.schemaVersion,
  channel: stableRegistry.metadata.channel,
  sequence: stableRegistry.metadata.sequence,
  publishedAt: stableRegistry.metadata.publishedAt,
  wallets: stableRegistry.wallets.length,
  entry: {
    id: firstStable.id,
    name: firstStable.name,
    supportedNetworks: firstStable.supportedNetworks ?? [],
    transport: firstStable.adapter?.transport,
    native: firstStable.cip0103?.native === true,
  },
};

export default function HomePage() {
  return <HomeContent registryCard={registryCard} />;
}
