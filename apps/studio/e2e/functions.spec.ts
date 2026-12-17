import { test, expect } from '@playwright/test';
import { answer, collectErrors, connectMock, delay, openScenario, preview } from './helpers';

/** Every function of the workbench, against the running sandboxes. Needs network access. */

test.describe('wallet answers', () => {
  test('connect: Approve, Reject and Transport error reach the app as the kit codes', async ({ page }) => {
    await openScenario(page, '/s/react-query', 'TanStack Query and DevTools');
    const frame = preview(page);
    await answer(page, 'connect', 'Reject');
    await frame.getByRole('button', { name: 'connect.mutate()' }).click();
    await expect(frame.getByRole('alert')).toContainText('USER_REJECTED');
    await answer(page, 'connect', 'Transport error');
    await frame.getByRole('button', { name: 'connect.mutate()' }).click();
    await expect(frame.getByRole('alert')).toContainText('TRANSPORT_ERROR');
    await answer(page, 'connect', 'Approve');
    await frame.getByRole('button', { name: 'connect.mutate()' }).click();
    await expect(frame.getByRole('button', { name: 'Connected' })).toBeVisible();
  });

  test('connect: Reject shows in the kit picker itself', async ({ page }) => {
    await openScenario(page, '/s/connect', 'Connect a wallet');
    await answer(page, 'connect', 'Reject');
    const frame = preview(page);
    await frame.getByRole('button', { name: 'Connect Wallet' }).first().click();
    await frame.getByRole('dialog', { name: 'Connect Wallet' }).locator('button.pl-row', { hasText: 'Mock Wallet' }).click();
    await expect(frame.getByRole('dialog', { name: 'Connect Wallet' })).toContainText(/reject|cancel|declin/i);
    await expect(frame.getByText('disconnected')).toBeVisible();
  });

  test('sign message: Approve, Reject and Transport error', async ({ page }) => {
    await openScenario(page, '/s/sign-message', 'Sign a message');
    await connectMock(page);
    const frame = preview(page);
    await frame.getByRole('button', { name: 'Sign message' }).click();
    await expect(frame.getByLabel('Signed message')).toContainText('studio-user::1220');
    await answer(page, 'sign message', 'Reject');
    await frame.getByRole('button', { name: 'Sign message' }).click();
    await expect(frame.getByRole('alert')).toContainText('USER_REJECTED');
    await answer(page, 'sign message', 'Transport error');
    await frame.getByRole('button', { name: 'Sign message' }).click();
    await expect(frame.getByRole('alert')).toContainText('TRANSPORT_ERROR');
    await answer(page, 'sign message', 'Approve');
    await frame.getByRole('button', { name: 'Sign message' }).click();
    await expect(frame.getByLabel('Signed message')).toBeVisible();
    await expect(frame.getByRole('alert')).toHaveCount(0);
  });

  test('submit: every answer, and the unknown-outcome unblock', async ({ page }) => {
    await openScenario(page, '/s/submit-transaction', 'Submit a transaction');
    await connectMock(page);
    const frame = preview(page);
    const submit = frame.getByRole('button', { name: 'Submit transaction' });
    await submit.click();
    await expect(frame.getByText(/^1220[0-9a-f]{64}$/)).toBeVisible();

    // Definite failures: the kit's outcome is rejected or failed, and it did not commit.
    for (const [label, code] of [
      ['Reject', 'USER_REJECTED'],
      ['Ledger rejected', 'TRANSACTION_REJECTED'],
      ['No traffic', 'INSUFFICIENT_TRAFFIC'],
    ] as const) {
      await answer(page, 'submit', label);
      await submit.click();
      await expect(frame.getByRole('alert')).toContainText(code);
      await expect(frame.getByRole('alert')).toContainText(/outcome: (rejected|failed)/);
      await expect(frame.getByRole('alert')).toContainText('It did not commit.');
      await expect(submit).toBeEnabled();
    }

    await answer(page, 'submit', 'Outcome unknown');
    await submit.click();
    await expect(frame.getByRole('alert')).toContainText('SUBMISSION_OUTCOME_UNKNOWN');
    await expect(frame.getByRole('alert')).toContainText('outcome: unknown');
    await expect(submit).toBeDisabled();
    await frame.getByRole('button', { name: 'I checked the ledger: it did not commit' }).click();
    await expect(submit).toBeEnabled();
    await answer(page, 'submit', 'Approve');
    await submit.click();
    await expect(frame.getByText(/^1220[0-9a-f]{64}$/)).toBeVisible();
  });
});

