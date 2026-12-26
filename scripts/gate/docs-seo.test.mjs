/**
 * Search and AI signals of the built site (gate:docs-seo). Runs after
 * `pnpm build` and reads the production build output in apps/demo/.next.
 *
 * - Every URL in the sitemap has its own og:image, the image is built, and
 *   twitter:card is summary_large_image. Next.js replaces a parent's
 *   openGraph/twitter objects, so a route that sets them without an image
 *   silently loses its card; this catches that.
 * - The landing header links to pages, not on-page anchors, and every sitemap
 *   URL is linked from another sitemap page, so no listed page is an orphan.
 * - Every /docs/<slug>.md starts with the pointer to llms.txt.
 * - With full git history (CI checks out with fetch-depth: 0), every MDX docs
 *   page has a date, and the sitemap's lastmod, the page's dateModified and
 *   its visible "Last updated" <time> agree. On a shallow clone dates are
 *   left out by design, so the date test is skipped there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = join(ROOT, 'apps/demo/.next/server/app');
const SITE = 'https://partylayer.xyz';
const INDEX_POINTER = '> For the complete documentation index, see [llms.txt](https://partylayer.xyz/llms.txt)';

function built(file) {
  const path = join(APP, file);
  assert.ok(existsSync(path), `${path} is missing. Run \`pnpm --filter partylayer-demo build\` first.`);
  return readFileSync(path, 'utf8');
}

/** The prerendered HTML of a site path. */
function html(path) {
  return built(path === '/' ? 'index.html' : `${path.slice(1)}.html`);
}

function sitemap() {
  const xml = built('sitemap.xml.body');
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, entry]) => ({
    path: entry.match(/<loc>([^<]+)<\/loc>/)[1].replace(SITE, '') || '/',
    lastmod: entry.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1],
  }));
}

const meta = (page, attr, name) => page.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`))?.[1];

/** The built file behind an image URL on this site. */
function imageFile(url) {
  const path = new URL(url).pathname;
  if (path === '/opengraph-image') return join(APP, 'opengraph-image.body');
  return join(APP, `${path.slice(1)}.body`);
}

test('every sitemap URL has its own large social card, and the card is built', () => {
  const missing = [];
  for (const { path } of sitemap()) {
    const page = html(path);
    const image = meta(page, 'property', 'og:image');
    const card = meta(page, 'name', 'twitter:card');
    const twitterImage = meta(page, 'name', 'twitter:image');
    if (!image) missing.push(`${path}: no og:image`);
    else if (!existsSync(imageFile(image))) missing.push(`${path}: ${image} is not built`);
    if (card !== 'summary_large_image') missing.push(`${path}: twitter:card is ${card}`);
    if (path !== '/' && twitterImage !== image) missing.push(`${path}: twitter:image ${twitterImage} differs from og:image ${image}`);
  }
  assert.deepEqual(missing, []);
});

/** Paths a page links to with a plain <a href>, without query or fragment. */
const linkedPaths = (page) => new Set([...page.matchAll(/<a\b[^>]*?\shref="(\/[^"#?]*)/g)].map(([, path]) => path));

test('the landing header links to pages in the sitemap, not to on-page anchors', () => {
  const nav = html('/').match(/<nav\b[^>]*aria-label="Main"[\s\S]*?<\/nav>/)?.[0];
  assert.ok(nav, 'the landing page has no <nav aria-label="Main">');
  assert.deepEqual([...nav.matchAll(/href="(#[^"]*)"/g)].map(([, anchor]) => anchor), []);
  const listed = new Set(sitemap().map(({ path }) => path));
  const links = [...linkedPaths(nav)].filter((path) => path !== '/');
  assert.ok(links.length >= 4, `only ${links.length} pages linked from the header`);
  assert.deepEqual(links.filter((path) => !listed.has(path)), []);
});

test('every sitemap URL is linked from another sitemap page', () => {
  const paths = sitemap().map(({ path }) => path);
  const links = new Map(paths.map((path) => [path, linkedPaths(html(path))]));
  const orphans = paths.filter((path) => path !== '/' && !paths.some((from) => from !== path && links.get(from).has(path)));
  assert.deepEqual(orphans, []);
});

test('every docs Markdown page starts with the pointer to llms.txt', () => {
  // /docs.md is built next to the folder, every other page inside it.
  const dir = join(APP, 'llms.mdx/docs');
  const bodies = [
    join(APP, 'llms.mdx/docs.body'),
    ...readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.body')).map((f) => join(dir, String(f))),
  ];
  assert.ok(bodies.length >= 39, `only ${bodies.length} Markdown pages built`);
  for (const file of bodies) {
    const first = readFileSync(file, 'utf8').split('\n')[0];
    assert.equal(first, INDEX_POINTER, `${file} does not start with the llms.txt pointer`);
  }
});

const shallow = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: ROOT, encoding: 'utf8' }).trim() === 'true';
  } catch {
    return true;
  }
})();

test('docs dates: sitemap lastmod, dateModified and "Last updated" are one date', { skip: shallow && 'shallow clone: docs dates are left out by design' }, () => {
  const docs = sitemap().filter(({ path }) => path.startsWith('/docs'));
  const undated = docs.filter(({ lastmod }) => !lastmod).map(({ path }) => path);
  assert.deepEqual(undated, [], 'docs pages without lastmod in the sitemap');
  for (const { path, lastmod } of docs.filter(({ path }) => path !== '/docs')) {
    const page = html(path);
    const modified = page.match(/"dateModified":"([^"]+)"/)?.[1];
    const visible = page.match(/Last updated <time dateTime="([^"]+)"/i)?.[1];
    assert.ok(modified, `${path}: no dateModified`);
    assert.ok(visible, `${path}: no visible "Last updated" <time>`);
    const day = (iso) => new Date(iso).toISOString().slice(0, 10);
    assert.equal(day(modified), day(lastmod), `${path}: dateModified differs from lastmod`);
    assert.equal(day(visible), day(lastmod), `${path}: "Last updated" differs from lastmod`);
  }
});
