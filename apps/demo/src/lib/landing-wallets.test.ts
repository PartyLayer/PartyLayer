import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeRegistryWallets, facetCounts, walletMatches, type RegistryEntryInput } from './landing-wallets';

const read = (channel: 'stable' | 'beta') =>
  JSON.parse(readFileSync(new URL(`../../../../registry/v1/${channel}/registry.json`, import.meta.url), 'utf8')) as { wallets: RegistryEntryInput[] };
const stable = read('stable').wallets;
const beta = read('beta').wallets;

/** A wallet published only in beta, without the entry's own beta flag. */
const betaOnly: RegistryEntryInput = {
  id: 'test-beta-only',
  name: 'Test Beta Only Wallet',
  icon: 'https://registry.partylayer.xyz/wallets/test.svg',
  description: 'A wallet that exists only in the beta channel.',
  supportedNetworks: ['testnet'],
  adapter: { transport: 'discovery-adapter' },
  capabilities: { signMessage: true, submitTransaction: true, events: false },
};

test('the list is the stable wallets plus any wallet only in beta, with nothing hard-coded', () => {
  const wallets = mergeRegistryWallets(stable, [...beta, betaOnly]);
  const ids = new Set([...stable, ...beta].map(entry => entry.id));
  assert.equal(wallets.length, ids.size + 1);
  assert.equal(new Set(wallets.map(w => w.id)).size, wallets.length);
});

test('a beta-only wallet is marked Beta, and counts and filters include it', () => {
  const before = mergeRegistryWallets(stable, beta);
  const after = mergeRegistryWallets(stable, [...beta, betaOnly]);
  const added = after.find(w => w.id === 'test-beta-only');
  assert.ok(added);
  assert.equal(added.beta, true);
  assert.equal(added.icon, '/registry/wallets/test.svg');
  assert.deepEqual(added.capabilities, ['signMessage', 'submitTransaction']);

  const was = facetCounts(before, 'all', 'all');
  const now = facetCounts(after, 'all', 'all');
  assert.equal(now.shown, was.shown + 1);
  assert.equal(now.networks.testnet, was.networks.testnet + 1);
  assert.equal(now.networks.devnet, was.networks.devnet);
  assert.equal(now.kinds.popup, was.kinds.popup + 1);
  assert.ok(walletMatches(added, 'testnet', 'popup'));
  assert.ok(!walletMatches(added, 'mainnet', 'all'));
  assert.equal(facetCounts(after, 'testnet', 'popup').shown, facetCounts(before, 'testnet', 'popup').shown + 1);
});

test('a stable wallet keeps its stable entry, and its own beta flag still shows Beta', () => {
  const changed = beta.map(entry => entry.id === stable[0].id ? { ...entry, name: 'Changed in beta', supportedNetworks: ['devnet'] } : entry);
  const wallets = mergeRegistryWallets(stable, changed);
  const first = wallets.find(w => w.id === stable[0].id)!;
  assert.equal(first.name, stable[0].name);
  assert.deepEqual(first.supportedNetworks, stable[0].supportedNetworks);
  assert.equal(first.beta, stable[0].beta === true);

  for (const entry of stable) {
    assert.equal(wallets.find(w => w.id === entry.id)!.beta, entry.beta === true, entry.id);
  }
  // The four beta-flagged stable wallets today, read from the data, not listed here.
  assert.ok(wallets.some(w => w.beta));
});
