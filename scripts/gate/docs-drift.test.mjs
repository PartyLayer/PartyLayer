/**
 * Docs drift guard (gate:docs-drift).
 *
 * Some topics are documented in two independent places that no codegen keeps in
 * sync: a markdown file under `docs/<slug>.md` (read on GitHub) and the site page
 * `apps/demo/content/docs/<slug>.mdx` (served at partylayer.xyz/docs/<slug>; until
 * the docs moved to MDX it was a hand-authored `content.tsx`). Because the site
 * page is written by hand rather than rendered from the markdown, the two can
 * drift silently, and they have: the
 * generic-bridge guide was rewritten in markdown while the published page kept the
 * old announce-only version, so an external reader saw stale docs.
 *
 * This test is the thing that stops that recurring. For every slug that exists in
 * BOTH places it compares the set of section headings (the `##` / `###` skeleton of
 * the markdown against the `##` / `###` skeleton of the MDX page) and fails naming the
 * pair and exactly which side is missing which heading. Headings are the right signal
 * here: they are the structural contract a reader navigates by (and the in-page anchor
 * targets), they are cheap to keep aligned, and a section added or removed on one side
 * but not the other is precisely the drift we got burned by. Prose wording is
 * deliberately not compared: the two renderings legitimately differ in phrasing, and
 * gating on that would be noise, not signal.
 *
 * The pair list is DERIVED, not hardcoded (see `discoverPairs`): a new doc added in
 * both places is caught automatically and must be classified here, so the guard cannot
 * silently miss a fifth pair.
 *
 * The end state is one copy: the MDX page is the single source of its text (the
 * site renders it, /docs/<slug>.md and llms-full.txt are generated from it, and
 * gate:docs-snippets compiles its code), and a docs/<slug>.md beside it is only
 * a pointer to the site, which the last test here enforces for every slug that
 * is not classified below. quick-start left first (docs redesign, milestone 1).
 * A classified pair leaves the same way once its markdown-only content has been
 * moved into the MDX page and the markdown has become a pointer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCS_DIR = join(ROOT, 'docs');

const MDX_DIR = join(ROOT, 'apps', 'demo', 'content', 'docs');
const mdPath = (slug) => join(DOCS_DIR, `${slug}.md`);
const pagePath = (slug) => [join(MDX_DIR, `${slug}.mdx`), join(MDX_DIR, slug, 'index.mdx')].find((file) => existsSync(file)) ?? join(MDX_DIR, `${slug}.mdx`);

test('public React entry guides share the one-command wallet installation contract', () => {
  for (const file of ['README.md', 'packages/sdk/README.md', 'packages/react/README.md',
    'apps/demo/content/docs/quick-start.mdx', 'apps/demo/src/app/content.tsx', 'apps/demo/content/docs/installation.mdx']) {
    // llms-full.txt is generated from the MDX page above at build time, so the
    // MDX file is the one to check; the e2e suite reads the served file.
    const source = readFileSync(join(ROOT, file), 'utf8');
    assert.ok(source.includes('npm install @partylayer/react @tanstack/react-query'), file);
    assert.ok(!source.includes('@tanstack/react-query @tanstack/react-query'), file);
    assert.ok(!source.includes('npm install @partylayer/sdk @partylayer/react'), file);
  }
});

test('Vue guides share one install command, matching what the Vue template installs', () => {
  // dev-and-staging once said `npm install @partylayer/vue` while the Vue README
  // required more packages, including a required peer.
  const command = 'npm install @partylayer/vue @partylayer/sdk @partylayer/session @tanstack/vue-query';
  for (const file of ['packages/vue/README.md', 'docs/dev-and-staging.md', 'apps/demo/content/docs/dev-and-staging.mdx']) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    assert.ok(source.includes(command), file);
    assert.doesNotMatch(source, /npm install @partylayer\/vue\s*$/m, file);
  }
  const template = JSON.parse(readFileSync(join(ROOT, 'packages/create-partylayer-app/templates/vue-nuxt-pinia/_package.json'), 'utf8'));
  for (const name of command.split(' ').slice(2)) assert.ok(name in template.dependencies, `vue-nuxt-pinia template lacks ${name}`);
});

test('generated apps retain the branded default connection experience', () => {
  for (const template of ['react-vite', 'next-ssr', 'react-tokenization', 'react-dvp']) {
    const entry = template === 'next-ssr' ? 'components/ConnectButton.tsx' : 'src/App.tsx';
    const source = readFileSync(join(ROOT, 'packages/create-partylayer-app/templates', template, entry), 'utf8');
    assert.ok(source.includes('ConnectButton'), `${template} must use the PartyLayer button`);
    assert.doesNotMatch(source, /showAttribution\s*=\s*\{false\}/);
  }
  for (const [template, entry] of [['vanilla', 'src/main.ts'], ['vue-nuxt-pinia', 'app.vue']]) {
    const source = readFileSync(join(ROOT, 'packages/create-partylayer-app/templates', template, entry), 'utf8');
    assert.ok(source.includes('Powered by PartyLayer'), template);
    assert.ok(source.includes('https://partylayer.xyz'), template);
  }
});

/**
 * How each shared-slug pair is treated. `enforce` pairs must have identical heading
 * sets. A `known-divergence` pair is two different documents that share a slug; its
 * `reason` explains why, and the guard asserts the divergence persists rather than
 * silently skipping it.
 */
