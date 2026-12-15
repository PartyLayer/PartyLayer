/**
 * Docs content contract (gate:docs-content).
 *
 * Every MDX docs page (apps/demo/content/docs) must carry valid frontmatter:
 * the same schema Next applies while it compiles the page
 * (apps/demo/src/lib/docs/frontmatter.mjs), checked here without a build so a
 * bad page fails in seconds. On top of that, rules no single file can check:
 *
 * - every docs description is unique, so no two docs URLs compete for the
 *   same search snippet;
 * - every MDX page's <title> is unique;
 * - the page tree (content/docs/meta.json) names every page exactly once and
 *   only pages that exist, so the sidebar, search, llms.txt and the sitemap
 *   cannot silently drop a page;
 * - the hand-written route tree that preceded MDX (apps/demo/src/app/docs) is
 *   gone for good: a static route there would shadow the MDX page at the same
 *   URL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsFrontmatterSchema } from '../../apps/demo/src/lib/docs/frontmatter.mjs';
import { mdxPages } from './docs-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTENT = join(ROOT, 'apps/demo/content/docs');
const LEGACY = join(ROOT, 'apps/demo/src/app/docs');

const meta = JSON.parse(readFileSync(join(CONTENT, 'meta.json'), 'utf8'));
const pages = mdxPages();

test('every MDX docs page has valid frontmatter', () => {
  assert.ok(pages.length > 0, 'no MDX pages found under apps/demo/content/docs');
  const today = new Date().toISOString().slice(0, 10);
  for (const page of pages) {
    assert.ok(page.frontmatter, `${page.file}: no frontmatter block`);
    const result = docsFrontmatterSchema.safeParse(page.frontmatter);
    assert.ok(result.success, `${page.file}: ${result.success ? '' : result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
    assert.ok(page.frontmatter.lastVerified <= today, `${page.file}: lastVerified ${page.frontmatter.lastVerified} is in the future`);
    assert.doesNotMatch(page.body.replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1\s*$/gm, ''), /^# /m, `${page.file}: the H1 comes from the title; start the body at ##`);
  }
});

test('docs descriptions are unique', () => {
  const seen = new Map();
  for (const { url, frontmatter } of pages) {
    const description = frontmatter?.description;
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
  // Root meta.json entries are page paths relative to content/docs; a nested
  // page is listed by its path ("wallets/send"), right after its parent.
  const entries = meta.pages.filter((e) => !/^(---|\.\.\.|!)/.test(e)).map((e) => (e === 'index' ? '' : e));
  assert.deepEqual(entries.filter((e) => e.startsWith('[')), [], 'link entries are for pages outside the docs; every docs page is an MDX page entry');
  for (const slug of entries) assert.ok(pages.some((p) => p.slug === slug), `meta.json lists "${slug || 'index'}" but content/docs/${slug || 'index'}.mdx (or ${slug}/index.mdx) does not exist`);
  for (const page of pages) assert.ok(entries.includes(page.slug), `content/docs/${page.slug}.mdx is not in meta.json, so it has no place in the sidebar`);
  assert.deepEqual(entries.filter((e, i) => entries.indexOf(e) !== i), [], 'a page appears twice in the page tree');
});

test('no hand-written docs route shadows an MDX page', () => {
  assert.ok(!existsSync(LEGACY), 'apps/demo/src/app/docs exists again. Docs pages are MDX files under apps/demo/content/docs; a static route there would win over the MDX page at the same URL.');
});
