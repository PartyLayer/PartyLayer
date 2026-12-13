import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    native: 'src/native.ts',
    'internal/hosted-cauri': 'src/hosted-cauri.ts',
    'internal/hosted-console-mobile': 'src/hosted-console-mobile.ts',
    'internal/hosted-loop': 'src/hosted-loop.ts',
    'internal/hosted-supanova': 'src/hosted-supanova.ts',
    'internal/hosted-vala': 'src/hosted-vala.ts',
    'internal/hosted-walley': 'src/hosted-walley.ts',
    'internal/hosted-wallet-profiles': 'src/hosted-wallet-profiles.ts',
  },
  format: ['cjs', 'esm'],
  dts: {
    compilerOptions: {
      composite: false,
      incremental: false,
    },
  },
  clean: true,
  sourcemap: true,
  splitting: false,
  treeshake: true,
  // Link only the private Supanova browser entry. Its optional React 19 peer
  // belongs to the vendor's React entry and must not affect PartyLayer consumers.
  noExternal: [/^@edel-finance\/supanova-/],
  external: [
    // Keep hosted integrations behind package-private dynamic imports.
    '#partylayer-hosted-cauri',
    '#partylayer-hosted-console-mobile',
    '#partylayer-hosted-loop',
    '#partylayer-hosted-supanova',
    '#partylayer-hosted-vala',
    '#partylayer-hosted-walley',
    '#partylayer-hosted-wallet-profiles',
    '@partylayer/core',
    '@partylayer/registry-client',
    '@partylayer/adapter-console',
    '@partylayer/adapter-loop',
    '@partylayer/adapter-cantor8',
    '@partylayer/adapter-bron',
    '@partylayer/adapter-nightly',
    '@partylayer/adapter-send',
    '@partylayer/adapter-walletconnect',
  ],
});
