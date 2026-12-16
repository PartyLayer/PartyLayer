import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { findNeighbour } from 'fumadocs-core/page-tree';
import { locate, navAreas } from '@/src/lib/docs/nav';
import {
  REPOSITORY, SITE, canonicalUrl, docsSocialMetadata, githubSourceUrl, pageTitle, source, type DocsPage,
} from '@/src/lib/docs/source';
import styles from '../../docs.module.css';
import { getMDXComponents } from '../../_components/mdx';
import { PageActions } from '../../_components/page-actions';
import { FrameworkSwitch } from '../../_components/tabs';
import { Toc, TocBar, type TocEntry } from '../../_components/toc';
import { ArrowLeftIcon, ArrowRightIcon, EditIcon, MessageIcon } from '../../_components/icons';

type Props = { params: Promise<{ slug: string[] }> };

export function generateStaticParams() {
  return source.generateParams().filter((p) => p.slug.length > 0);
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
    ...docsSocialMetadata(page, title, description, url),
  };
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

/** The tab values of the page's framework code group (tab-group="framework"), if it has one. */
async function frameworkValues(page: DocsPage): Promise<string[]> {
  const raw = await page.data.getText('raw');
  const lines = raw.split('\n');
  const start = lines.findIndex((l) => /^```.*tab-group="framework"/.test(l));
  if (start === -1) return [];
  const values: string[] = [];
  let inFence = false;
  for (const line of lines.slice(start)) {
    if (line.startsWith('```')) {
      if (!inFence) {
        const tab = /tab="([^"]+)"/.exec(line)?.[1];
        if (!tab) break;
        values.push(tab);
      }
      inFence = !inFence;
    } else if (!inFence && line.trim()) break;
  }
  return values;
}

const dateFormat = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export default async function DocsPageRoute({ params }: Props) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const toc = page.data.toc as unknown as TocEntry[];
  const tree = source.getPageTree();
  const { previous, next } = findNeighbour(tree, page.url);
  const { area } = locate(navAreas(tree), page.url);
  const modified = page.data.lastModified;
  const frameworks = await frameworkValues(page);
  const issue = (kind: string) => `${REPOSITORY}/issues/new?${new URLSearchParams({
    title: `Docs feedback (${kind}): ${page.data.title}`,
    body: `Page: ${canonicalUrl(page)}\n\nWhat was missing, unclear or wrong?\n`,
  })}`;

  return (
    <>
      {jsonLd(page).map((data, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
      ))}
      <TocBar items={toc} />
      <div className={styles.page}>
        <article className={styles.article} data-docs-body="">
          <nav aria-label="Breadcrumb" data-docs-chrome="">
            <ol className={styles.breadcrumbs}>
              <li><Link prefetch={false} href="/docs">Docs</Link></li>
              {area && <li>{area.label}</li>}
              <li aria-current="page">{page.data.title}</li>
            </ol>
          </nav>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{page.data.title}</h1>
            <PageActions markdownUrl={`${page.url}.md`} />
          </div>
          <ul className={styles.chips} data-docs-chrome="">
            {page.data.appliesTo.map((a) => <li key={a} className={styles.chip}>{a}</li>)}
            <li className={styles.chipNote}>Verified {dateFormat.format(new Date(`${page.data.lastVerified}T00:00:00Z`))}</li>
          </ul>
          {frameworks.length > 1 && (
            <div className={styles.fwInline} data-docs-chrome="">
              <span className={styles.monoLabel}>Framework</span>
              <FrameworkSwitch values={frameworks} />
            </div>
          )}
          <div className={styles.prose}>
            <MDX components={getMDXComponents()} />
          </div>
        </article>
        <Toc items={toc}>
          {frameworks.length > 1 && (
            <div className={styles.fwCard}>
              <p className={styles.monoLabel}>Framework</p>
              <FrameworkSwitch values={frameworks} />
              <p className={styles.fwNote}>Switches every sample on this page.</p>
            </div>
          )}
        </Toc>
        <footer className={styles.pageFoot} data-docs-chrome="">
          <div className={styles.feedback}>
            <p className={styles.feedbackQ}>Was this page helpful?</p>
            <span className={styles.feedbackLinks}>
              <a href={issue('helpful')} target="_blank" rel="noopener noreferrer">Yes</a>
              <a href={issue('not helpful')} target="_blank" rel="noopener noreferrer">No</a>
            </span>
            <span className={styles.footLinks}>
              <a href={githubSourceUrl(page)} target="_blank" rel="noopener noreferrer"><EditIcon />Edit on GitHub</a>
              <a href={issue('issue')} target="_blank" rel="noopener noreferrer"><MessageIcon />Report an issue</a>
            </span>
          </div>
          <nav className={styles.prevNext} aria-label="Previous and next page">
            {previous && (
              <Link href={previous.url} className={styles.pnLink} data-dir="previous" prefetch={false}>
                <span className={styles.pnIcon}><ArrowLeftIcon /></span>
                <span><span className={styles.pnLabel}>Previous</span><span className={styles.pnTitle}>{previous.name}</span></span>
              </Link>
            )}
            {next && (
              <Link href={next.url} className={styles.pnLink} data-dir="next" prefetch={false}>
                <span><span className={styles.pnLabel}>Next</span><span className={styles.pnTitle}>{next.name}</span></span>
                <span className={styles.pnIcon}><ArrowRightIcon /></span>
              </Link>
            )}
          </nav>
          <p className={styles.footMeta}>
            {modified && <span>Last updated <time dateTime={modified.toISOString()}>{dateFormat.format(modified)}</time></span>}
            <span>Applies to {page.data.appliesTo.join(', ')}</span>
          </p>
        </footer>
      </div>
    </>
  );
}
