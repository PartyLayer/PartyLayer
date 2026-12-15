/**
 * Docs link check (gate:docs-links).
 *
 * Every link in an MDX docs page must resolve:
 *
 * - /docs/<slug>#anchor: the page exists (an MDX page or a legacy route) and,
 *   with an anchor, so does the heading id on that page;
 * - #anchor: a heading id on the same page;
 * - other site paths (/wallets, /kit-demo, /llms.txt ...): a route or a public
 *   file of apps/demo;
 * - github.com/PartyLayer/PartyLayer/blob|tree/main/<path>: the path exists in
 *   this checkout (and a Markdown anchor matches a heading in that file).
 *
 * These are checked offline, on every run. Other external links depend on
 * third-party servers; set DOCS_LINKS_EXTERNAL=1 to request each one too
 * (a HEAD, then a GET when HEAD is refused) and fail on 4xx/5xx.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import GithubSlugger from 'github-slugger';
import { legacyPages, mdxPages } from './docs-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = join(ROOT, 'apps/demo/src/app');
const PUBLIC = join(ROOT, 'apps/demo/public');
const REPO = 'https://github.com/PartyLayer/PartyLayer/';

/** Links in prose (fenced code is not prose). */
export function links(markdown) {
  const prose = markdown.replace(/^```[\s\S]*?^```/gm, '');
  return [...prose.matchAll(/\]\(([^)\s]+)\)|href="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
}

function mdxAnchors(body) {
  const ids = new Set();
  const slugger = new GithubSlugger();
  for (const [, text, id] of body.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#{2,6} (.*?)(?: \[#([^\]]+)\])?$/gm)) {
    ids.add(id ?? slugger.slug(text));
  }
  return ids;
}

function legacyAnchors(slug) {
  const file = join(APP, 'docs', slug || 'introduction', 'content.tsx');
  return new Set([...readFileSync(file, 'utf8').matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
}

function markdownAnchors(file) {
  const slugger = new GithubSlugger();
  const text = readFileSync(file, 'utf8').replace(/^```[\s\S]*?^```/gm, '');
  return new Set([...text.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slugger.slug(m[1].replace(/`/g, '').trim())));
}

const pages = mdxPages();
const legacy = legacyPages();

function siteRouteExists(path) {
  const clean = path.replace(/\/$/, '') || '/';
  if (existsSync(join(PUBLIC, clean))) return true;
  const segments = clean.split('/').filter(Boolean);
  return existsSync(join(APP, ...segments, 'page.tsx')) || existsSync(join(APP, ...segments, 'route.ts'))
    || (segments[0] === 'wallets' && segments.length === 2);
}

export function checkInternal(page, href) {
  if (href.startsWith('#')) {
    return mdxAnchors(page.body).has(href.slice(1)) ? null : `no heading with id "${href.slice(1)}" on this page`;
  }
  if (href.startsWith('/docs')) {
    const [path, anchor] = href.split('#');
    const slug = path.replace(/^\/docs\/?/, '').replace(/\/$/, '');
    const mdx = pages.find((p) => p.slug === slug);
    const old = legacy.find((p) => p.slug === slug);
    if (!mdx && !old) return `no docs page at ${path}`;
    if (anchor && !(mdx ? mdxAnchors(mdx.body) : legacyAnchors(slug)).has(anchor)) return `${path} has no heading with id "${anchor}"`;
    return null;
  }
  if (href.startsWith('/')) return siteRouteExists(href.split('#')[0]) ? null : `no route or public file at ${href}`;
  if (href.startsWith(REPO)) {
    const m = /^https:\/\/github\.com\/PartyLayer\/PartyLayer\/(?:blob|tree)\/main\/([^#?]+)(?:#(.+))?$/.exec(href);
    if (!m) return null; // issues, pulls, the repository root
    const file = join(ROOT, decodeURIComponent(m[1]));
    if (!existsSync(file)) return `${m[1]} does not exist in the repository`;
    if (m[2] && file.endsWith('.md') && !markdownAnchors(file).has(m[2])) return `${m[1]} has no heading for #${m[2]}`;
    return null;
  }
  return null;
}

test('internal and repository links in MDX docs pages resolve', () => {
  const broken = [];
  for (const page of pages) {
    for (const href of links(page.body)) {
      const problem = checkInternal(page, href);
      if (problem) broken.push(`${page.file}: ${href}: ${problem}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('external links in MDX docs pages answer (DOCS_LINKS_EXTERNAL=1)', { skip: process.env.DOCS_LINKS_EXTERNAL !== '1' && 'set DOCS_LINKS_EXTERNAL=1 to request external links' }, async () => {
  const external = [...new Set(pages.flatMap((p) => links(p.body)).filter((h) => /^https?:\/\//.test(h) && !h.startsWith(REPO)))];
  const broken = [];
  for (const href of external) {
    const request = (method) => fetch(href, { method, redirect: 'follow', headers: { 'user-agent': 'partylayer-docs-link-check' }, signal: AbortSignal.timeout(15000) });
    try {
      let res = await request('HEAD');
      if (res.status === 405 || res.status === 403 || res.status === 404) res = await request('GET');
      if (res.status >= 400) broken.push(`${href}: HTTP ${res.status}`);
    } catch (error) {
      broken.push(`${href}: ${error.message}`);
    }
  }
  assert.deepEqual(broken, []);
});
