import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const ROUTES = ['/', '/s/connect', '/s/submit-transaction', '/s/frameworks'];

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1440, 1024, 390]) {
    for (const route of ROUTES) {
      test(`${route} at ${width}px in the ${theme} theme passes axe and fits the viewport`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript((value) => {
          window.localStorage.setItem('partylayer:landing-theme', value);
        }, theme);
        await page.goto(route);
        await expect(page.locator('h1')).toHaveCount(1);
        expect(await page.evaluate(() => document.documentElement.getAttribute('data-lp-theme'))).toBe(theme === 'dark' ? 'dark' : null);
        // Check the live workbench, not only the static frame it replaces.
        if (route !== '/') await expect(page.locator('.st-preview-area iframe')).toBeAttached();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        // The sandbox preview is a cross-origin frame; axe checks Studio's own page.
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .exclude('iframe')
          .exclude('.monaco-editor')
          .analyze();
        await testInfo.attach('axe', { body: JSON.stringify(results.violations, null, 2), contentType: 'application/json' });
        expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]), null, 2)).toEqual([]);
      });
    }
  }
}

test('the workbench is usable from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/s/sign-message');
  const tabs = page.getByRole('tablist', { name: 'Show' });
  await tabs.getByRole('tab', { name: 'Preview' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Code' })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Code' })).toBeFocused();
  const reject = page.getByRole('group', { name: 'Mock wallet answer to sign message' }).getByRole('button', { name: 'Reject' });
  await reject.focus();
  await page.keyboard.press('Enter');
  await expect(reject).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\?sign=userRejected$/);
});
