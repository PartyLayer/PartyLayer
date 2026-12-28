import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dependencyUpdates, isCompatibleUpdate, renderChangeset, undocumentedUpdates } from './dependency-changesets.mjs';

test('only a newer, compatible version of the same range kind is a routine update', () => {
  for (const [from, to] of [['1.8.0', '1.14.0'], ['1.8.0', '1.8.1'], ['^2.1.0', '^2.2.0'], ['0.2.0', '0.2.1']]) {
    assert.equal(isCompatibleUpdate(from, to), true, `${from} -> ${to}`);
  }
  for (const [from, to] of [
    ['1.14.0', '2.5.0'], ['0.2.0', '0.3.0'], ['0.0.3', '0.0.4'], ['1.14.0', '1.8.0'], ['1.0.0', '1.0.0'],
    ['1.0.0', '^1.1.0'], ['1.0.0', '1.1.0-beta.1'], ['workspace:*', '1.0.0'], ['1.0.0', 'https://example.com/x.tgz'],
    [undefined, '1.0.0'], ['1.0.0', undefined],
  ]) assert.equal(isCompatibleUpdate(from, to), false, `${from} -> ${to}`);
});

test('one change that is not a routine update leaves the whole package to a person', () => {
  const before = { '@canton-network/dapp-sdk': '1.8.0', '@partylayer/core': 'workspace:*' };
  assert.deepEqual(dependencyUpdates(before, before), []);
  assert.deepEqual(dependencyUpdates(before, { ...before, '@canton-network/dapp-sdk': '1.14.0' }), [
    { name: '@canton-network/dapp-sdk', from: '1.8.0', to: '1.14.0' },
  ]);
  assert.equal(dependencyUpdates(before, { ...before, '@canton-network/dapp-sdk': '1.14.0', added: '1.0.0' }), null);
  assert.equal(dependencyUpdates(before, { '@partylayer/core': 'workspace:*' }), null);
  assert.equal(dependencyUpdates({ '@partylayer/core': '1.0.0' }, { '@partylayer/core': '1.0.1' }), null);
});

test('the note names the package, the dependency and both versions', () => {
  const updates = [{ name: '@canton-network/dapp-sdk', from: '1.8.0', to: '1.14.0' }];
  const text = renderChangeset('@partylayer/adapter-walletconnect', updates);
  assert.equal(text, "---\n'@partylayer/adapter-walletconnect': patch\n---\n\nUpdated dependencies: `@canton-network/dapp-sdk` from 1.8.0 to 1.14.0.\n");
  assert.deepEqual(undocumentedUpdates('@partylayer/adapter-walletconnect', updates, [text]), []);
  assert.deepEqual(undocumentedUpdates('@partylayer/sdk', updates, [text]), updates);
  assert.deepEqual(undocumentedUpdates('@partylayer/adapter-walletconnect', updates, ["---\n'@partylayer/adapter-walletconnect': patch\n---\n\nA fix.\n"]), updates);
});

test('versioning writes the notes before it reads the changesets', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.match(scripts['version-packages'], /^node scripts\/release\/dependency-changesets\.mjs && changeset version\b/);
});
