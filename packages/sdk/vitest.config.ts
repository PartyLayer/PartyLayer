import { defineConfig } from 'vitest/config';

// hosted-loop.test.ts drives Loop's own CIP-0103 provider from the vendor
// package's unbundled dist/cip103 modules. Those use extensionless imports,
// which Node cannot load, so Vite transforms them. The bundled entry point the
// SDK ships against is unaffected.
export default defineConfig({
  test: {
    server: { deps: { inline: [/@fivenorth[\\/]loop-sdk[\\/]dist[\\/](?!index\.js)/] } },
  },
});
