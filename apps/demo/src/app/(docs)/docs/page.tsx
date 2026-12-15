/**
 * /docs is the introduction (content/docs/introduction.mdx), rendered by the
 * same route as every other docs page. A required catch-all cannot match the
 * bare /docs, so this route passes the introduction's slug to it.
 * /docs/introduction 301s here (next.config.mjs).
 */
import { INTRODUCTION_SLUG } from '@/src/lib/docs/source';
import DocsPageRoute, { generateMetadata as pageMetadata } from './[...slug]/page';

const params = Promise.resolve({ slug: [INTRODUCTION_SLUG] });

export function generateMetadata() {
  return pageMetadata({ params });
}

export default function DocsHome() {
  return DocsPageRoute({ params });
}
