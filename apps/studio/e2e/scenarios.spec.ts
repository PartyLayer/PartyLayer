import { test, expect, type FrameLocator, type Page } from '@playwright/test';

/**
 * Every scenario runs in Sandpack on the published packages and reaches the
 * mock wallet. These need network access: Sandpack fetches the packages.
 */

function preview(page: Page): FrameLocator {
  return page.frameLocator('.st-preview-area iframe');
}

async function open(page: Page, path: string, heading: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(path);
  await expect(preview(page).getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 90_000 });
}

async function connectMock(page: Page) {
  const frame = preview(page);
  await frame.getByRole('button', { name: 'Connect Wallet' }).first().click();
  await frame.getByRole('button', { name: /Studio Mock Wallet/ }).first().click();
}

test('connect: the kit discovers and connects the mock wallet', async ({ page }) => {
  await open(page, '/s/connect', 'Connect a wallet');
  await connectMock(page);
  await expect(preview(page).getByText(/connected as studio-user::1220/)).toBeVisible();
});

test('sign-message: signs, then reports USER_REJECTED when the panel says Reject', async ({ page }) => {
  await open(page, '/s/sign-message', 'Sign a message');
  await connectMock(page);
  const frame = preview(page);
  await frame.getByRole('button', { name: 'Sign message' }).click();
  await expect(frame.getByText('SignedMessage')).toBeVisible();
  await page.getByRole('group', { name: 'Mock wallet answer to sign message' }).getByRole('button', { name: 'Reject' }).click();
  await frame.getByRole('button', { name: 'Sign message' }).click();
  await expect(frame.getByRole('alert')).toContainText('USER_REJECTED');
});

test('submit-transaction: commits, then an unknown outcome blocks the next submission', async ({ page }) => {
  await open(page, '/s/submit-transaction', 'Submit a transaction');
  await connectMock(page);
  const frame = preview(page);
  await frame.getByRole('button', { name: 'Submit transaction' }).click();
  await expect(frame.getByText(/^1220[0-9a-f]{64}$/)).toBeVisible();
  await page.getByRole('group', { name: 'Mock wallet answer to submit' }).getByRole('button', { name: 'Ledger rejected' }).click();
  await frame.getByRole('button', { name: 'Submit transaction' }).click();
  await expect(frame.getByRole('alert')).toContainText('TRANSACTION_REJECTED');
  await page.getByRole('group', { name: 'Mock wallet answer to submit' }).getByRole('button', { name: 'Outcome unknown' }).click();
  await frame.getByRole('button', { name: 'Submit transaction' }).click();
  await expect(frame.getByRole('alert')).toContainText('SUBMISSION_OUTCOME_UNKNOWN');
  await expect(frame.getByRole('button', { name: 'Submit transaction' })).toBeDisabled();
});

test('session-reconnect: restore goes through reconnecting and back to connected', async ({ page }) => {
  await open(page, '/s/session-reconnect', 'Session resilience: reconnect');
  await connectMock(page);
  const frame = preview(page);
  await frame.getByRole('button', { name: /Simulate a reload/ }).click();
  await expect(frame.getByText('restore() resolved: connected')).toBeVisible();
  await expect(frame.getByText(/reconnecting$/)).toBeVisible();
});

test('session-disconnect: restore after an explicit disconnect stays disconnected', async ({ page }) => {
  await open(page, '/s/session-disconnect', 'Session resilience: disconnect');
  await connectMock(page);
  const frame = preview(page);
  await frame.getByRole('button', { name: 'disconnect()' }).click();
  await frame.getByRole('button', { name: 'Then try restore()' }).click();
  await expect(frame.getByText('restore() resolved: disconnected')).toBeVisible();
});

test('react-query: mutations run in the app QueryClient', async ({ page }) => {
  await open(page, '/s/react-query', 'TanStack Query and DevTools');
  const frame = preview(page);
  await frame.getByRole('button', { name: 'connect.mutate()' }).click();
  await frame.getByRole('button', { name: 'sign.mutate()' }).click();
  await expect(frame.getByText(/^signature: /)).toBeVisible();
});

for (const [framework, heading, button] of [
  ['react', 'React', null],
  ['vue', 'Vue', 'Connect Studio Mock Wallet'],
  ['vanilla', 'Vanilla TypeScript', 'Connect Studio Mock Wallet'],
] as const) {
  test(`frameworks: ${framework} connects the mock wallet`, async ({ page }) => {
    await open(page, framework === 'react' ? '/s/frameworks' : `/s/frameworks?framework=${framework}`, heading);
    const frame = preview(page);
    if (button) await frame.getByRole('button', { name: button }).click();
    else await connectMock(page);
    await expect(frame.getByText(/studio-user::1220/).first()).toBeVisible();
  });
}
