#!/usr/bin/env node
/**
 * The parts of the public AI reference that do not come from the docs pages:
 * package versions, the wallet catalog of both registry channels and its
 * what a listing means, and the framework-independent SDK guide.
 *
 * /llms.txt and /llms-full.txt are generated at build time from the docs page
 * tree by apps/demo/src/app/llms.txt/route.ts and llms-full.txt/route.ts,
 * which import these functions. They used to be committed files written by
 * this script; now nothing is written and nothing can go stale. Run directly,
 * the script checks its inputs (both registry channels, the package
 * manifests, the SDK guide's links) the way the build will read them.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ORIGIN = 'https://partylayer.xyz';
export const REPOSITORY = 'https://github.com/PartyLayer/PartyLayer';

/** The one description of PartyLayer, shared with the READMEs (gen-readme.mjs). */
const identity = JSON.parse(readFileSync(join(ROOT, 'scripts/identity.json'), 'utf8'));
export const HEADER = `# PartyLayer\n\n> ${identity.description}\n`;

export const ACCEPTANCE_SCOPE = `A wallet's listing shows the networks and capabilities it declares; check its capabilities before you offer an operation, and test the flows you depend on with that wallet. Wallets marked beta are still in testing and ship in the stable channel; Vala is listed on Devnet and Mainnet. In the Send Connect browser extension, select the same network as the dApp. Wallet login, approval and funding belong to the user and the wallet. A connection or message signature does not establish a successful transfer or swap. See [Wallets](${ORIGIN}/docs/wallets) and the [published wallet test status](${REPOSITORY}/blob/main/docs/wallet-acceptance.md).`;

export const RESOURCES = [
  `- [Wallet directory](${ORIGIN}/wallets)`,
  `- [Interactive Devnet demo](${ORIGIN}/kit-demo)`,
  `- [Integration skill](${REPOSITORY}/blob/main/skills/partylayer-integration/SKILL.md)`,
  `- [GitHub](${REPOSITORY})`,
  `- [npm React kit](https://www.npmjs.com/package/@partylayer/react)`,
  `- [Full text reference](${ORIGIN}/llms-full.txt)`,
].join('\n');

/** Preserve code verbatim; make relative prose links work outside their source file. */
export function absoluteLinks(markdown, source, root = ROOT) {
  let fenced = false;
  return markdown.split('\n').map(line => {
    if (/^```/.test(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    return line.replace(/\]\((\.{1,2}\/[^)]+)\)/g, (match, target) => {
      const [path, anchor] = target.split('#');
      const relative = posix.normalize(posix.join(posix.dirname(source), path));
      if (relative.startsWith('../') || !existsSync(join(root, relative))) {
        throw new Error(`Broken source link in ${source}: ${target}`);
      }
      return `](${REPOSITORY}/blob/main/${relative}${anchor ? `#${anchor}` : ''})`;
    });
  }).join('\n');
}

/** "- @partylayer/react: 3.6.1" for the entry packages. */
export function referenceVersions(root = ROOT) {
  return ['react', 'sdk', 'create-partylayer-app'].map(name => {
    const manifest = JSON.parse(readFileSync(join(root, `packages/${name}/package.json`), 'utf8'));
    return `- ${manifest.name}: ${manifest.version}`;
  }).join('\n');
}

/** The wallet table of both registry channels. A stable entry's channel and networks come from stable, never a beta override. */
export function walletCatalogTable(root = ROOT) {
  const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const stable = read('registry/v1/stable/registry.json');
  const beta = read('registry/v1/beta/registry.json');
  const stableIds = new Set(stable.wallets.map(wallet => wallet.id));
  if (!stable.wallets.every(wallet => beta.wallets.some(entry => entry.id === wallet.id))) {
    throw new Error('Beta registry must include every stable wallet');
  }
  const wallets = [...stable.wallets, ...beta.wallets.filter(wallet => !stableIds.has(wallet.id))];
  return [
    '| Wallet | Catalog networks | Channel | Application setup |',
    '| --- | --- | --- | --- |',
    ...wallets.map(wallet => `| ${wallet.name} | ${[...wallet.supportedNetworks, ...(wallet.additionalNetworks ?? [])].join(', ')} | ${stableIds.has(wallet.id) ? 'stable' : 'beta'} | ${wallet.id === 'walletconnect' ? 'Your WalletConnect project ID' : wallet.id === 'bron' ? 'Your OAuth/API configuration' : wallet.adapter.requiresConfig ? 'Application configuration required' : 'Included runtime'} |`),
  ].join('\n');
}

/** A repository guide as an llms-full.txt section, with its links made absolute. */
export function repositoryGuide(file, heading, root = ROOT) {
  const text = absoluteLinks(readFileSync(join(root, file), 'utf8'), file, root).replace(/^# [^\n]+\n/, '');
  return `## ${heading}\n\nSource: [${file}](${REPOSITORY}/blob/main/${file}).\n${text.trim()}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  referenceVersions();
  walletCatalogTable();
  repositoryGuide('packages/sdk/README.md', 'Framework-independent SDK guide');
  if (process.argv.includes('--write')) {
    console.log('Nothing to write: /llms.txt and /llms-full.txt are generated at build time from the docs page tree (apps/demo/src/app/llms.txt, llms-full.txt).');
  } else {
    console.log('PASS: the AI reference inputs (package manifests, both registry channels, the SDK guide) are readable and consistent.');
  }
}
