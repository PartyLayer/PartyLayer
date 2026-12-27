#!/usr/bin/env node
/**
 * gate:studio-scenarios. Studio (apps/studio) runs its scenarios in Sandpack
 * against the PartyLayer versions this repository publishes, so the code it
 * shows must compile against the current packages. This gate:
 *
 *   1. typechecks every TypeScript and JavaScript file of every scenario
 *      variant, as a reader would paste it, under strict TypeScript, against
 *      the workspace packages' public declarations (built from packages/*\/src
 *      by gate:build);
 *   2. checks every sandbox lists a version for each package it imports, and
 *      that PartyLayer versions are the ones in packages/*\/package.json;
 *   3. checks every "Open in docs" link names an MDX page under
 *      apps/demo/content/docs and, with a #fragment, a heading id on it;
 *   4. checks the text Studio shows never says "adapter" and carries no dot
 *      glyphs as decoration.
 *
 * The scenario modules are TypeScript; they are transpiled to a temporary
 * directory and imported, so the gate reads the same objects Studio renders.
 */
import ts from 'typescript';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const studio = join(root, 'apps/studio');
const require = createRequire(import.meta.url);
const { liveCatalog, sdkSubpathImports, studioPackageVersions } = require(join(studio, 'package-versions.js'));
// Scenarios are checked against this repository's packages, which take
// WalletConnect from its own package even before that release is versioned.
const versions = studioPackageVersions(true);

const failures = [];
const fail = (message) => failures.push(message);

// ── Load the scenario modules ────────────────────────────────────────────────
const cache = join(studio, 'node_modules/.cache');
mkdirSync(cache, { recursive: true });
const temporary = mkdtempSync(join(cache, 'studio-scenarios-'));

