#!/usr/bin/env node
/** Compile actual public entry-guide examples; no copied fixture can drift from the docs. */
import ts from 'typescript';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fences, harness, exportedNames } from './docs-snippet-fragments.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = file => readFileSync(join(root,file),'utf8');
const markdown = file => [...read(file).matchAll(/```tsx\n([\s\S]*?)\n```/g)].map(match => match[1]);
// These package READMEs contain complete SDK programs, including ts/typescript
// fences that the React entry-guide extractor intentionally does not select.
const compatibilityReadmes = ['console','loop','cantor8','nightly','send','bron']
  .map(name => `packages/adapters/${name}/README.md`);
const completeMarkdown = file => [...read(file).matchAll(/```(?:tsx|ts|typescript)\n([\s\S]*?)\n```/g)].map(match => match[1]);
function website(file) {
  const source = ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const snippets = [];
  function visit(node) {
    if (ts.isNoSubstitutionTemplateLiteral(node)) {
      const code = node.text;
      if (/from ['"]@partylayer\//.test(code) || code.includes("from './providers'") || code.startsWith('const walletConnect')) snippets.push(code);
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
  return snippets;
}
// MDX docs pages (apps/demo/content/docs) are the single source of their text,
// so their examples are compiled here directly, whatever the fence meta
// (```tsx tab="Next.js" title="app/providers.tsx" {1,4}).
// - quick-start: every tsx fence compiles as a complete file, as a reader pastes it.
// - every other page: every tsx, ts and typescript fence compiles strictly in
//   the fragment harness (docs-snippet-fragments.mjs), which imports the names
//   the PartyLayer entry points export and declares the placeholders below.
const mdx = file => [...read(file).matchAll(/```tsx[^\n]*\n([\s\S]*?)\n```/g)].map(match => match[1]);
const mdxFences = file => [...read(file).matchAll(/^(`{3,})(tsx|ts|typescript)\b[^\n]*\n([\s\S]*?)\n\1\s*$/gm)]
  .map(match => ({ language: match[2] === 'tsx' ? 'tsx' : 'ts', code: match[3] }));
const mdxPages = readdirSync(join(root,'apps/demo/content/docs'),{recursive:true})
  .filter(name => String(name).endsWith('.mdx')).map(name => `apps/demo/content/docs/${name}`).sort();
const QUICK_START = 'apps/demo/content/docs/quick-start.mdx';
const quickStart = mdx(QUICK_START);
// A fence that does not compile yet is listed, with its reason, in
// fixtures/docs-snippets-pending.json (keyed by page and a hash of the code).
// Editing such a fence changes its hash, so it must then compile or be listed
// again; a listed fence that compiles fails the gate until it leaves the list.
const PENDING = JSON.parse(read('scripts/gate/fixtures/docs-snippets-pending.json'));
const fenceKey = code => createHash('sha256').update(code).digest('hex').slice(0,12);
const MDX_IMPORTS = ['@partylayer/react','@partylayer/react/query','@partylayer/sdk','@partylayer/core','react'];
// Pages about another framework import its names first.
const MDX_PAGE_IMPORTS = {
  'apps/demo/content/docs/react-native.mdx': ['@partylayer/react-native','@partylayer/react-native/ui','@partylayer/sdk','@partylayer/core','react'],
  'apps/demo/content/docs/vue.mdx': ['@partylayer/vue','@partylayer/sdk','@partylayer/core'],
  'apps/demo/content/docs/testing.mdx': ['@partylayer/testing','@partylayer/testing/query','@partylayer/sdk','@partylayer/core'],
  'apps/demo/content/docs/cip-0103.mdx': ['@partylayer/provider','@partylayer/sdk','@partylayer/core'],
};
// The placeholders a docs fence may use without declaring them: the values a
// reader's app already has (a client, a provider, its own UI and logging
// functions, the command or context its app built). Anything else must be
// declared or imported in the fence itself.
const MDX_CONTEXT = {
  client: "declare const client: import('@partylayer/sdk').PartyLayerClient;",
  provider: "declare const provider: import('@partylayer/core').CIP0103Provider;",
  session: "declare const session: import('@partylayer/sdk').Session;",
  children: "declare const children: import('react').ReactNode;",
  showToast: 'declare function showToast(message: string): void;',
  showInstallPrompt: 'declare function showInstallPrompt(walletId: unknown): void;',
  Sentry: 'declare const Sentry: { captureException(error: unknown): void };',
  logError: 'declare function logError(error: unknown): void;',
  longRunningOperation: 'declare function longRunningOperation(): Promise<void>;',
  payload: 'declare const payload: { commands: unknown[] };',
  baseCommand: "declare const baseCommand: Parameters<typeof import('@partylayer/react/query').attachDisclosedContracts>[0];",
  factoryCid: 'declare const factoryCid: string;',
  ctxA: "declare const ctxA: import('@partylayer/react/query').TokenChoiceContext;",
  ctxB: "declare const ctxB: import('@partylayer/react/query').TokenChoiceContext;",
  walletXFactory: "declare const walletXFactory: import('@partylayer/sdk').OfficialAdapterFactory;",
  MyWalletAdapter: "declare const MyWalletAdapter: new () => import('@partylayer/core').WalletAdapter;",
  queryClient: "declare const queryClient: import('@tanstack/react-query').QueryClient;",
  isOpen: 'declare const isOpen: boolean;',
  setIsOpen: 'declare function setIsOpen(open: boolean): void;',
  handleConnect: 'declare function handleConnect(...args: any[]): void;',
  handleDisconnect: 'declare function handleDisconnect(...args: any[]): void;',
  handleError: 'declare function handleError(...args: any[]): void;',
  handler: 'declare function handler(...args: any[]): void;',
  holdings: "declare const holdings: import('@partylayer/react/query').TokenHoldingRef[];",
  partyId: 'declare const partyId: string;',
  commands: 'declare const commands: unknown[];',
  YourApp: 'declare function YourApp(): null;',
  MyContract: 'type MyContract = { contractId: string };',
  MyResult: 'type MyResult = { updateId: string };',
  MyVars: 'type MyVars = { amount: string };',
  fetchContract: 'declare function fetchContract(...args: any[]): Promise<MyContract | null>;',
  exercise: 'declare function exercise(variables: MyVars): Promise<MyResult>;',
  fetchEstimate: 'declare function fetchEstimate(...args: any[]): Promise<any>;',
  fetchPaid: 'declare function fetchPaid(...args: any[]): Promise<any>;',
};
const provider = quickStart.find(code => code.includes('export function Providers'));
const app = quickStart.find(code => /export default function/.test(code) && code.includes('ConnectButton') && !code.includes('PartyLayerKit'));
assert.ok(provider && app,'Quick-start provider and application examples must remain independently compilable');
const groups = [
  [QUICK_START,quickStart],
  ...['docs/wallet-ledger-reader.md', 'docs/transaction-lifecycle.md'].map(file => [file,completeMarkdown(file)]),
  ['docs/react-cookie-ssr.md',markdown('docs/react-cookie-ssr.md')],
  ['apps/demo/src/app/content.tsx',website('apps/demo/src/app/content.tsx')],
  ...compatibilityReadmes.map(file => [file,completeMarkdown(file)]),
];
// Package guides: every ts/tsx fence compiles under strict TypeScript as a
// reader would paste it. Fragments run in a harness (see
// docs-snippet-fragments.mjs) that imports the guide's packages and declares
// only the placeholders listed here; a fence that needs anything else fails.
const SDK = '@partylayer/sdk';
const sdkClient = { client: `declare const client: import('${SDK}').PartyLayerClient;` };
const guides = [
  { file: 'README.md', imports: ['@partylayer/react', SDK] },
  { file: 'packages/sdk/README.md', imports: [SDK], context: {
    myNativeCompatibleAdapter: `declare const myNativeCompatibleAdapter: import('${SDK}').WalletAdapter;`,
    ...sdkClient,
    createPartyLayer: `import { createPartyLayer } from '${SDK}';`,
  } },
  { file: 'packages/react/README.md', imports: ['@partylayer/react', '@partylayer/react/query', SDK, 'react'], context: {
    ...sdkClient,
    children: "declare const children: import('react').ReactNode;",
    isOpen: 'declare const isOpen: boolean;',
    setIsOpen: 'declare function setIsOpen(open: boolean): void;',
    partyId: 'declare const partyId: string;',
    send: 'declare function send(): void;',
    confirm: "declare const confirm: NonNullable<import('@partylayer/react').UseTransactionFlowParameters['confirm']>;",
    MyContract: 'type MyContract = { contractId: string };',
    MyResult: 'type MyResult = { updateId: string };',
    MyVars: 'type MyVars = { amount: string };',
    fetchContract: 'declare function fetchContract(): Promise<MyContract | null>;',
    exercise: 'declare function exercise(variables: MyVars): Promise<MyResult>;',
    fetchEstimate: "declare const fetchEstimate: Parameters<typeof import('@partylayer/react/query').useTransactionCostEstimate>[0]['estimate'];",
    fetchPaid: "declare const fetchPaid: Parameters<typeof import('@partylayer/react/query').usePaidTrafficCost>[0]['fetch'];",
    queryClient: "declare const queryClient: import('@tanstack/react-query').QueryClient;",
    queryKey: 'declare const queryKey: readonly unknown[];',
    update: 'declare function update(previous: unknown, variables: unknown): unknown;',
  } },
  { file: 'packages/session/README.md', imports: ['@partylayer/session'], context: {
    provider: "declare const provider: import('@partylayer/core').CIP0103Provider;",
    snapshot: "declare const snapshot: import('@partylayer/session').PersistedSessionSnapshot;",
    liveAccount: "declare const liveAccount: import('@partylayer/session').SessionAccount;",
    networkId: 'declare const networkId: string;',
    reconnect: 'declare function reconnect(): Promise<void>;',
    showReauthPrompt: 'declare function showReauthPrompt(): void;',
    submitTx: 'declare function submitTx(): Promise<unknown>;',
    queryClient: "declare const queryClient: import('@tanstack/query-core').QueryClient;",
  } },
  { file: 'packages/vue/README.md', imports: ['@partylayer/vue'], context: {
    provider: "declare const provider: import('@partylayer/core').CIP0103Provider;",
    fetchEstimate: 'declare function fetchEstimate(input: unknown): Promise<any>;',
    fetchPaid: 'declare function fetchPaid(input: unknown): Promise<any>;',
    txRef: "declare const txRef: import('vue').Ref<unknown>;",
    MyContract: 'type MyContract = { contractId: string };',
    MyResult: 'type MyResult = { updateId: string };',
    MyVars: 'type MyVars = { amount: string };',
    fetchContract: 'declare function fetchContract(key: unknown): Promise<MyContract | null>;',
    tmplRef: "declare const tmplRef: import('vue').Ref<string>;",
    exercise: 'declare function exercise(variables: MyVars): Promise<MyResult>;',
  } },
  { file: 'packages/testing/README.md', imports: ['@partylayer/testing'], context: {
    onReauthRequired: 'declare function onReauthRequired(): Promise<void>;',
    wallet: "declare const wallet: import('@partylayer/testing').MockWalletConfig;",
    session: 'declare const session: {};',
    query: 'declare const query: {};',
    page: "declare const page: { addInitScript(script: { content: string }): Promise<void> };",
  } },
  { file: 'docs/EVENT_SPEC.md', imports: ['@partylayer/react', SDK, '@partylayer/core', 'react'], context: {
    ...sdkClient,
    handler: `declare function handler(event: import('${SDK}').ErrorEvent): void;`,
    handleConnect: `declare function handleConnect(event: import('${SDK}').SessionConnectedEvent): void;`,
    handleDisconnect: `declare function handleDisconnect(event: import('${SDK}').SessionDisconnectedEvent): void;`,
    handleError: `declare function handleError(event: import('${SDK}').ErrorEvent): void;`,
    logError: 'declare function logError(error: unknown): void;',
    longRunningOperation: 'declare function longRunningOperation(): Promise<void>;',
  } },
  { file: 'docs/errors.md', imports: [SDK], context: sdkClient },
  { file: 'docs/operation-kit.md', imports: ['@partylayer/react/operations'], installs: true },
];
for (const name of ['README.md','packages/sdk/README.md','packages/react/README.md']) guides.find(guide => guide.file === name).installs = true;

// A guide may only import packages it tells the reader to install. npm hoisting
// hides a missing one; pnpm's strict node_modules does not (TS2307).
const packageOf = specifier => specifier.startsWith('@') ? specifier.split('/').slice(0,2).join('/') : specifier.split('/')[0];
for (const guide of guides.filter(guide => guide.installs)) {
  const text = read(guide.file);
  const installed = new Set([...text.matchAll(/(?:npm install|pnpm add|yarn add)((?: +[@\w./-]+)+)/g)]
    .flatMap(match => match[1].trim().split(/ +/)));
  for (const fence of fences(text,['ts','tsx','typescript'])) {
    for (const [, specifier] of fence.code.matchAll(/from '((?:@partylayer|@tanstack)\/[^']+)'/g)) {
      assert.ok(installed.has(packageOf(specifier)),
        `${guide.file} imports ${specifier} but never says \`npm install ${packageOf(specifier)}\``);
    }
  }
}
const parent = join(root,'apps/demo/node_modules/.cache');
mkdirSync(parent,{recursive:true});
const temporary = mkdtempSync(join(parent,'partylayer-docs-'));
try {
  const files = [];
  const labels = new Map();
  for (const [source,snippets] of groups) {
    assert.ok(snippets.length,`No examples selected from ${source}; review the extraction contract`);
    for (const [index,snippet] of snippets.entries()) {
      const code = snippet.includes('import ') ? snippet : `import { PartyLayerKit, ConnectButton } from '@partylayer/react';\n${snippet}`;
      const directory = join(temporary,`example-${files.length}`);
      mkdirSync(directory);
      const file = join(directory,'example.tsx');
      writeFileSync(file,code);files.push(file);labels.set(file,`${source} (code block ${index+1})`);
      if (code.includes("from './App'")) writeFileSync(join(directory,'App.tsx'),app);
      if (code.includes("from './providers'")) writeFileSync(join(directory,'providers.tsx'),provider);
    }
  }
  const options = {
    strict:true,noEmit:true,skipLibCheck:true,jsx:ts.JsxEmit.ReactJSX,
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
    esModuleInterop:true,types:['react','node'],
    typeRoots:[join(root,'apps/demo/node_modules/@types'),join(root,'node_modules/@types')],
  };
  const specifiers = [...new Set([...guides.flatMap(guide => guide.imports), ...MDX_IMPORTS, ...Object.values(MDX_PAGE_IMPORTS).flat()])];
  const probe = join(temporary,'exports.ts');
  writeFileSync(probe,specifiers.map((specifier,index) => `import * as m${index} from '${specifier}';`).join('\n'));
  const probeProgram = ts.createProgram([probe],options);
  const exportsOf = new Map(specifiers.map(specifier => [specifier,exportedNames(probeProgram,probe,specifier)]));
  const shims = join(temporary,'shims.d.ts');
  // Guides show Vite apps reading `import.meta.env` (as vite/client declares it).
  writeFileSync(shims,"declare module '*.vue' { const component: import('vue').Component; export default component; }\n"
    + "interface ImportMeta { readonly env: Readonly<Record<string, string | undefined>>; }\n");
  files.push(shims);
  for (const guide of guides) {
    const selected = fences(read(guide.file),['ts','tsx','typescript']);
    assert.ok(selected.length,`No examples selected from ${guide.file}; review the extraction contract`);
    // A fence whose first line names its file (`// partylayer.ts: ...`) is a
    // module the guide's other fences may import as `./partylayer`.
    const siblings = new Map(selected.flatMap(fence => {
      const named = /^\/\/ ([\w-]+)\.tsx?\b/.exec(fence.code);
      return named ? [[named[1],fence.code]] : [];
    }));
    for (const [index,fence] of selected.entries()) {
      const directory = join(temporary,`guide-${files.length}`);
      mkdirSync(directory);
      const file = join(directory,fence.language === 'tsx' ? 'example.tsx' : 'example.ts');
      writeFileSync(file,harness(fence.code,{tsx:fence.language === 'tsx',context:guide.context,
        imports:guide.imports.map(specifier => [specifier,exportsOf.get(specifier)])}));
      for (const [, name] of fence.code.matchAll(/from '\.\/([\w-]+)'/g)) {
        if (siblings.has(name)) writeFileSync(join(directory,`${name}.ts`),siblings.get(name));
      }
      files.push(file);labels.set(file,`${guide.file} (code block ${index+1}, strict)`);
    }
  }
  const pendingFiles = new Map();
  const mdxMeta = new Map();
  const seenPending = new Set();
  for (const page of mdxPages.filter(file => file !== QUICK_START)) {
    for (const [index,fence] of mdxFences(page).entries()) {
      const directory = join(temporary,`mdx-${files.length}`);
      mkdirSync(directory);
      const file = join(directory,fence.language === 'tsx' ? 'example.tsx' : 'example.ts');
      writeFileSync(file,harness(fence.code,{tsx:fence.language === 'tsx',context:MDX_CONTEXT,
        imports:(MDX_PAGE_IMPORTS[page] ?? MDX_IMPORTS).map(specifier => [specifier,exportsOf.get(specifier)])}));
      files.push(file);labels.set(file,`${page} (code block ${index+1} of its ts/tsx blocks, strict)`);
      mdxMeta.set(file,{ page, hash: fenceKey(fence.code), first: fence.code.split('\n').find(line => line.trim())?.trim().slice(0,80) ?? '' });
      const pending = PENDING[page]?.find(entry => entry.hash === fenceKey(fence.code));
      if (pending) { pendingFiles.set(file,pending); seenPending.add(`${page}#${pending.hash}`); }
    }
  }
  const stalePending = Object.entries(PENDING).flatMap(([page,entries]) => entries
    .filter(entry => !seenPending.has(`${page}#${entry.hash}`)).map(entry => `${page}: ${entry.hash} (${entry.first})`));
  if (stalePending.length) {
    console.error(`fixtures/docs-snippets-pending.json lists code blocks that no longer exist; remove them:\n  ${stalePending.join('\n  ')}`);
    process.exitCode = 1;
  }
  const program = ts.createProgram(files,options);
  const allDiagnostics = ts.getPreEmitDiagnostics(program);
  const diagnostics = allDiagnostics.filter(diagnostic => !pendingFiles.has(diagnostic.file?.fileName));
  const failing = new Set(allDiagnostics.map(diagnostic => diagnostic.file?.fileName));
  const nowCompiling = [...pendingFiles].filter(([file]) => !failing.has(file)).map(([file,entry]) => `${labels.get(file)}: ${entry.hash} (${entry.first})`);
  if (nowCompiling.length) {
    console.error(`These code blocks compile now; remove them from fixtures/docs-snippets-pending.json:\n  ${nowCompiling.join('\n  ')}`);
    process.exitCode = 1;
  }
  // `--print-failing`: the failing MDX code blocks as pending-list entries, to review and copy.
  if (process.argv.includes('--print-failing')) {
    const out = {};
    for (const [file,meta] of mdxMeta) if (failing.has(file)) (out[meta.page] ??= []).push({ hash: meta.hash, first: meta.first, reason: '' });
    console.log(JSON.stringify(out,null,2));
  }
  if (diagnostics.length) {
    process.exitCode = 1;
    for (const diagnostic of diagnostics) {
      if (diagnostic.file && labels.has(diagnostic.file.fileName)) console.error(`Source: ${labels.get(diagnostic.file.fileName)}`);
      console.error(ts.formatDiagnosticsWithColorAndContext([diagnostic],{getCanonicalFileName:file=>file,getCurrentDirectory:()=>root,getNewLine:()=> '\n'}));
    }
    process.exitCode = 1;
  } else console.log(`PASS: ${files.length} actual entry-guide, landing, SSR, package-guide and compatibility-package examples compile against public package declarations.`);

  // The published declarations themselves must compile in the strictest common
  // consumer setup: exactOptionalPropertyTypes on and skipLibCheck off. An
  // optional member a class re-declares as `X | undefined` fails there even
  // though every default tsconfig accepts it.
  const entries = ['@partylayer/core','@partylayer/sdk','@partylayer/react','@partylayer/react/query','@partylayer/session',
    '@partylayer/provider','@partylayer/testing','@partylayer/vue'];
  const consumer = join(temporary,'strict-consumer.ts');
  writeFileSync(consumer,entries.map((entry,index) => `import * as p${index} from '${entry}';`).join('\n') +
    `\nexport const entries = [${entries.map((_,index) => `p${index}`).join(', ')}];\n`);
  const strictConsumer = ts.createProgram([consumer],{...options,skipLibCheck:false,exactOptionalPropertyTypes:true,types:[]});
  // Only PartyLayer's own declarations are judged; a third-party library's
  // own lib-check failures (e.g. @tanstack/vue-query) are not ours to fix.
  const ownDeclaration = file => !file || !file.fileName.includes('/node_modules/');
  const declarationDiagnostics = ts.getPreEmitDiagnostics(strictConsumer).filter(diagnostic => ownDeclaration(diagnostic.file));
  if (declarationDiagnostics.length) {
    console.error('Published declarations fail under exactOptionalPropertyTypes with skipLibCheck off:');
    console.error(ts.formatDiagnosticsWithColorAndContext(declarationDiagnostics,{getCanonicalFileName:file=>file,getCurrentDirectory:()=>root,getNewLine:()=> '\n'}));
    process.exitCode = 1;
  } else console.log(`PASS: ${entries.length} public entry points' declarations compile with exactOptionalPropertyTypes and skipLibCheck off.`);
} finally {
  rmSync(temporary,{recursive:true,force:true});
}