test('delays: 1.5 s and 4 s hold the answer that long', async ({ page }) => {
  await openScenario(page, '/s/sign-message', 'Sign a message');
  await connectMock(page);
  const frame = preview(page);
  for (const [label, ms] of [['1.5 s', 1500], ['4 s', 4000]] as const) {
    await delay(page, label);
    const started = Date.now();
    await frame.getByRole('button', { name: 'Sign message' }).click();
    await expect(frame.getByRole('button', { name: 'Waiting for the wallet' })).toBeVisible();
    await expect(frame.getByLabel('Signed message')).toBeVisible({ timeout: ms + 10_000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(ms - 100);
  }
  await delay(page, 'Instant');
  const started = Date.now();
  await frame.getByRole('button', { name: 'Sign message' }).click();
  await expect(frame.getByLabel('Signed message')).toBeVisible();
  expect(Date.now() - started).toBeLessThan(1500);
});

test('panel changes apply live: no reload, the session stays connected', async ({ page }) => {
  await openScenario(page, '/s/sign-message', 'Sign a message');
  await connectMock(page);
  const frame = page.frames().find((f) => f.url().includes('sandpack'))!;
  await frame.evaluate(() => ((window as unknown as { __studioMarker: number }).__studioMarker = 42));
  await answer(page, 'sign message', 'Reject');
  await delay(page, '1.5 s');
  await answer(page, 'sign message', 'Approve');
  await delay(page, 'Instant');
  expect(await frame.evaluate(() => (window as unknown as { __studioMarker?: number }).__studioMarker)).toBe(42);
  await expect(preview(page).getByRole('button', { name: 'Sign message' })).toBeVisible();
});

test.describe('code actions', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('Copy code, Copy link, Reset and an edit that recompiles', async ({ page }) => {
    await openScenario(page, '/s/connect', 'Connect a wallet');
    await page.getByRole('button', { name: 'Copy code' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("import {\n  PartyLayerKit,");
    expect(copied).toContain('<ConnectButton />');

    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await page.getByRole('button', { name: 'Copy link' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    expect(page.url()).toMatch(/\/s\/connect\?connect=userRejected$/);

    const reset = page.getByRole('button', { name: 'Reset' });
    await expect(reset).toBeDisabled();
    const editor = page.locator('.st-monaco-layer[data-ready="true"] .monaco-editor');
    await expect(editor).toBeVisible({ timeout: 30_000 });
    // Edit through Monaco's own model, as typing does (keyboard shortcuts vary by platform).
    await page.evaluate(() => {
      const monaco = (window as unknown as { monaco: { editor: { getEditors(): { getModel(): { setValue(v: string): void } }[] } } }).monaco;
      monaco.editor.getEditors()[0].getModel().setValue('export default function App() { return <h1>Edited in Studio</h1>; }\n');
    });
    await expect(preview(page).getByRole('heading', { name: 'Edited in Studio' })).toBeVisible({ timeout: 30_000 });
    await expect(reset).toBeEnabled();
    await reset.click();
    await expect(reset).toBeDisabled();
    await expect(preview(page).getByRole('heading', { name: 'Connect a wallet' })).toBeVisible({ timeout: 30_000 });
  });

  test('studio.ts opens read only', async ({ page }) => {
    await openScenario(page, '/s/connect', 'Connect a wallet');
    await page.getByRole('button', { name: 'studio.ts' }).click();
    await expect(page.getByText('Read only: Studio wiring your app does not need.')).toBeVisible();
    await expect(page.locator('.st-editor')).toContainText('announceMockWallet', { timeout: 30_000 });
  });
});

test('Open in CodeSandbox creates a sandbox', async ({ page, context }) => {
  await openScenario(page, '/s/sign-message', 'Sign a message');
  const [popup] = await Promise.all([
    context.waitForEvent('page', { timeout: 30_000 }),
    page.getByRole('button', { name: 'CodeSandbox' }).click(),
  ]);
  await popup.waitForLoadState('domcontentloaded', { timeout: 60_000 }).catch(() => {});
  await expect.poll(() => popup.url(), { timeout: 60_000 }).toMatch(/^https:\/\/codesandbox\.io\/(s|p\/sandbox|p\/devbox)\//);
  await popup.close();
});

test('Reload preview restarts the sandbox app', async ({ page }) => {
  await openScenario(page, '/s/connect', 'Connect a wallet');
  const frame = () => page.frames().find((f) => f.url().includes('sandpack'))!;
  await frame().evaluate(() => ((window as unknown as { __studioMarker: number }).__studioMarker = 7));
  await page.getByRole('button', { name: 'Reload preview' }).click();
  await expect.poll(async () => frame().evaluate(() => (window as unknown as { __studioMarker?: number }).__studioMarker ?? null), { timeout: 30_000 }).toBeNull();
  await expect(preview(page).getByRole('heading', { name: 'Connect a wallet' })).toBeVisible({ timeout: 60_000 });
});

test('the Console tab shows the sandbox console', async ({ page }) => {
  await openScenario(page, '/s/sign-message', 'Sign a message');
  await answer(page, 'sign message', 'Reject');
  await page.getByRole('button', { name: 'Console', exact: true }).click();
  await expect(page.locator('.st-console-area')).toContainText('[Studio] Mock Wallet answers', { timeout: 20_000 });
  await expect(page.locator('.st-console-area')).toContainText('userRejected');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('.st-preview-area iframe')).toBeVisible();
});

test('URL state restores framework, answers and delay', async ({ page }) => {
  await openScenario(page, '/s/frameworks?framework=vue&connect=userRejected&delay=1500', 'Vue');
  await expect(page.getByRole('group', { name: 'Framework' }).getByRole('button', { name: 'Vue' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Mock wallet answer to connect' }).getByRole('button', { name: 'Reject' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Mock wallet response time' }).getByRole('button', { name: '1.5 s' })).toHaveAttribute('aria-pressed', 'true');
  const frame = preview(page);
  await frame.locator('main button.action', { hasText: 'Mock Wallet' }).click();
  // Vue's session store reads the CIP-0103 provider, so it reports the wallet's own 4001.
  await expect(frame.getByRole('alert')).toContainText('4001', { timeout: 20_000 });
  await page.getByRole('group', { name: 'Framework' }).getByRole('button', { name: 'Vanilla' }).click();
  await expect(page).toHaveURL(/framework=vanilla/);
  await expect(frame.getByRole('heading', { name: 'Vanilla TypeScript' })).toBeVisible({ timeout: 120_000 });
});

test('theme: the toggle switches, persists across a reload and reaches the preview', async ({ page }) => {
  await openScenario(page, '/s/connect', 'Connect a wallet');
  const sandbox = () => page.frames().find((f) => f.url().includes('sandpack'))!;
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-lp-theme'))).toBe('dark');
  await expect.poll(() => sandbox().evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-lp-theme'))).toBe('dark');
  await expect(preview(page).getByRole('heading', { name: 'Connect a wallet' })).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => sandbox().evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  expect(await page.evaluate(() => localStorage.getItem('partylayer:landing-theme'))).toBe('light');
});

test('React Query DevTools open and show the PartyLayer keys', async ({ page }) => {
  await openScenario(page, '/s/react-query', 'TanStack Query and DevTools');
  const frame = preview(page);
  await frame.getByRole('button', { name: 'connect.mutate()' }).click();
  await frame.getByRole('button', { name: /open tanstack query devtools/i }).click();
  await expect(frame.getByText('["partylayer","wallets",{}]')).toBeVisible({ timeout: 20_000 });
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('scenario menu, preview first, Code tab', async ({ page }) => {
    await page.goto('/s/connect');
    const menu = page.locator('.st-nav-narrow summary');
    await menu.click();
    await page.locator('.st-nav-sheet').getByRole('link', { name: 'Sign a message' }).click();
    await expect(page).toHaveURL(/\/s\/sign-message$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign a message' })).toBeVisible();
    const panes = await page.locator('.st-panes').boundingBox();
    const controls = await page.locator('.st-controls').boundingBox();
    expect(panes!.y).toBeLessThan(controls!.y);
    await expect(page.locator('.st-pane--code')).toBeHidden();
    await page.getByRole('tab', { name: 'Code' }).click();
    await expect(page.locator('.st-pane--code')).toBeVisible();
    await expect(page.locator('.st-editor')).toContainText('useSignMessage');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test('keyboard: skip link, scenario links and the panel', async ({ page }) => {
  await page.goto('/s/connect');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
  const reject = page.getByRole('group', { name: 'Mock wallet answer to connect' }).getByRole('button', { name: 'Reject' });
  await reject.focus();
  await page.keyboard.press('Space');
  await expect(reject).toHaveAttribute('aria-pressed', 'true');
  const link = page.locator('.st-nav-wide').getByRole('link', { name: 'Sign a message' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/s\/sign-message$/);
});

test('overview cards open their scenarios', async ({ page }) => {
  await page.goto('/');
  const cards = page.locator('a.st-card');
  await expect(cards).toHaveCount(7);
  const targets = await cards.evaluateAll((links) => links.map((a) => [a.getAttribute('href'), a.querySelector('h3')?.textContent]));
  for (const [href, title] of targets) {
    await page.goto(href!);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title!);
  }
});

test('every Open in docs and Read in the docs link resolves, anchor included', async ({ page, request }) => {
  const scenarioPaths = ['/s/connect', '/s/sign-message', '/s/submit-transaction', '/s/session-reconnect', '/s/session-disconnect', '/s/react-query', '/s/frameworks'];
  const links = new Set<string>();
  for (const path of scenarioPaths) {
    await page.goto(path);
    for (const href of await page.locator('a[href^="https://partylayer.xyz/docs"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!))) links.add(href);
  }
  expect(links.size).toBeGreaterThanOrEqual(15);
  const pages = new Map<string, string>();
  for (const link of links) {
    const [url, anchor] = link.split('#');
    if (!pages.has(url)) {
      const response = await request.get(url);
      expect(response.status(), url).toBe(200);
      pages.set(url, await response.text());
    }
    if (anchor) expect(pages.get(url), link).toContain(`id="${anchor}"`);
  }
});

const SCENARIO_PAGES: [string, string][] = [
  ['/s/connect', 'Connect a wallet'],
  ['/s/sign-message', 'Sign a message'],
  ['/s/submit-transaction', 'Submit a transaction'],
  ['/s/session-reconnect', 'Session resilience: reconnect'],
  ['/s/session-disconnect', 'Session resilience: disconnect'],
  ['/s/react-query', 'TanStack Query and DevTools'],
  ['/s/frameworks', 'React'],
  ['/s/frameworks?framework=vue', 'Vue'],
  ['/s/frameworks?framework=vanilla', 'Vanilla TypeScript'],
];

for (const [path, heading] of SCENARIO_PAGES) {
  test(`${path}: no console errors or uncaught exceptions while it loads and connects`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openScenario(page, path, heading);
    const frame = preview(page);
    if (path.includes('vue') || path.includes('vanilla')) {
      await frame.locator('main button.action', { hasText: 'Mock Wallet' }).click();
    } else if (path.includes('react-query')) {
      await frame.getByRole('button', { name: 'connect.mutate()' }).click();
    } else {
      await connectMock(page);
    }
    await page.waitForTimeout(3000);
    await testInfo.attach('console-errors', { body: JSON.stringify(errors, null, 2), contentType: 'application/json' });
    expect(errors).toEqual([]);
  });
}
