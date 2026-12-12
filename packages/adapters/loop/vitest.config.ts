import { defineConfig } from 'vitest/config';

// jsdom, not node: the adapter's browser path is the one that ships, and under
// `environment: 'node'` every assertion about it was either skipped or sat
// behind an `if (!isBrowser)` that made it vacuous. See gate:test-skips.
//
// loop-vendor.test.ts drives Loop's own CIP-0103 provider from the package's
// unbundled dist/cip103 modules. Those use extensionless imports, which Node
// cannot load, so Vite transforms them. The bundled entry point is unaffected.
export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    server: { deps: { inline: [/@fivenorth[\\/]loop-sdk[\\/]dist[\\/](?!index\.js)/] } },
  },
});
