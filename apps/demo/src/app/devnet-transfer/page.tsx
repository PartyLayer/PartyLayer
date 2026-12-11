import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TransferLab } from './devnet-transfer';

export const metadata: Metadata = {
  title: 'Devnet transfer test',
  robots: { index: false, follow: false },
};

export default function Page() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <TransferLab network="devnet" />;
}
