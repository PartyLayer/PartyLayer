/** /og/pages/<key>: the social cards of the stand-alone pages listed in src/lib/og/pages.ts. */
import { ogCard } from '@/src/lib/og/card';
import { PAGE_CARDS, type PageCardKey } from '@/src/lib/og/pages';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(PAGE_CARDS).map((page) => ({ page }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  const card = PAGE_CARDS[page as PageCardKey];
  if (!card) return new Response('Not found', { status: 404 });
  return ogCard(card);
}
