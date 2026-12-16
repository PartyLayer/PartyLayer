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

function studioPackageVersions() {
  return {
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

module.exports = { studioPackageVersions };
