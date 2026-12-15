/** The docs pages, read from the repository (shared by the docs gates). */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTENT = join(ROOT, 'apps/demo/content/docs');

/** content/docs/introduction.mdx is the docs home, served at /docs (apps/demo/src/lib/docs/source.ts). */
export const INTRODUCTION_SLUG = 'introduction';

/** The URL a page slug is served at. */
export const pageUrl = (slug) => (slug === INTRODUCTION_SLUG ? '/docs' : `/docs/${slug}`);

/** content/docs/**\/*.mdx as { slug, url, file, frontmatter, body }. */
export function mdxPages() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.mdx')) {
        const source = readFileSync(file, 'utf8');
        const match = /^---\n([\s\S]*?)\n---\n/.exec(source);
        const slug = relative(CONTENT, file).replace(/\.mdx$/, '').replace(/(^|\/)index$/, '');
        out.push({ slug, url: pageUrl(slug), file: relative(ROOT, file), frontmatter: match ? parseYaml(match[1]) : null, body: match ? source.slice(match[0].length) : source });
      }
    }
  };
  walk(CONTENT);
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}