try {
  const sourceDir = join(studio, 'src/app/scenarios');
  const moduleDir = join(temporary, 'modules');
  const sources = readdirSync(sourceDir, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith('.ts'));
  for (const name of sources) {
    const code = readFileSync(join(sourceDir, name), 'utf8');
    let output = ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    // Point the module's own relative imports at the transpiled .mjs files.
    // preProcessFile reads real import declarations only, never the scenario
    // code that sits inside template strings.
    const imports = ts.preProcessFile(output, true, false).importedFiles
      .filter((file) => file.fileName.startsWith('.'))
      .sort((a, b) => b.pos - a.pos);
    for (const file of imports) {
      const end = output.indexOf(file.fileName, Math.max(0, file.pos - 2)) + file.fileName.length;
      output = output.slice(0, end) + '.mjs' + output.slice(end);
    }
    const target = join(moduleDir, name.replace(/\.ts$/, '.mjs'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, output);
  }
  process.env.STUDIO_PACKAGE_VERSIONS = JSON.stringify(versions);
  const sdkImports = sdkSubpathImports();
  process.env.STUDIO_SDK_IMPORTS = JSON.stringify(sdkImports);
  // Throws when apps/demo no longer exposes the catalog settings Studio mirrors.
  process.env.STUDIO_LIVE_CATALOG = JSON.stringify(liveCatalog(true));
  const { SCENARIOS, DRIVER_OPTIONS } = await import(pathToFileURL(join(moduleDir, 'catalog.mjs')).href);
  const { DEFINITIONS } = await import(pathToFileURL(join(moduleDir, 'definitions.mjs')).href);

  // ── 0. The SDK subpath imports Studio resolves for Sandpack ───────────────
  // LiveSandbox rewrites each specifier in the SDK's published entry; every
  // one must still appear in the entry and point at a file the build ships.
  const sdkEntry = readFileSync(join(root, 'packages/sdk/dist/index.js'), 'utf8');
  for (const { specifier, require: target } of sdkImports) {
    if (!sdkEntry.includes(`'${specifier}'`) && !sdkEntry.includes(`"${specifier}"`)) fail(`@partylayer/sdk dist/index.js no longer imports ${specifier}`);
    if (!existsSync(join(root, 'packages/sdk/dist', target))) fail(`@partylayer/sdk ${specifier} points at dist/${target}, which the build does not produce`);
  }
  const { resolveSdkImports } = await import(pathToFileURL(join(moduleDir, 'sandbox.mjs')).href);
  if (/['"]#partylayer-/.test(resolveSdkImports(sdkEntry))) fail('resolveSdkImports leaves a #partylayer- specifier in the SDK entry');

  // ── 1. Every scenario has code, every definition has a scenario ───────────
  const slugs = SCENARIOS.map((scenario) => scenario.slug);
  assert.deepEqual([...slugs].sort(), Object.keys(DEFINITIONS).sort(), 'catalog.ts and definitions.ts list the same scenarios');

  // ── 2. Versions ─────────────────────────────────────────────────────────────
  for (const [dir, name] of [['react', '@partylayer/react'], ['sdk', '@partylayer/sdk'], ['testing', '@partylayer/testing'], ['vue', '@partylayer/vue'], ['adapters/walletconnect', '@partylayer/adapter-walletconnect']]) {
    const published = JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8')).version;
    if (versions[name] !== published) fail(`${name}: Studio installs ${versions[name]}, the repository is at ${published}`);
  }

  // ── 3. Typecheck every variant ──────────────────────────────────────────────
  const files = [];
  const labels = new Map();
  for (const [slug, variants] of Object.entries(DEFINITIONS)) {
    for (const variant of variants) {
      const dir = join(temporary, 'sandboxes', `${slug}-${variant.key}`);
      for (const [path, file] of Object.entries(variant.files)) {
        if (path.startsWith('/node_modules/')) continue;
        const target = join(dir, path);
        mkdirSync(dirname(target), { recursive: true });
        if (path.endsWith('.vue')) {
          // The <script setup> block, checked as the JavaScript it is.
          const script = /<script setup>([\s\S]*?)<\/script>/.exec(file.code);
          assert.ok(script, `${slug} ${path}: no <script setup> block`);
          const scriptFile = target.replace(/\.vue$/, '.vue-script.js');
          writeFileSync(scriptFile, `${script[1]}\nexport {};\n`);
          files.push(scriptFile);
          labels.set(scriptFile, `${slug} (${variant.label}) ${path}`);
          continue;
        }
        writeFileSync(target, file.code);
        if (/\.(tsx?|jsx?)$/.test(path)) {
          files.push(target);
          labels.set(target, `${slug} (${variant.label}) ${path}`);
        }
        // Every package a file imports must be installed by the sandbox.
        for (const [, specifier] of file.code.matchAll(/from\s+['"]([^'".][^'"]*)['"]/g)) {
          const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
          const builtIn = ['react', 'react-dom'].includes(name) && variant.template === 'react-ts';
          if (!builtIn && !variant.dependencies[name]) fail(`${slug} (${variant.label}) ${path} imports ${specifier}, which the sandbox does not install`);
        }
      }
      for (const [name, version] of Object.entries(variant.dependencies)) {
        if (!version) fail(`${slug} (${variant.label}): no version for ${name}`);
      }
    }
  }
  const shims = join(temporary, 'shims.d.ts');
  writeFileSync(shims, "declare module '*.vue' { const component: import('vue').Component; export default component; }\ndeclare module '*.css';\n");
  files.push(shims);
  const program = ts.createProgram(files, {
    strict: true, noEmit: true, skipLibCheck: true, allowJs: true, checkJs: true,
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, esModuleInterop: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: ['react', 'react-dom'],
    typeRoots: [join(studio, 'node_modules/@types'), join(root, 'node_modules/@types')],
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  for (const diagnostic of diagnostics) {
    const label = diagnostic.file ? labels.get(diagnostic.file.fileName) ?? relative(root, diagnostic.file.fileName) : 'program';
    fail(`${label}: ${ts.formatDiagnostic(diagnostic, { getCanonicalFileName: (f) => f, getCurrentDirectory: () => root, getNewLine: () => '\n' }).trim()}`);
  }

  // ── 4. Docs links ───────────────────────────────────────────────────────────
  const docsDir = join(root, 'apps/demo/content/docs');
  let links = 0;
  for (const scenario of SCENARIOS) {
    for (const link of scenario.docs) {
      links += 1;
      const match = /^\/docs\/([\w/-]+)(?:#([\w-]+))?$/.exec(link.path);
      if (!match) { fail(`${scenario.slug}: docs link ${link.path} is not a /docs path`); continue; }
      const [, page, anchor] = match;
      const file = [join(docsDir, `${page}.mdx`), join(docsDir, page, 'index.mdx')].find(existsSync);
      if (!file) { fail(`${scenario.slug}: ${link.path} names no page under apps/demo/content/docs`); continue; }
      if (anchor && !readFileSync(file, 'utf8').includes(`[#${anchor}]`)) fail(`${scenario.slug}: ${link.path} has no heading [#${anchor}]`);
    }
  }

  // ── 5. Wording ──────────────────────────────────────────────────────────────
  const visibleText = [
    ...SCENARIOS.flatMap((s) => [s.title, s.nav, s.summary, s.intro, ...s.steps, ...s.docs.map((d) => d.label)]),
    ...Object.values(DRIVER_OPTIONS).flat().map((option) => option.label),
  ];
  for (const text of visibleText) {
    if (/adapter/i.test(text)) fail(`Studio text says "adapter": ${text}`);
    if (/[·•●○◦]/.test(text)) fail(`Studio text uses a dot glyph: ${text}`);
    if (text.length > 0 && /—/.test(text)) fail(`Studio text uses an em dash: ${text}`);
  }
  for (const scenario of SCENARIOS) {
    if (scenario.summary.length > 160) fail(`${scenario.slug}: summary is ${scenario.summary.length} characters; keep it under 160 for the meta description`);
  }
  for (const [slug, variants] of Object.entries(DEFINITIONS)) {
    for (const variant of variants) {
      for (const [path, file] of Object.entries(variant.files)) {
        if (file.hidden) continue;
        if (/[·•●○◦]/.test(file.code)) fail(`${slug} ${path}: dot glyph in visible code`);
      }
    }
  }

  if (failures.length) {
    console.error(`gate:studio-scenarios found ${failures.length} problem(s):\n`);
    for (const failure of failures) console.error(`- ${failure}\n`);
    process.exitCode = 1;
  } else {
    const variantCount = Object.values(DEFINITIONS).flat().length;
    console.log(`PASS: ${variantCount} Studio sandboxes across ${SCENARIOS.length} scenarios compile against the workspace packages; ${links} docs links resolve.`);
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
