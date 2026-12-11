import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TransferLab } from '../../devnet-transfer/devnet-transfer';

export const metadata: Metadata = {
  title: 'Canton Coin transfer test',
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ network: string }> }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { network } = await params;
  if (network !== 'testnet' && network !== 'mainnet') notFound();
  return <TransferLab network={network} />;
}
