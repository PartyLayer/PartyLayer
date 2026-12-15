/**
 * Docs content contract (gate:docs-content).
 *
 * Every MDX docs page (apps/demo/content/docs) must carry valid frontmatter:
 * the same schema Next applies while it compiles the page
 * (apps/demo/src/lib/docs/frontmatter.mjs), checked here without a build so a
 * bad page fails in seconds. On top of that, rules no single file can check:
 *
 * - every docs description is unique, across MDX pages and the pages not yet
 *   migrated, so no two docs URLs compete for the same search snippet;
 * - every MDX page's <title> is unique;
 * - the page tree (content/docs/meta.json) names only pages that exist: an MDX
 *   file, or a legacy route under apps/demo/src/app/docs, and every legacy
 *   route is in the tree, so the sidebar, search, llms.txt and the sitemap
 *   cannot silently drop a page;
 * - a page is never in both systems at once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsFrontmatterSchema } from '../../apps/demo/src/lib/docs/frontmatter.mjs';
import { legacyPages, mdxPages } from './docs-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTENT = join(ROOT, 'apps/demo/content/docs');
const LEGACY = join(ROOT, 'apps/demo/src/app/docs');

const meta = JSON.parse(readFileSync(join(CONTENT, 'meta.json'), 'utf8'));
const pages = mdxPages();
const legacy = legacyPages();

test('every MDX docs page has valid frontmatter', () => {
  assert.ok(pages.length > 0, 'no MDX pages found under apps/demo/content/docs');
  const today = new Date().toISOString().slice(0, 10);
  for (const page of pages) {
    assert.ok(page.frontmatter, `${page.file}: no frontmatter block`);
    const result = docsFrontmatterSchema.safeParse(page.frontmatter);
    assert.ok(result.success, `${page.file}: ${result.success ? '' : result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
    assert.ok(page.frontmatter.lastVerified <= today, `${page.file}: lastVerified ${page.frontmatter.lastVerified} is in the future`);
    assert.doesNotMatch(page.body, /^# /m, `${page.file}: the H1 comes from the title; start the body at ##`);
  }
});

test('docs descriptions are unique across MDX and legacy pages', () => {
  const seen = new Map();
  const all = [
    ...pages.map((p) => [p.slug ? `/docs/${p.slug}` : '/docs', p.frontmatter?.description]),
    ...legacy.map((p) => [p.url, p.description]),
  ];
  for (const [url, description] of all) {
    assert.ok(description, `${url}: no description`);
    const key = description.trim().toLowerCase();
    assert.ok(!seen.has(key), `${url} repeats the description of ${seen.get(key)}`);
    seen.set(key, url);
  }
});

test('pages with an over-long description say why (descriptionException)', () => {
  // Listed in the output so the exceptions stay visible until content review.
  const exceptions = pages.filter((p) => p.frontmatter?.descriptionException);
  for (const p of exceptions) console.log(`description exception: ${p.file}: ${p.frontmatter.descriptionException}`);
  assert.ok(exceptions.every((p) => p.frontmatter.description.length > 160), 'a descriptionException on a description that fits; remove it');
});

test('MDX page titles are unique', () => {
  const titles = pages.map((p) => p.frontmatter.metaTitle ?? p.frontmatter.title);
  assert.deepEqual(titles.filter((t, i) => titles.indexOf(t) !== i), []);
});

test('the page tree names every docs page exactly once, and only pages that exist', () => {
  const entries = meta.pages.filter((e) => !/^(---|\.\.\.|!)/.test(e));
  const linkUrls = entries.filter((e) => e.startsWith('[')).map((e) => /\]\(([^)]+)\)$/.exec(e)?.[1]);
  const mdxSlugs = entries.filter((e) => !e.startsWith('[')).map((e) => (e === 'index' ? '' : e));
  for (const slug of mdxSlugs) assert.ok(pages.some((p) => p.slug === slug), `meta.json lists "${slug || 'index'}" but content/docs/${slug || 'index'}.mdx does not exist`);
  for (const page of pages) assert.ok(mdxSlugs.includes(page.slug), `content/docs/${page.slug}.mdx is not in meta.json, so it has no place in the sidebar`);
  for (const url of linkUrls) assert.ok(legacy.some((p) => p.url === url), `meta.json links ${url}, which has no route under apps/demo/src/app/docs`);
  for (const page of legacy) assert.ok(linkUrls.includes(page.url), `${page.url} is a docs route but meta.json does not list it`);
  const urls = [...linkUrls, ...mdxSlugs.map((s) => (s ? `/docs/${s}` : '/docs'))];
  assert.deepEqual(urls.filter((u, i) => urls.indexOf(u) !== i), [], 'a URL appears twice in the page tree');
});

test('a docs page lives in one system only', () => {
  for (const page of pages) {
    assert.ok(!existsSync(join(LEGACY, page.slug, 'page.tsx')), `/docs${page.slug ? `/${page.slug}` : ''} is written in MDX and still has a legacy route; delete apps/demo/src/app/docs/${page.slug ? `${page.slug}/` : ''}page.tsx`);
  }
});
