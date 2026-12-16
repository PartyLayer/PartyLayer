/**
 * /docs: the docs home, written in content/docs/index.mdx. It keeps the URL,
 * <title>, description and canonical of the introduction it replaces, and
 * /docs/introduction still answers 301 here (next.config.mjs).
 */
import type { Metadata } from 'next';
import { navAreas } from '@/src/lib/docs/nav';
import { SITE, docsSocialMetadata, source } from '@/src/lib/docs/source';
import styles from './docs.module.css';
import { getMDXComponents } from './_components/mdx';
import { DocsNav } from './_components/nav';

function homePage() {
  const page = source.getPage([]);
  if (!page) throw new Error('content/docs/index.mdx is missing');
  return page;
}

export function generateMetadata(): Metadata {
  const page = homePage();
  const title = page.data.metaTitle ?? page.data.title;
  const { description } = page.data;
  const url = `${SITE}/docs`;
  return {
    title,
    description,
    alternates: { canonical: url, types: { 'text/markdown': `${SITE}/docs.md` } },
    ...docsSocialMetadata(page, title, description, url),
  };
}

const breadcrumbJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
    { '@type': 'ListItem', position: 2, name: 'Docs' },
  ],
};

export default function DocsHome() {
  const page = homePage();
  const MDX = page.data.body;
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      {/* The navigation as a drawer only: the home uses the full width. */}
      <div className={styles.homeNav}>
        <DocsNav areas={navAreas(source.getPageTree())} />
      </div>
      <main id="docs-content" className={styles.home} tabIndex={-1}>
        <article data-docs-body="" className={`${styles.prose} ${styles.homeProse}`}>
          <MDX components={getMDXComponents()} />
        </article>
      </main>
      <footer className={styles.siteFoot} data-docs-chrome="">
        <span>PartyLayer is open source under the MIT license.</span>
        <span className={styles.siteFootLinks}>
          <a href="https://github.com/PartyLayer/PartyLayer" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="/llms.txt">llms.txt</a>
          <a href="/">partylayer.xyz</a>
        </span>
      </footer>
    </>
  );
}
