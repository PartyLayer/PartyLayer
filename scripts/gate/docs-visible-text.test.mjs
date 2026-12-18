/**
 * Visible-text equality for migrated docs pages (gate:docs-text).
 *
 * When a page moves from the hand-written TSX system to MDX, a reader must
 * not lose a word. For each migrated page this compares the visible text of
 * the new page with a baseline captured from the legacy page before it was
 * deleted (fixtures/docs-text/<slug>.legacy.txt, made by
 * `node scripts/gate/docs-visible-text.mjs --capture <url> <slug>`). Text is
 * compared block by block (see docs-visible-text.mjs). Every difference must
 * be listed, with its reason, in fixtures/docs-text/<slug>.edits.json; an
 * unlisted difference fails, and so does a listed edit that no longer
 * happens, so the record of intended edits stays exact.
 *
 * The same file can pin the page's head: `head` holds the legacy <title>,
 * meta description, canonical URL and og:url, and `headEdits` lists each
 * intended change ({ field, to, reason }). The new page must match the legacy
 * head apart from those, so a migration keeps every URL, title and canonical.
 *
 * The new page is read from the production build (.next/server/app/docs/
 * <slug>.html, so this runs after `pnpm build`), or from a running server
 * when DOCS_TEXT_BASE_URL is set (e.g. http://localhost:3491).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffBlocks, visibleTextBlocks } from './docs-visible-text.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURES = join(ROOT, 'scripts/gate/fixtures/docs-text');
const BUILT = join(ROOT, 'apps/demo/.next/server/app');

async function newPageHtml(url) {
  if (process.env.DOCS_TEXT_BASE_URL) {
    // The page comes from a fixture file and the server from the environment:
    // only a docs path on a local server is fetched.
    assert.match(url, /^\/docs(?:\/[a-z0-9-]+)*$/, `${url} is not a docs path`);
    const base = new URL(process.env.DOCS_TEXT_BASE_URL);
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), `DOCS_TEXT_BASE_URL must be a local server, not ${base.host}`);
    const res = await fetch(new URL(url, base.origin));
    assert.equal(res.status, 200, `${url} answered ${res.status}`);
    return res.text();
  }
  const file = join(BUILT, `${url.replace(/^\//, '')}.html`);
  assert.ok(existsSync(file), `${file} is missing. Run \`pnpm --filter partylayer-demo build\` first, or set DOCS_TEXT_BASE_URL to a running server.`);
  return readFileSync(file, 'utf8');
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Package versions are generated from the manifests (<PackageVersions />,
 * version chips) and change with every release; gate:docs-api checks them.
 * Compare text with every version number masked, so a release does not read
 * as a lost word.
 */
const versionless = (text) => text.replace(/(?<![\w.])\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?(?![\w.])/g, '<version>');

// &amp; is decoded last, so an encoded entity such as &amp;lt; stays "&lt;" instead of becoming "<".
const decode = (value) => value?.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The head fields a migration must keep, read from a rendered page. */
function headOf(html) {
  const head = html.slice(0, html.indexOf('</head>'));
  const get = (pattern) => decode(pattern.exec(head)?.[1]);
  return {
    title: get(/<title>([^<]*)<\/title>/),
    description: get(/<meta name="description" content="([^"]*)"/),
    canonical: get(/<link rel="canonical" href="([^"]*)"/),
    ogUrl: get(/<meta property="og:url" content="([^"]*)"/),
  };
}

for (const name of readdirSync(FIXTURES).filter((f) => f.endsWith('.edits.json'))) {
  const spec = JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
  test(`${spec.page}: the MDX page keeps every word of the legacy page, apart from the listed edits`, async () => {
    const before = readFileSync(join(FIXTURES, spec.legacy), 'utf8').trimEnd().split('\n').map(versionless);
    const html = await newPageHtml(spec.page);
    const after = visibleTextBlocks(html).map(versionless);
    const hunks = diffBlocks(before, after);
    const unused = spec.edits.map((e) => ({ ...e, remove: e.remove.map(versionless), add: e.add.map(versionless) }));
    const unexpected = [];
    for (const hunk of hunks) {
      const at = unused.findIndex((e) => same(e.remove, hunk.remove) && same(e.add, hunk.add));
      if (at === -1) unexpected.push(hunk);
      else unused.splice(at, 1);
    }
    assert.deepEqual(unexpected, [], `Unlisted text differences on ${spec.page}. If intended, add each to scripts/gate/fixtures/docs-text/${name} with a reason.`);
    assert.deepEqual(unused.map((e) => e.reason), [], `Listed edits that no longer happen on ${spec.page}; remove them from ${name}.`);
    if (spec.head) {
      const expected = { ...spec.head };
      for (const edit of spec.headEdits ?? []) {
        assert.ok(edit.field in expected && edit.reason, `${name}: a head edit names a known field and gives a reason`);
        expected[edit.field] = edit.to;
      }
      assert.deepEqual(headOf(html), expected, `The head of ${spec.page} differs from the legacy page. If intended, list the change under headEdits in ${name} with a reason.`);
    }
  });
}
