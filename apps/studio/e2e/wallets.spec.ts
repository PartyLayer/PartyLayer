import { test, expect } from '@playwright/test';
import { openPicker, openScenario, pickerRows, preview, type PickerRow } from './helpers';

/**
 * Wallet parity: every Studio picker lists the wallets the live partylayer.xyz
 * picker lists (same network, devnet, and channel), in the same sections and
 * order, plus Mock Wallet. Needs network access to partylayer.xyz.
 */
const LIVE = process.env.STUDIO_LIVE_SITE ?? 'https://partylayer.xyz/';

let live: PickerRow[] = [];

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(LIVE);
  live = await pickerRows(await openPicker(page));
  await page.close();
  expect(live.length).toBeGreaterThan(5);
});

const KIT_SCENARIOS: [string, string][] = [
  ['/s/connect', 'Connect a wallet'],
  ['/s/sign-message', 'Sign a message'],
  ['/s/submit-transaction', 'Submit a transaction'],
  ['/s/session-reconnect', 'Session resilience: reconnect'],
  ['/s/session-disconnect', 'Session resilience: disconnect'],
  ['/s/frameworks', 'React'],
];

for (const [path, heading] of KIT_SCENARIOS) {
  test(`${path}: the picker lists the live wallets, in order, plus Mock Wallet`, async ({ page }, testInfo) => {
    await openScenario(page, path, heading);
    const rows = await pickerRows(await openPicker(preview(page)));
    await testInfo.attach('wallets', { body: JSON.stringify({ live, studio: rows }, null, 2), contentType: 'application/json' });
    expect(rows.filter((row) => row.name === 'Mock Wallet')).toEqual([{ section: 'CIP-0103 Native', name: 'Mock Wallet' }]);
    expect(rows.filter((row) => row.name !== 'Mock Wallet')).toEqual(live);
  });
}

test('/s/react-query: useWallets() lists the live wallets plus Mock Wallet', async ({ page }) => {
  await openScenario(page, '/s/react-query', 'TanStack Query and DevTools');
  const listed = preview(page).locator('dt', { hasText: 'wallets' }).locator('xpath=following-sibling::dd[1]');
  await expect(listed).toContainText('Supanova Wallet', { timeout: 30_000 });
  const names = ((await listed.innerText()).replace(/^\S+\s+/, '')).split(', ').map((name) => name.trim());
  expect([...names].sort()).toEqual([...live.map((row) => row.name), 'Mock Wallet'].sort());
});

for (const framework of ['vue', 'vanilla'] as const) {
  test(`/s/frameworks (${framework}): listWallets() renders the live wallets plus Mock Wallet`, async ({ page }) => {
    await openScenario(page, `/s/frameworks?framework=${framework}`, framework === 'vue' ? 'Vue' : 'Vanilla TypeScript');
    const buttons = preview(page).locator('main button.action');
    await expect(buttons.filter({ hasText: 'Supanova Wallet' })).toHaveCount(1, { timeout: 30_000 });
    const names = (await buttons.allInnerTexts()).map((name) => name.trim());
    expect([...names].sort()).toEqual([...live.map((row) => row.name), 'Mock Wallet'].sort());
  });
}
