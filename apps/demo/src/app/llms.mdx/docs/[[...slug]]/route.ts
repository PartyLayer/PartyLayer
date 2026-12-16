/**
 * /docs/<slug>.md (rewritten here by next.config.mjs) and /docs/<slug> with
 * `Accept: text/markdown` (rewritten here by src/middleware.ts): the Markdown
 * of an MDX docs page. Pages not migrated yet have no Markdown form and 404.
 */
import { notFound } from 'next/navigation';
import { pageMarkdown } from '@/src/lib/docs/markdown';
import { source } from '@/src/lib/docs/source';

export const dynamicParams = false;

export function generateStaticParams() {
  return source.generateParams();
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const page = source.getPage((await params).slug ?? []);
  if (!page) notFound();
  return new Response(await pageMarkdown(page), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Vary': 'Accept',
      'Link': `<https://partylayer.xyz${page.url}>; rel="canonical"`,
      'X-Robots-Tag': 'noindex',
    },
  });
}
