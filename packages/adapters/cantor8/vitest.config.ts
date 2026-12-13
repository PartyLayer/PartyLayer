import { defineConfig } from 'vitest/config';

// cantor8-vendor.test.ts runs the real @cantor8/wallet-connect-sdk. The SDK keeps
// its stored login and polling in module singletons; Vite must transform it so
// that `vi.resetModules()` gives each test a fresh page.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    server: { deps: { inline: ['@cantor8/wallet-connect-sdk'] } },
  },
});