const CLASSIFICATION = {
  'generic-bridge': { mode: 'enforce' },
  'authentication': { mode: 'enforce' },
  'transaction-lifecycle': { mode: 'enforce' },
  'swaps': { mode: 'enforce' },
  'wallet-balances': { mode: 'enforce' },
  'partylayer-and-canton-topology': { mode: 'enforce' },
  'dev-and-staging': { mode: 'enforce' },
  'production-checklist': { mode: 'enforce' },
  'performance': { mode: 'enforce' },
  'observability': { mode: 'enforce' },
  'multi-party-patterns': { mode: 'enforce' },
  'privacy-and-reads': { mode: 'enforce' },
  'migration': { mode: 'enforce' },
  'ai-integration': { mode: 'enforce' },
};

const FIX = (slug) =>
  `Bring docs/${slug}.md and apps/demo/content/docs/${slug}.mdx back into agreement ` +
  `(the markdown is the source of truth), or, if they are meant to differ, classify the pair in ` +
  `scripts/gate/docs-drift.test.mjs.`;

/** Every slug that has both a markdown file and a site page. Derived, not hardcoded. */
function discoverPairs() {
  return Object.keys(CLASSIFICATION).filter((slug) => existsSync(mdPath(slug)) && existsSync(pagePath(slug))).sort();
}

