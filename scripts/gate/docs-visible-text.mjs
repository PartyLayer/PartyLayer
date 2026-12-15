/**
 * Visible text of a docs page, as a list of blocks, for the migration
 * equality test (docs-visible-text.test.mjs).
 *
 * A block is the text of one paragraph, heading, list item, table cell,
 * button or callout, with whitespace collapsed; a code block contributes one
 * block per line, prefixed "code: ". Comparing blocks rather than one long
 * string makes a failure name the paragraph that changed.
 *
 * Only what a reader sees is kept: scripts, styles, SVG, `hidden` and
 * `aria-hidden` subtrees, and anything marked `data-docs-chrome` (code-block
 * file names, copy buttons) are skipped, so an inactive tab panel does not
 * count. The legacy pages had no such markers, so `legacy: true` recognises
 * their chrome by shape (see isLegacyChrome).
 */
import { parse } from 'parse5';

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head']);
const BLOCK_TAGS = new Set([
  'p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'button', 'td', 'th', 'dt', 'dd',
  'figcaption', 'summary', 'blockquote', 'div', 'section', 'article', 'main', 'aside',
  'ol', 'ul', 'table', 'figure', 'nav', 'header', 'footer',
]);

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
const elements = (node) => (node.childNodes ?? []).filter((c) => c.tagName);

function textOf(node) {
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes ?? []).map(textOf).join('');
}

function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The legacy layout's chrome inside <main>: the bar above each code block
 * (its language label and Copy button) and the Previous/Next links at the end.
 */
function isLegacyChrome(node) {
  if (node.tagName === 'button' && /^(Copy|Copied)$/.test(textOf(node).trim())) return true;
  if (node.tagName === 'div' && node.parentNode) {
    const siblings = elements(node.parentNode);
    const next = siblings[siblings.indexOf(node) + 1];
    if (next?.tagName === 'pre') return true;
  }
  if (node.tagName === 'div') {
    const spans = [];
    for (const a of elements(node).filter((c) => c.tagName === 'a')) spans.push(textOf(elements(a)[0] ?? a).trim());
    if (spans.length && spans.every((s) => s === 'Previous' || s === 'Next')) return true;
  }
  return false;
}

function isHidden(node) {
  return attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true' || attr(node, 'data-docs-chrome') !== undefined;
}

/**
 * @param {string} html a full HTML document
 * @param {{ legacy?: boolean }} [options]
 * @returns {string[]}
 */
export function visibleTextBlocks(html, { legacy = false } = {}) {
  const document = parse(html);
  const root = legacy
    ? find(document, (n) => n.tagName === 'main')
    : find(document, (n) => n.tagName && attr(n, 'data-docs-body') !== undefined);
  if (!root) throw new Error(legacy ? 'No <main> in the legacy page.' : 'No [data-docs-body] in the page.');

  const blocks = [];
  let current = null; // { node, parts }
  const flush = () => {
    if (!current) return;
    const text = current.parts.join('').replace(/\u2060/g, '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (text) blocks.push(text);
    current = null;
  };

  function visit(node, block) {
    if (node.nodeName === '#text') {
      if (!current || current.node !== block) {
        flush();
        current = { node: block, parts: [] };
      }
      current.parts.push(node.value);
      return;
    }
    if (!node.tagName && node.nodeName !== '#document-fragment') return;
    if (SKIP_TAGS.has(node.tagName) || isHidden(node) || (legacy && isLegacyChrome(node))) return;
    if (node.tagName === 'pre') {
      flush();
      const lines = textOf(node).replace(/\n$/, '').split('\n');
      for (const line of lines) blocks.push(`code: ${line.replace(/\s+$/, '')}`);
      return;
    }
    if (node.tagName === 'br') {
      if (current) current.parts.push(' ');
      return;
    }
    const own = BLOCK_TAGS.has(node.tagName) ? node : block;
    if (own !== block) flush();
    for (const child of node.childNodes ?? []) visit(child, own);
    if (own !== block) flush();
  }

  visit(root, root);
  flush();
  return blocks;
}

/**
 * Line diff of two block lists as hunks of removed and added blocks, in order.
 * @returns {{ remove: string[], add: string[] }[]}
 */
export function diffBlocks(before, after) {
  const n = before.length;
  const m = after.length;
  const lcs = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const hunks = [];
  let hunk = null;
  const open = () => (hunk ??= { remove: [], add: [] });
  const close = () => { if (hunk) hunks.push(hunk); hunk = null; };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) { close(); i++; j++; }
    else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) { open().add.push(after[j++]); }
    else { open().remove.push(before[i++]); }
  }
  close();
  return hunks;
}

/*
 * Capture the baseline of a legacy page before it is migrated:
 *   node scripts/gate/docs-visible-text.mjs --capture http://localhost:3491/docs/hooks hooks
 * writes scripts/gate/fixtures/docs-text/hooks.legacy.txt from the page as the
 * legacy layout renders it.
 */
if (process.argv[2] === '--capture') {
  const [, , , url, slug] = process.argv;
  const { writeFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const html = await fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.text(); });
  const out = fileURLToPath(new URL(`./fixtures/docs-text/${slug}.legacy.txt`, import.meta.url));
  writeFileSync(out, `${visibleTextBlocks(html, { legacy: true }).join('\n')}\n`);
  console.log(`Wrote ${out}`);
}
