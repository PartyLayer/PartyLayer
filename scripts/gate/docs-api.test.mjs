/**
 * Docs API contract (gate:docs-api): the docs name only APIs that exist,
 * document every public export, and do not pin stale version floors.
 *
 * Reads the MDX docs pages (apps/demo/content/docs) and the public API of
 * every published PartyLayer entry point, as their built type declarations
 * export it (the surface gate:api snapshots; this runs after gate:build).
 *
 * (a) Every PartyLayer API a page presents must exist:
 *     - each name imported from `@partylayer/...` in any code block is exported
 *       by that entry point;
 *     - each `client.<member>` in code or inline code is a member of
 *       PartyLayerClient;
 *     - each hook named in inline code (`useX`) is exported by a PartyLayer
 *       entry point, or allowlisted as another library's hook.
 *     A page documenting `useTransfer` or `client.transfer`, which never
 *     existed, fails here.
 * (b) Every public export of the main entry points is named on some page, or
 *     listed with a reason in fixtures/docs-api-allowlist.json. A listed name
 *     that a page now documents, or that is no longer exported, fails too, so
 *     the list stays exact.
 * (c) A version floor written in prose ("React 3.1.0+", "SDK 0.20 or later",
 *     "@partylayer/core 0.16.2 or later") must not be older than the
 *     package's current major.minor, unless the sentence is a "since" note
 *     ("since 3.6.0"). Current versions belong in <PackageVersions />, which
 *     renders them from package.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { mdxPages } from './docs-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOWLIST = JSON.parse(readFileSync(join(ROOT, 'scripts/gate/fixtures/docs-api-allowlist.json'), 'utf8'));

/** Every published entry point: `@partylayer/<dir>` plus its `exports` subpaths. */
function entryPoints() {
  const out = [];
  // WalletConnect's is the one wallet package an app installs, so the docs name it.
  for (const dir of [...readdirSync(join(ROOT, 'packages')), 'adapters/walletconnect']) {
    let manifest;
    try { manifest = JSON.parse(readFileSync(join(ROOT, 'packages', dir, 'package.json'), 'utf8')); } catch { continue; }
    if (manifest.private || !manifest.name.startsWith('@partylayer/') || !manifest.exports) continue;
    for (const key of Object.keys(manifest.exports)) {
      if (key.endsWith('package.json')) continue;
      out.push(key === '.' ? manifest.name : `${manifest.name}/${key.replace(/^\.\//, '')}`);
    }
  }
  return out.sort();
}

/** Names each entry point exports, and the members of PartyLayerClient, from the built declarations. */
function publicApi(specifiers) {
  const parent = join(ROOT, 'node_modules/.cache');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'partylayer-docs-api-'));
  try {
    const probe = join(dir, 'probe.ts');
    writeFileSync(probe, `${specifiers.map((s, i) => `import * as m${i} from '${s}';`).join('\n')}
import type { PartyLayerClient } from '@partylayer/sdk';
export type Client = PartyLayerClient;
`);
    const program = ts.createProgram([probe], {
      noEmit: true, skipLibCheck: true, strict: true, target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, types: [],
    });
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(probe);
    const exportsOf = new Map();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier.text;
      const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
      if (specifier === '@partylayer/sdk' && statement.importClause?.isTypeOnly) continue;
      assert.ok(symbol, `cannot resolve ${specifier}; run pnpm build first`);
      exportsOf.set(specifier, new Set(checker.getExportsOfModule(symbol).map((e) => e.name).filter((n) => n !== 'default')));
    }
    const alias = source.statements.find((s) => ts.isTypeAliasDeclaration(s) && s.name.text === 'Client');
    const clientType = checker.getTypeAtLocation(alias.name);
    const clientMembers = new Set(checker.getPropertiesOfType(clientType).map((p) => p.name));
    return { exportsOf, clientMembers };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const pages = mdxPages();
const specifiers = entryPoints();
const { exportsOf, clientMembers } = publicApi(specifiers);
const allExports = new Set([...exportsOf.values()].flatMap((s) => [...s]));

