/**
 * The docs pages not yet migrated to MDX (the pilot moves only quick-start).
 *
 * They stay on the old route tree (src/app/docs/<slug>/content.tsx) and its
 * layout. The new layout lists them through link entries in
 * content/docs/meta.json, and search, llms.txt and the sitemap read their
 * titles, descriptions and text from the files below, so nothing is typed
 * twice. This module goes away when the last page is migrated.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type * as PageTree from 'fumadocs-core/page-tree';
import { source } from './source';

const APP_DOCS = path.join(process.cwd(), 'src/app/docs');

export interface LegacyPage {
  url: string;
  /** The name in the sidebar. */
  name: string;
  /** From the page's metadata. */
  title: string;
  description: string;
  contentFile: string;
}

function linkNodes(nodes: PageTree.Node[]): PageTree.Item[] {
  return nodes.flatMap((node) => {
    if (node.type === 'folder') return linkNodes(node.children);
    if (node.type === 'page' && !node.$ref) return [node];
    return [];
  });
}

function literal(source: string, name: string): string {
  const match = new RegExp(`const ${name}\\s*=\\s*\\n?\\s*(['"\`])([\\s\\S]*?)\\1;`).exec(source);
  return match?.[2].replace(/\\'/g, "'") ?? '';
}

let cache: LegacyPage[] | undefined;

export function getLegacyPages(): LegacyPage[] {
  cache ??= linkNodes(source.getPageTree().children).map((node) => {
    const slug = node.url === '/docs' ? '' : node.url.replace(/^\/docs\//, '');
    const dir = path.join(APP_DOCS, slug);
    const pageFile = path.join(dir, 'page.tsx');
    const contentFile = path.join(slug ? dir : path.join(APP_DOCS, 'introduction'), 'content.tsx');
    if (!existsSync(pageFile) || !existsSync(contentFile)) {
      throw new Error(`content/docs/meta.json links ${node.url}, but ${path.relative(process.cwd(), pageFile)} or its content.tsx is missing.`);
    }
    const page = readFileSync(pageFile, 'utf8');
    return {
      url: node.url,
      name: String(node.name),
      title: literal(page, 'title') || String(node.name),
      description: literal(page, 'description'),
      contentFile,
    };
  });
  return cache;
}

/** Visible text of JSX children: tags dropped, string expressions kept. */
export function jsxText(jsx: string): string {
  return jsx
    .replace(/\{'([^']*)'\}/g, '$1')
    .replace(/\{"([^"]*)"\}/g, '$1')
    .replace(/\{`([^`]*)`\}/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^{}]*\}/g, '')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface LegacySection {
  id?: string;
  heading?: string;
  depth?: number;
  paragraphs: string[];
}

/** Headings (with their anchors) and the paragraphs and list items under each. */
export function legacySections(page: LegacyPage): LegacySection[] {
  const tsx = readFileSync(page.contentFile, 'utf8');
  const sections: LegacySection[] = [{ paragraphs: [] }];
  const pattern = /<H([23])\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/H\1>|<(P|LI)>([\s\S]*?)<\/\4>/g;
  for (const m of tsx.matchAll(pattern)) {
    if (m[1]) sections.push({ id: m[2], heading: jsxText(m[3]), depth: Number(m[1]), paragraphs: [] });
    else {
      const text = jsxText(m[5]);
      if (text) sections[sections.length - 1].paragraphs.push(text);
    }
  }
  return sections;
}
