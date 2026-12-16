/**
 * /og/wallets and /og/wallets/<id>: the social cards of the wallet directory
 * and of each wallet page, from the same title and description as the page
 * (src/lib/wallet-seo.ts). Cards carry the wallet's name, not its logo: the
 * registry icons are the wallets' own marks.
 */
import { ogCard } from '@/src/lib/og/card';
import { getAllWalletIds, getWallet } from '@/src/lib/wallet-directory';
import { walletSeo } from '@/src/lib/wallet-seo';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: [] }, ...getAllWalletIds().map((id) => ({ id: [id] }))];
}

export async function GET(_request: Request, { params }: { params: Promise<{ id?: string[] }> }) {
  const [id, ...rest] = (await params).id ?? [];
  if (!id) {
    return ogCard({
      section: 'Wallets',
      title: 'Canton wallets: registry, transports and capabilities',
      description: 'Wallets and connection options in the PartyLayer registry, with their integration paths, network coverage and SDK capabilities.',
      path: '/wallets',
    });
  }
  const w = rest.length === 0 ? getWallet(id) : undefined;
  if (!w) return new Response('Not found', { status: 404 });
  return ogCard({ section: 'Wallets', ...walletSeo(w), path: `/wallets/${w.id}` });
}
