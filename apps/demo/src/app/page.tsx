import type { Metadata } from 'next';
import HomeContent from './content';
import { getLandingWallets, getPackageFacts, getRegistryCardSummary } from '../lib/landing-registry';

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

// Read on the server at build time: the wallet list (stable, plus any wallet
// only in beta), the Registry-Backed card's summary and the quickstart's
// package facts. Only these fields
// reach the browser, never a manifest file.
const wallets = getLandingWallets();
const registryCard = getRegistryCardSummary();
const packages = getPackageFacts();

export default function HomePage() {
  return <HomeContent registryCard={registryCard} wallets={wallets} packages={packages} />;
}
