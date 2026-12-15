/** The docs pages of both systems, read from the repository (shared by the docs gates). */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTENT = join(ROOT, 'apps/demo/content/docs');
const LEGACY = join(ROOT, 'apps/demo/src/app/docs');

/** content/docs/**\/*.mdx as { slug, file, frontmatter, body }. */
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
        out.push({ slug, file: relative(ROOT, file), frontmatter: match ? parseYaml(match[1]) : null, body: match ? source.slice(match[0].length) : source });
      }
    }
  };
  walk(CONTENT);
  return out;
}

/** Legacy routes: src/app/docs/<slug>/page.tsx with their metadata literals. */
export function legacyPages() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sub = join(dir, entry.name);
      if (existsSync(join(sub, 'page.tsx'))) {
        const slug = relative(LEGACY, sub);
        out.push({ slug, url: `/docs/${slug}`, ...literals(readFileSync(join(sub, 'page.tsx'), 'utf8')) });
      }
      walk(sub);
    }
  };
  if (existsSync(join(LEGACY, 'page.tsx'))) out.push({ slug: '', url: '/docs', ...literals(readFileSync(join(LEGACY, 'page.tsx'), 'utf8')) });
  walk(LEGACY);
  return out;
}

function literals(source) {
  const read = (name) => new RegExp(`const ${name}\\s*=\\s*\\n?\\s*(['"\`])([\\s\\S]*?)\\1;`).exec(source)?.[2].replace(/\\'/g, "'");
  return { title: read('title'), description: read('description') };
}

