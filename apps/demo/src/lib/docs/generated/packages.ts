/**
 * <PackageVersions packages="react,sdk,..." />: the current version of each
 * PartyLayer package, read from packages/<dir>/package.json at build time.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RootContent } from 'mdast';
import { type Attributes, REPO_ROOT, code, table, text } from './mdast';

/** What a reader uses each package for, keyed by its folder under packages/. */
const PURPOSE: Record<string, string> = {
  react: 'React apps: PartyLayerKit, ConnectButton, WalletModal and hooks. Includes the SDK and the wallet runtimes.',
  sdk: 'Framework-independent TypeScript client.',
  vue: 'Vue 3 and Nuxt composables, with your own connection UI.',
  'react-native': 'React Native client, hooks and native connect UI.',
  provider: 'The raw CIP-0103 provider interface, typed errors and provider discovery.',
  testing: 'A mock CIP-0103 wallet and test helpers.',
  core: 'Shared types and error classes.',
  session: 'The framework-independent session store the React, Vue and React Native packages share.',
  'create-partylayer-app': 'Scaffolds a new app from one of six templates.',
};

export function packageVersions({ packages = 'react,sdk,vue,react-native' }: Attributes): RootContent {
  const rows = packages.split(',').map((dir) => dir.trim()).map((dir) => {
    if (!(dir in PURPOSE)) throw new Error(`<PackageVersions>: unknown package folder "${dir}"`);
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'packages', dir, 'package.json'), 'utf8')) as { name: string; version: string };
    return [[code(manifest.name)], [code(manifest.version)], [text(PURPOSE[dir])]];
  });
  return table(['Package', 'Current version', 'Use it for'], rows);
}
