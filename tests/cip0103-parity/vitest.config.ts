import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // One file, run serially: both SDKs share the page's window and storage.
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 60_000,
  },
});
