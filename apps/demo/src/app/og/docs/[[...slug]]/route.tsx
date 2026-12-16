/**
 * /og/docs/<slug>: the social card of one docs page, rendered at build time
 * from the page's own title and description (see src/lib/og/card.tsx). Pages
 * reference it through docsSocialMetadata().
 */
import { ogCard } from '@/src/lib/og/card';
import { source } from '@/src/lib/docs/source';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return source.generateParams().map((p) => ({ slug: p.slug }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const page = source.getPage((await params).slug ?? []);
  if (!page) return new Response('Not found', { status: 404 });
  return ogCard({ section: 'Docs', title: page.data.title, description: page.data.description ?? '', path: page.url });
}
