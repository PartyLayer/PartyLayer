/**
 * Content negotiation for the docs: a request for /docs/<slug> that prefers
 * Markdown (`Accept: text/markdown`, as AI agents send) gets the Markdown of
 * the page at the same URL. Browsers, which prefer text/html, are untouched.
 * The decision is Fumadocs' isMarkdownPreferred, per its Negotiation docs.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { isMarkdownPreferred } from 'fumadocs-core/negotiation';
import tree from '../content/docs/meta.json';

/**
 * Slugs with a Markdown form: the MDX pages of the page tree. Link entries
 * ("[Name](/docs/x)") are pages not migrated yet; they keep serving HTML, which
 * every agent also accepts, rather than a 404.
 */
const MARKDOWN_SLUGS = new Set(
  tree.pages.filter((entry) => !/^(\[|---|\.\.\.|!)/.test(entry)).map((entry) => (entry === 'index' ? '' : entry)),
);

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (/\.(md|txt)$/.test(pathname) || !isMarkdownPreferred(request)) return NextResponse.next();
  const slug = pathname.replace(/^\/docs\/?/, '').replace(/\/$/, '');
  if (!MARKDOWN_SLUGS.has(slug)) return NextResponse.next();
  return NextResponse.rewrite(new URL(`/llms.mdx/docs/${slug}`, request.nextUrl), {
    headers: { Vary: 'Accept' },
  });
}

export const config = {
  matcher: ['/docs', '/docs/:path+'],
};
