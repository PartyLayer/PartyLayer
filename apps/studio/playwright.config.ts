import { defineConfig, devices } from '@playwright/test';

/**
 * Studio end-to-end checks: SEO and structure, accessibility in both themes,
 * and every scenario running in Sandpack against the mock wallet.
 *
 * The scenario checks load the published PartyLayer packages through
 * Sandpack's bundler, so they need network access. Run against a production
 * build: `pnpm build && pnpm test:e2e` (the web server starts on
 * STUDIO_PORT, default 3506, or reuses one already there).
 */
const port = Number(process.env.STUDIO_PORT ?? 3506);

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm start -p ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
