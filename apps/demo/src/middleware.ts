/**
 * Content negotiation for the docs: a request for /docs or /docs/<slug> that
 * prefers Markdown (`Accept: text/markdown`, as AI agents send) gets the
 * Markdown of the page at the same URL. Browsers, which prefer text/html, are
 * untouched. The decision is Fumadocs' isMarkdownPreferred, per its
 * Negotiation docs.
 *
 * Every docs page is an MDX page, so any docs path is rewritten, at any folder
 * depth (/docs/wallets/send included): the Markdown route serves only the
 * slugs of the page tree (dynamicParams = false), so a path that is not a
 * docs page answers 404 there, as its HTML form does. /docs itself is the
 * introduction (content/docs/introduction.mdx).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { isMarkdownPreferred } from 'fumadocs-core/negotiation';

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (/\.(md|txt)$/.test(pathname) || !isMarkdownPreferred(request)) return NextResponse.next();
  const slug = pathname.replace(/^\/docs\/?/, '').replace(/\/$/, '') || 'introduction';
  return NextResponse.rewrite(new URL(`/llms.mdx/docs/${slug}`, request.nextUrl), {
    headers: { Vary: 'Accept' },
  });
}

export const config = {
  matcher: ['/docs', '/docs/:path+'],
};