const FENCE = /^(`{3,})([^\n]*)\n([\s\S]*?)\n\1\s*$/gm;
/** Code blocks and prose of a page, with the line each starts on. */
function split(body) {
  const fences = [];
  for (const m of body.matchAll(FENCE)) fences.push({ lang: m[2].split(/\s/)[0], code: m[3], line: body.slice(0, m.index).split('\n').length + 1 });
  return { fences, prose: body.replace(FENCE, (block) => block.replace(/[^\n]/g, ' ')) };
}
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
/** Lines before the body (the frontmatter), so messages give the file's own line numbers. */
const bodyOffset = (page) => {
  const source = readFileSync(join(ROOT, page.file), 'utf8');
  return source.slice(0, source.length - page.body.length).split('\n').length - 1;
};
const inlineCode = (prose) => [...prose.matchAll(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g)].map((m) => ({ code: m[2].trim(), index: m.index }));

test('(a) the docs name only PartyLayer APIs that exist', () => {
  const problems = [];
  const hooksAllowed = new Set(Object.keys(ALLOWLIST.otherLibraryHooks));
  for (const page of pages) {
    const { fences, prose } = split(page.body);
    const offset = bodyOffset(page);
    const at = (line) => `${page.file}:${line + offset}`;
    for (const fence of fences) {
      for (const m of fence.code.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"](@partylayer\/[^'"]+)['"]/g)) {
        const line = fence.line + fence.code.slice(0, m.index).split('\n').length - 1;
        if (!exportsOf.has(m[3])) {
          if (!ALLOWLIST.importPaths[m[3]]) problems.push(`${at(line)}: ${m[3]} is not a published entry point`);
          continue;
        }
        for (const raw of m[2].split(',')) {
          const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
          if (name && !exportsOf.get(m[3]).has(name)) problems.push(`${at(line)}: ${m[3]} does not export ${name}`);
        }
      }
      if (/^(ts|tsx|typescript|js|jsx|javascript|vue)$/.test(fence.lang)) {
        for (const m of fence.code.matchAll(/\bclient\.(\w+)/g)) {
          if (!clientMembers.has(m[1])) problems.push(`${at(fence.line + fence.code.slice(0, m.index).split('\n').length - 1)}: client.${m[1]} is not a PartyLayerClient member`);
        }
      }
    }
    for (const { code, index } of inlineCode(prose)) {
      const line = lineOf(prose, index);
      const client = /^client\.(\w+)/.exec(code);
      if (client && !clientMembers.has(client[1])) problems.push(`${at(line)}: client.${client[1]} is not a PartyLayerClient member`);
      const hook = /^(use[A-Z]\w*)(\(.*\))?$/.exec(code);
      if (hook && !allExports.has(hook[1]) && !hooksAllowed.has(hook[1])) problems.push(`${at(line)}: ${hook[1]} is not exported by any PartyLayer entry point`);
    }
  }
  assert.deepEqual(problems, [], 'Fix the page, or list another library\'s hook under otherLibraryHooks in scripts/gate/fixtures/docs-api-allowlist.json.');
});

test('(b) every public export of the main entry points is documented or listed with a reason', () => {
  const text = pages.map((p) => p.body).join('\n');
  const words = new Set(text.match(/[A-Za-z_$][\w$]*/g));
  // A key is an export name, or a /regular expression/ for a family of names
  // (for example every hook's Parameters and ReturnType types).
  const listed = (specifier) => Object.entries(ALLOWLIST.undocumentedExports[specifier] ?? {}).map(([key, reason]) => ({
    key, reason, test: key.startsWith('/') ? ((n) => new RegExp(key.slice(1, -1)).test(n)) : ((n) => n === key), used: false,
  }));
  const undocumented = [];
  const stale = [];
  for (const specifier of Object.keys(ALLOWLIST.undocumentedExports)) {
    assert.ok(ALLOWLIST.mainEntryPoints.includes(specifier), `docs-api-allowlist.json lists ${specifier}, which is not in mainEntryPoints`);
  }
  for (const specifier of ALLOWLIST.mainEntryPoints) {
    assert.ok(exportsOf.has(specifier), `${specifier} is not a published entry point`);
    const entries = listed(specifier);
    for (const entry of entries) assert.ok(typeof entry.reason === 'string' && entry.reason.length > 10, `${specifier} ${entry.key}: give a reason`);
    for (const name of exportsOf.get(specifier)) {
      const entry = entries.find((e) => e.test(name));
      if (entry) {
        entry.used = true;
        if (words.has(name) && !entry.key.startsWith('/')) stale.push(`${specifier} ${name}: now documented`);
      } else if (!words.has(name)) undocumented.push(`${specifier} ${name}`);
    }
    for (const entry of entries) if (!entry.used) stale.push(`${specifier} ${entry.key}: matches no export`);
  }
  assert.deepEqual(undocumented, [], 'Document these exports on a docs page, or list each under undocumentedExports in scripts/gate/fixtures/docs-api-allowlist.json with a reason.');
  assert.deepEqual(stale, [], 'Remove these entries from undocumentedExports in scripts/gate/fixtures/docs-api-allowlist.json.');
});

/** Current major.minor of each package a floor may name. */
function currentVersions() {
  const out = {};
  for (const dir of readdirSync(join(ROOT, 'packages'))) {
    try {
      const { name, version } = JSON.parse(readFileSync(join(ROOT, 'packages', dir, 'package.json'), 'utf8'));
      out[name] = version.split('.').slice(0, 2).map(Number);
    } catch { /* not a package */ }
  }
  return out;
}

/** "React 3.1.0+", "SDK 0.20 or later", "@partylayer/core 0.16.2 or later", ">= 0.20" after a package name. */
function versionFloors(prose) {
  const names = '(@partylayer\\/[\\w-]+|create-partylayer-app|PartyLayer React|React|SDK|CLI)';
  const pattern = new RegExp(`${names}(?:@|\\s+|\\s*>=\\s*)v?(\\d+)\\.(\\d+)(?:\\.\\d+)?(\\+|\\s+or\\s+(?:later|newer)|\\s+and\\s+later)?`, 'g');
  const out = [];
  for (const m of prose.matchAll(pattern)) {
    const [, rawName, major, minor, floorMark] = m;
    const isFloor = Boolean(floorMark) || /\s*>=/.test(m[0]);
    if (!isFloor) continue;
    const name = rawName.startsWith('@partylayer/') || rawName === 'create-partylayer-app' ? rawName
      : rawName === 'SDK' ? '@partylayer/sdk' : rawName === 'CLI' ? 'create-partylayer-app'
      : Number(major) < 10 ? '@partylayer/react' : null; // "React 18+" is React itself
    if (!name) continue;
    const start = Math.max(prose.lastIndexOf('.', m.index), prose.lastIndexOf('\n', m.index));
    const sentence = prose.slice(start + 1, m.index + m[0].length + 40);
    out.push({ name, version: [Number(major), Number(minor)], text: m[0], index: m.index, since: /\bsince\b/i.test(sentence) });
  }
  return out;
}

test('(c) version floors in prose are current, or "since" notes', () => {
  const current = currentVersions();
  const stale = [];
  for (const page of pages) {
    const { prose } = split(page.body);
    for (const floor of versionFloors(prose)) {
      const now = current[floor.name];
      if (!now || floor.since) continue;
      const older = floor.version[0] < now[0] || (floor.version[0] === now[0] && floor.version[1] < now[1]);
      if (older) stale.push(`${page.file}:${lineOf(prose, floor.index) + bodyOffset(page)}: "${floor.text}" is older than ${floor.name} ${now.join('.')}`);
    }
  }
  assert.deepEqual(stale, [], 'Drop the floor (current versions come from <PackageVersions />), or phrase it as a "since x.y" note where the version matters.');
});

/**
 * (d) PartyLayer connects wallets through CIP-0103 generic paths; a dedicated
 * integration exists only where a wallet has no CIP-0103 support. The docs
 * describe that in plain words, so "adapter" appears only as a literal API
 * identifier in inline or fenced code (`adapters`, `additionalAdapters`,
 * `NativeCIP0103Adapter`, the registry's `discovery-adapter` transport, a
 * wallet SDK's `ProviderAdapter` ...), never in prose, headings, link text,
 * titles or descriptions.
 */
test('(d) "adapter" appears only inside code', () => {
  const offenders = [];
  for (const page of pages) {
    const { prose } = split(page.body);
    // Heading ids ([#custom-adapter]) and link targets are not read as prose.
    const text = prose.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (m) => m.replace(/[^\n]/g, ' '))
      .replace(/ \[#[^\]]+\]$/gm, (m) => m.replace(/[^\n]/g, ' '))
      .replace(/\]\([^)]*\)/g, (m) => m.replace(/[^\n]/g, ' '));
    for (const m of text.matchAll(/[A-Za-z-]*adapter[A-Za-z-]*/gi)) {
      offenders.push(`${page.file}:${lineOf(text, m.index) + bodyOffset(page)}: "${m[0]}"`);
    }
    for (const field of ['title', 'metaTitle', 'navTitle', 'heading', 'description']) {
      if (/adapter/i.test(page.frontmatter?.[field] ?? '')) offenders.push(`${page.file}: frontmatter ${field}`);
    }
  }
  assert.deepEqual(offenders, [], 'Say "wallet integration", "custom wallet integration" or "official provider SDK" in prose; keep "adapter" only in code identifiers.');
});