/** Collapse the trivia that differs between markdown and JSX but carries no meaning. */
function normalizeHeading(raw) {
  return raw
    .replace(/`/g, '') // markdown inline-code ticks
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The `##` and `###` headings of a markdown doc (the H1 title is intentionally excluded). */
function markdownHeadings(slug) {
  const text = readFileSync(mdPath(slug), 'utf8');
  const out = [];
  for (const line of text.split('\n')) {
    const m = /^(#{2,3})\s+(.*)$/.exec(line);
    if (m) out.push(normalizeHeading(m[2]));
  }
  return out;
}

/** The `##` and `###` headings of an MDX page (matching markdownHeadings' levels), without their `[#id]`. */
function pageHeadings(slug) {
  const text = readFileSync(pagePath(slug), 'utf8').replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1\s*$/gm, '');
  const out = [];
  for (const line of text.split('\n')) {
    const m = /^(#{2,3})\s+(.*?)(?:\s+\[#[^\]]+\])?$/.exec(line);
    if (m) out.push(normalizeHeading(m[2].replace(/\\([\\`*_[\]<>{}~&|])/g, '$1')));
  }
  return out;
}

/** Set difference a \ b, preserving order and duplicates from a. */
function missingFrom(a, b) {
  const bset = new Set(b);
  return a.filter((x) => !bset.has(x));
}

const PAIRS = discoverPairs();

test('every classified pair still exists in both places', () => {
  // A pair leaves the classification when its markdown becomes a pointer (see the last test).
  const stale = Object.keys(CLASSIFICATION).filter((slug) => !PAIRS.includes(slug));
  assert.deepEqual(stale, [], `Classified pairs no longer exist in both places: ${stale.join(', ')}.`);
});

for (const slug of PAIRS) {
  const { mode, reason } = CLASSIFICATION[slug] ?? {};

  if (mode === 'enforce') {
    test(`${slug}: markdown and site page have the same section headings`, () => {
      const md = markdownHeadings(slug);
      const page = pageHeadings(slug);
      const onlyInMarkdown = missingFrom(md, page);
      const onlyInPage = missingFrom(page, md);
      const parts = [];
      if (onlyInMarkdown.length) {
        parts.push(
          `the site page is missing ${onlyInMarkdown.length} heading(s) that docs/${slug}.md has: ` +
            onlyInMarkdown.map((h) => `"${h}"`).join(', '),
        );
      }
      if (onlyInPage.length) {
        parts.push(
          `docs/${slug}.md is missing ${onlyInPage.length} heading(s) that the site page has: ` +
            onlyInPage.map((h) => `"${h}"`).join(', '),
        );
      }
      assert.ok(
        onlyInMarkdown.length === 0 && onlyInPage.length === 0,
        `Docs drift in "${slug}": ${parts.join('; ')}. ${FIX(slug)}`,
      );
    });
  }

  if (mode === 'known-divergence') {
    test(`${slug}: documented divergence still holds (not silently reconciled)`, () => {
      const md = new Set(markdownHeadings(slug));
      const page = new Set(pageHeadings(slug));
      const shared = [...md].filter((h) => page.has(h));
      // If the two ever converge on the same headings, the exception is stale: promote to enforce.
      assert.ok(
        shared.length < md.size || shared.length < page.size,
        `"${slug}" is classified as a known divergence, but docs/${slug}.md and the site page now ` +
          `share the same section headings. Promote it to 'enforce' in ` +
          `scripts/gate/docs-drift.test.mjs and remove the divergence note. Reason on record: ${reason}`,
      );
    });
  }
}

test('a page written in MDX has no second copy under docs/ (a pointer at most)', () => {
  const slugs = readdirSync(MDX_DIR, { recursive: true })
    .filter((f) => String(f).endsWith('.mdx'))
    .map((f) => String(f).slice(0, -4));
  for (const slug of slugs) {
    if (!existsSync(mdPath(slug)) || CLASSIFICATION[slug]) continue;
    const text = readFileSync(mdPath(slug), 'utf8');
    assert.ok(text.includes(`https://partylayer.xyz/docs/${slug}`), `docs/${slug}.md must point to https://partylayer.xyz/docs/${slug}`);
    assert.doesNotMatch(text, /^##+ /m, `docs/${slug}.md has sections again. apps/demo/content/docs/${slug}.mdx is the only copy of this page; keep docs/${slug}.md a pointer.`);
    assert.doesNotMatch(text, /^```/m, `docs/${slug}.md has code again; examples belong in apps/demo/content/docs/${slug}.mdx.`);
  }
});

test('published package READMEs link with absolute URLs (relative links 404 on npmjs.com)', () => {
  const dirs = [];
  for (const base of ['packages', 'packages/adapters']) {
    for (const name of readdirSync(join(ROOT, base))) dirs.push(join(ROOT, base, name));
  }
  const offenders = [];
  for (const dir of dirs) {
    const manifest = join(dir, 'package.json');
    const readme = join(dir, 'README.md');
    if (!existsSync(manifest) || !existsSync(readme)) continue;
    if (JSON.parse(readFileSync(manifest, 'utf8')).private === true) continue;
    const source = readFileSync(readme, 'utf8');
    for (const match of source.matchAll(/\]\(((?!https?:|mailto:|#)[^)\s]+)\)/g)) {
      offenders.push(`${dir.slice(ROOT.length + 1)}/README.md: ${match[1]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('docs state the kit defaults: attribution off, English unless locale="auto"', () => {
  // showAttribution defaults to false and an omitted locale means English;
  // READMEs once claimed the opposite.
  const files = ['README.md', 'packages/react/README.md', 'packages/create-partylayer-app/README.md',
    'apps/demo/content/docs/quick-start.mdx', 'docs/migration.md', 'docs/platform-roadmap.md',
    'apps/demo/content/docs/introduction.mdx', 'apps/demo/content/docs/rainbowkit-for-canton.mdx',
    ...['react-vite', 'next-ssr', 'react-tokenization', 'react-dvp'].map((t) => `packages/create-partylayer-app/templates/${t}/README.md`)];
  for (const file of files) {
    const source = readFileSync(join(ROOT, file), 'utf8').replace(/\s+/g, ' ');
    assert.doesNotMatch(source, /Powered by PartyLayer\W*(\*\*)? (attribution )?by default/i, file);
    assert.doesNotMatch(source, /default \*\*Powered by PartyLayer\*\*|attribution by default|default attribution|connection UI shows \*\*Powered/i, file);
    assert.doesNotMatch(source, /`locale` is omitted, the first supported browser/, file);
  }
});

test('README SDK snippets use every variable they declare (Vite templates set noUnusedLocals)', () => {
  for (const file of ['README.md', 'packages/sdk/README.md']) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    // The runnable quick-start snippets (the ones that list wallets).
    for (const [, code] of source.matchAll(/```tsx?\n([\s\S]*?)```/g)) {
      if (!code.includes('listWallets(')) continue;
      for (const [, name] of code.matchAll(/^(?:const|let) (\w+) =/gm)) {
        const uses = code.match(new RegExp(`\\b${name}\\b`, 'g'))?.length ?? 0;
        assert.ok(uses > 1, `${file}: \`${name}\` is declared but never used (TS6133 under noUnusedLocals)`);
      }
    }
  }
});

test('entry READMEs say when wallet runtimes load (at the first wallet list, for popup safety)', () => {
  for (const file of ['README.md', 'packages/sdk/README.md']) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    assert.doesNotMatch(source, /runtimes are (included|dependencies of the kit) and load as needed/, file);
    assert.match(source, /wallet window opens inside the user's click/, file);
  }
});
