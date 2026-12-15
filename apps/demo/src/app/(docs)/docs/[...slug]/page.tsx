import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { findNeighbour } from 'fumadocs-core/page-tree';
import type * as PageTree from 'fumadocs-core/page-tree';
import {
  REPOSITORY, SITE, canonicalUrl, githubSourceUrl, pageTitle, source, type DocsPage,
} from '@/src/lib/docs/source';
import styles from '../docs.module.css';
import { getMDXComponents } from '../_components/mdx';
import { PageActions } from '../_components/page-actions';
import { Toc, TocBar, type TocEntry } from '../_components/toc';
import { EditIcon, MessageIcon } from '../_components/icons';

type Props = { params: Promise<{ slug: string[] }> };

export function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = source.getPage((await params).slug);
  if (!page) return {};
  const title = pageTitle(page);
  const { description } = page.data;
  const url = canonicalUrl(page);
  return {
    title,
    description,
    alternates: {
      canonical: url,
      // <link rel="alternate" type="text/markdown">: the same page for agents.
      types: { 'text/markdown': `${url}.md` },
    },
    openGraph: { title, description, url },
  };
}

/** The sidebar group a page sits in: the separator above it in meta.json. */
function groupOf(tree: PageTree.Root, url: string): string | undefined {
  let group: string | undefined;
  for (const node of tree.children) {
    if (node.type === 'separator') group = String(node.name ?? '');
    else if (node.type === 'page' && node.url === url) return group;
  }
  return undefined;
}

function jsonLd(page: DocsPage) {
  const url = canonicalUrl(page);
  const modified = page.data.lastModified;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
        { '@type': 'ListItem', position: 2, name: 'Docs', item: `${SITE}/docs` },
        { '@type': 'ListItem', position: 3, name: page.data.title, item: url },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: pageTitle(page),
      description: page.data.description,
      url,
      mainEntityOfPage: url,
      inLanguage: 'en',
      ...(modified ? { dateModified: modified.toISOString() } : {}),
      isPartOf: { '@type': 'WebSite', name: 'PartyLayer', url: SITE },
      publisher: { '@type': 'Organization', name: 'PartyLayer', url: SITE },
      about: { '@type': 'SoftwareApplication', name: 'PartyLayer', url: SITE },
    },
  ];
}

const dateFormat = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export default async function DocsPageRoute({ params }: Props) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const toc = page.data.toc as unknown as TocEntry[];
  const tree = source.getPageTree();
  const { previous, next } = findNeighbour(tree, page.url);
  const group = groupOf(tree, page.url);
  const modified = page.data.lastModified;
  const feedback = `${REPOSITORY}/issues/new?${new URLSearchParams({
    title: `Docs feedback: ${page.data.title}`,
    body: `Page: ${canonicalUrl(page)}\n\nWas this page helpful? What was missing, unclear or wrong?\n`,
  })}`;

  return (
    <>
      {jsonLd(page).map((data, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
      ))}
      <TocBar items={toc} />
      <div className={styles.page}>
        <div className={styles.article}>
          <article data-docs-body="">
            <nav aria-label="Breadcrumb" data-docs-chrome="">
              <ol className={styles.breadcrumbs}>
                <li><Link prefetch={false} href="/docs">Docs</Link></li>
                {group && <li>{group}</li>}
              </ol>
            </nav>
            <div className={styles.titleRow}>
              <h1 className={styles.title}>{page.data.title}</h1>
              <PageActions markdownUrl={`${page.url}.md`} />
            </div>
            <div className={styles.prose}>
              <MDX components={getMDXComponents()} />
            </div>
          </article>
          <footer className={styles.pageFoot}>
            <div className={styles.footMeta}>
              <span>
                {modified ? <>Last updated <time dateTime={modified.toISOString()}>{dateFormat.format(modified)}</time></> : null}
                {modified ? ' · ' : null}
                Applies to {page.data.appliesTo.join(', ')}
              </span>
              <span className={styles.footLinks}>
                <a href={githubSourceUrl(page)} target="_blank" rel="noopener noreferrer">Edit on GitHub</a>
                <a href={feedback} target="_blank" rel="noopener noreferrer">Was this page helpful?</a>
              </span>
            </div>
            <nav className={styles.prevNext} aria-label="Previous and next page">
              {previous && (
                <Link href={previous.url} className={styles.pnLink} data-dir="previous" prefetch={false}>
                  <span className={styles.pnLabel}>Previous</span>
                  <span className={styles.pnTitle}>{previous.name}</span>
                </Link>
              )}
              {next && (
                <Link href={next.url} className={styles.pnLink} data-dir="next" prefetch={false}>
                  <span className={styles.pnLabel}>Next</span>
                  <span className={styles.pnTitle}>{next.name}</span>
                </Link>
              )}
            </nav>
          </footer>
        </div>
        <Toc items={toc}>
          <div className={styles.tocMeta}>
            <a href={githubSourceUrl(page)} target="_blank" rel="noopener noreferrer"><EditIcon />Edit this page on GitHub</a>
            <a href={feedback} target="_blank" rel="noopener noreferrer"><MessageIcon />Give feedback</a>
          </div>
        </Toc>
      </div>
    </>
  );
}
