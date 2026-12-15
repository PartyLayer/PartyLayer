/**
 * Search records for every docs page, from its content: the page itself, each
 * heading, and each paragraph under a heading. Built once at build time by
 * /api/docs-search; the browser indexes them with Orama.
 */
import { getLegacyPages, legacySections } from './legacy-pages';
import { source } from './source';

export interface SearchRecord {
  kind: 'page' | 'heading' | 'text';
  /** Page or heading text; empty for a paragraph. */
  title: string;
  content: string;
  url: string;
  pageTitle: string;
  /** The heading a record sits under. */
  section: string;
}

/** Structured data keeps authored MDX in places: drop tags and code ticks. */
const clean = (text: string) => text.replace(/<\/?[A-Za-z][^>]*>/g, ' ').replace(/`/g, '').replace(/\s+/g, ' ').trim();

interface StructuredData {
  headings: { id: string; content: string }[];
  contents: { heading?: string; content: string }[];
}

export async function getSearchRecords(): Promise<SearchRecord[]> {
  const records: SearchRecord[] = [];

  for (const page of source.getPages()) {
    const raw = page.data.structuredData as StructuredData | ((props: object) => StructuredData);
    const data = typeof raw === 'function' ? raw({}) : raw;
    const pageTitle = page.data.title;
    records.push({ kind: 'page', title: pageTitle, content: page.data.description ?? '', url: page.url, pageTitle, section: '' });
    const headingText = new Map(data.headings.map((h) => [h.id, h.content]));
    for (const h of data.headings) {
      records.push({ kind: 'heading', title: clean(h.content), content: '', url: `${page.url}#${h.id}`, pageTitle, section: clean(h.content) });
    }
    for (const c of data.contents) {
      records.push({
        kind: 'text', title: '', content: clean(c.content), pageTitle,
        url: c.heading ? `${page.url}#${c.heading}` : page.url,
        section: (c.heading && headingText.get(c.heading)) || '',
      });
    }
  }

  for (const page of getLegacyPages()) {
    records.push({ kind: 'page', title: page.name, content: page.description, url: page.url, pageTitle: page.name, section: '' });
    for (const section of legacySections(page)) {
      const url = section.id ? `${page.url}#${section.id}` : page.url;
      if (section.heading) {
        records.push({ kind: 'heading', title: section.heading, content: '', url, pageTitle: page.name, section: section.heading });
      }
      for (const text of section.paragraphs) {
        records.push({ kind: 'text', title: '', content: text, url, pageTitle: page.name, section: section.heading ?? '' });
      }
    }
  }
  return records;
}
