import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cantonCoinNetworks, type CantonCoinNetwork } from '../../../../lib/canton-coin-transfer';
import { TransferLab } from '../transfer-lab';

const networks = Object.keys(cantonCoinNetworks) as CantonCoinNetwork[];
const isNetwork = (value: string): value is CantonCoinNetwork => (networks as string[]).includes(value);

// Only the three Canton networks exist; any other segment is a 404.
export const dynamicParams = false;
export function generateStaticParams() {
  return networks.map(network => ({ network }));
}

export async function generateMetadata({ params }: { params: Promise<{ network: string }> }): Promise<Metadata> {
  const { network } = await params;
  if (!isNetwork(network)) return {};
  const { label } = cantonCoinNetworks[network];
  const title = `${label} Canton Coin transfer test · PartyLayer Kit`;
  const description = `Connect a ${label} wallet, approve a Canton Coin transfer of at most 1 CC, and verify the result on the ledger.`;
  const url = `https://partylayer.xyz/kit-demo/transfer/${network}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    // A tool that moves funds, not a landing page.
    robots: { index: false, follow: true },
    openGraph: { title, description, url },
    twitter: { title, description },
  };
}

export default async function Page({ params }: { params: Promise<{ network: string }> }) {
  const { network } = await params;
  if (!isNetwork(network)) notFound();
  return <TransferLab network={network} />;
}
