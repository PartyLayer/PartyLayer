// The npm versions Studio's sandboxes install, read at build time. PartyLayer
// packages come from this repository's package.json files, so each release
// moves Studio along with it; third-party ranges come from Studio's own
// package.json. Used by next.config.js and scripts/gate/studio-scenarios.mjs.
const path = require('path');

const repo = path.resolve(__dirname, '../..');
const studio = require('./package.json');

function versionOf(dir) {
  return require(path.join(repo, 'packages', dir, 'package.json')).version;
}

function rangeOf(name) {
  const value = { ...studio.dependencies, ...studio.devDependencies }[name];
  if (!value) throw new Error(`apps/studio/package.json does not list ${name}`);
  return value;
}

/** SDK 0.27 moved WalletConnect to @partylayer/adapter-walletconnect. */
function walletConnectIsSeparate() {
  const [major, minor] = versionOf('sdk').split('.').map(Number);
  return major > 0 || minor >= 27;
}

// Both take the form as a parameter so gate:studio-scenarios can check the new
// one against the workspace packages before the release is versioned.
function studioPackageVersions(separate = walletConnectIsSeparate()) {
  return {
    ...(separate ? { '@partylayer/adapter-walletconnect': versionOf('adapters/walletconnect') } : {}),
    '@partylayer/react': versionOf('react'),
    '@partylayer/sdk': versionOf('sdk'),
    '@partylayer/testing': versionOf('testing'),
    '@partylayer/vue': versionOf('vue'),
    '@tanstack/react-query': rangeOf('@tanstack/react-query'),
    '@tanstack/react-query-devtools': rangeOf('@tanstack/react-query-devtools'),
    '@tanstack/vue-query': rangeOf('@tanstack/vue-query'),
    vue: rangeOf('vue'),
  };
}

/**
 * The SDK's package-internal subpath imports ("#partylayer-hosted-loop" and
 * the like) as { specifier, require } pairs, from packages/sdk/package.json.
 * Sandpack's bundler does not resolve package.json "imports", so each sandbox
 * gets a one-line module per entry (see src/app/scenarios/sandbox.ts).
 */
function sdkSubpathImports() {
  const sdk = require(path.join(repo, 'packages', 'sdk', 'package.json'));
  return Object.entries(sdk.imports ?? {}).map(([specifier, target]) => {
    const file = typeof target === 'string' ? target : target.require ?? target.default;
    if (!file || !file.startsWith('./dist/')) throw new Error(`Unexpected @partylayer/sdk import target for ${specifier}`);
    return { specifier, require: `./${file.slice('./dist/'.length)}` };
  });
}

/**
 * The wallet catalog settings partylayer.xyz passes to PartyLayerKit, read
 * from apps/demo, so Studio's picker lists the same wallets in the same order:
 * the beta registry channel, the canonical wallet order and WalletConnect's
 * project id (the site's public fallback id).
 */
function liveCatalog(separate = walletConnectIsSeparate()) {
  const demo = path.join(repo, 'apps', 'demo', 'src');
  const fs = require('fs');
  const order = /CANONICAL_WALLET_ORDER = \[([\s\S]*?)\]/.exec(fs.readFileSync(path.join(demo, 'lib', 'wallet-order.ts'), 'utf8'));
  const projectId = /FALLBACK_PROJECT_ID = '([0-9a-f]{32})'/.exec(fs.readFileSync(path.join(demo, 'lib', 'walletconnect-demo.ts'), 'utf8'));
  const content = fs.readFileSync(path.join(demo, 'app', 'content.tsx'), 'utf8');
  const channel = /<PartyLayerKit[\s\S]*?channel="(stable|beta)"/.exec(content);
  if (!order || !projectId || !channel) throw new Error('Could not read the partylayer.xyz wallet catalog settings from apps/demo');
  return {
    channel: channel[1],
    walletOrder: [...order[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]),
    walletConnectProjectId: projectId[1],
    // Sandboxes install the versions in this repository's package.json files.
    // Until the release that split WalletConnect out is versioned, npm still has
    // the SDK that includes it, and the sandbox must use that SDK's form.
    walletConnectPackage: separate,
  };
}

module.exports = { studioPackageVersions, sdkSubpathImports, liveCatalog };
