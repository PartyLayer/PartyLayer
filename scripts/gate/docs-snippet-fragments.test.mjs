import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fences, harness } from './docs-snippet-fragments.mjs';

test('selects only the requested fence languages', () => {
  const md = '```ts\nconst a = 1;\n```\n```bash\nnpm i\n```\n```tsx\n<A />\n```\n';
  assert.deepEqual(fences(md, ['ts', 'tsx']).map((f) => f.language), ['ts', 'tsx']);
});

test('a fragment runs inside a function; its imports and declare statements stay at module level', () => {
  const out = harness("import { x } from 'pkg';\ndeclare const y: number;\nif (!x) return;\nawait y;", {});
  const fn = out.indexOf('export async function __documentedExample');
  assert.ok(out.indexOf("import { x } from 'pkg'") < fn);
  assert.ok(out.indexOf('declare const y') < fn);
  assert.ok(out.indexOf('return;') > fn);
});

test('a fence with its own export stays a module and is not wrapped', () => {
  const out = harness('export default function App() { return null; }', {});
  assert.ok(!out.includes('__documentedExample'));
});

test('auto-imports skip names the fence imports or declares at module level, first module wins', () => {
  const out = harness("import { useWallets } from '@partylayer/react';\nexport function Account() {}", {
    imports: [['@partylayer/react', ['useWallets', 'useConnect', 'Account']], ['@partylayer/sdk', ['useConnect', 'Session']]],
  });
  assert.match(out, /import \{ useConnect \} from '@partylayer\/react';/);
  assert.match(out, /import \{ Session \} from '@partylayer\/sdk';/);
  assert.doesNotMatch(out, /import \{[^}]*Account[^}]*\} from '@partylayer\/react'/);
});

test('placeholders are declared once and never override a name the fence imports', () => {
  const out = harness("import { client } from './mine';\nclient.go();", {
    context: { client: 'declare const client: X;', provider: 'declare const provider: Y;' },
  });
  assert.ok(!out.includes('declare const client'));
  assert.ok(out.includes('declare const provider: Y;'));
});
