import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';

/** The Sandpack preview frame. */
export function preview(page: Page): FrameLocator {
  return page.frameLocator('.st-preview-area iframe');
}

/** Opens a scenario and waits for the sandbox app to render its heading. */
export async function openScenario(page: Page, path: string, heading: string, width = 1440) {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(path);
  await expect(preview(page).getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 120_000 });
}

/** Opens the kit's picker and waits until its list stops changing. */
export async function openPicker(root: Page | FrameLocator): Promise<Locator> {
  await root.getByRole('button', { name: 'Connect Wallet' }).first().click();
  const dialog = root.getByRole('dialog', { name: 'Connect Wallet' });
  await expect(dialog).toBeVisible();
  let previous = '';
  for (let i = 0; i < 20; i++) {
    await dialog.page().waitForTimeout(1500);
    const now = await dialog.innerText();
    if (now === previous && !/Loading wallets/.test(now)) break;
    previous = now;
  }
  return dialog;
}

export interface PickerRow {
  section: 'CIP-0103 Native' | 'Available';
  name: string;
}

/** The picker's wallet rows, in order, with their section. */
export async function pickerRows(dialog: Locator): Promise<PickerRow[]> {
  return dialog.locator('button.pl-row').evaluateAll((rows) =>
    rows.map((row) => ({
      section: row.hasAttribute('data-native') ? ('CIP-0103 Native' as const) : ('Available' as const),
      name: (row.querySelector('.pl-row-name > span')?.textContent ?? '').trim(),
    })),
  );
}

/** Connects the mock wallet through the kit's picker. */
export async function connectMock(page: Page) {
  const dialog = await openPicker(preview(page));
  await dialog.locator('button.pl-row', { hasText: 'Mock Wallet' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

/** Presses an answer in the wallet panel. */
export async function answer(page: Page, method: 'connect' | 'sign message' | 'submit', label: string) {
  const button = page.getByRole('group', { name: `Mock wallet answer to ${method}` }).getByRole('button', { name: label, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

export async function delay(page: Page, label: 'Instant' | '1.5 s' | '4 s') {
  const button = page.getByRole('group', { name: 'Mock wallet response time' }).getByRole('button', { name: label, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

/** Collects console errors and uncaught exceptions from the page and every frame. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    // Sandpack's bundler reports a large dependency it transpiles as a console
    // error ("[BABEL] Note: The code generator has deoptimised the styling of
    // ... @tanstack/query-devtools ..."): a build notice, not an app error.
    if (message.type() === 'error' && !message.text().startsWith('[BABEL] Note:')) {
      errors.push(`console.error: ${message.text().slice(0, 300)}`);
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message.slice(0, 300)}`));
  return errors;
}
