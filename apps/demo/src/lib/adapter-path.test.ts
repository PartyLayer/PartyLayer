import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GenericAnnounceAdapter, GenericDiscoveryAdapter } from '@partylayer/sdk';
import type { CIP0103Provider, OfficialProviderAdapter } from '@partylayer/core';
import { describeAdapter } from './adapter-path';

const provider = { request: async () => null, on() { return provider; }, removeListener() { return provider; } } as unknown as CIP0103Provider;

test('names the adapter by walletId and path, never by a minifiable class name', () => {
  const announce = new GenericAnnounceAdapter({ announceId: 'nightly', provider });
  assert.equal(describeAdapter(announce), 'browser:ext:nightly (generic CIP-0103 announce)');
  const official = { providerId: 'walley', name: 'Walley', type: 'popup', detect: async () => true, provider: () => provider } as unknown as OfficialProviderAdapter;
  assert.equal(describeAdapter(new GenericDiscoveryAdapter({ official })), 'walley (generic provider adapter (Path B))');
  assert.equal(describeAdapter({ walletId: 'nightly' }), 'nightly (bundled wallet adapter)');
  assert.equal(describeAdapter(undefined), null);
});

test('the debug page does not print constructor.name', () => {
  const page = readFileSync(new URL('../app/debug/page.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /constructor\.name/);
  assert.match(page, /describeAdapter\(/);
});
