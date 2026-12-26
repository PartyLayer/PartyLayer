import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { waitForHydration } from './helpers/hydration';

// The landing page in both of its themes: light by default, dark when chosen.
// The product window in the hero is excluded: it hosts the kit's own modal,
// which accessibility.spec.ts scans on /kit-demo.
for (const theme of ['light', 'dark'] as const) {
  test(`landing page has no WCAG A/AA violations in the ${theme} theme`, async ({ page }) => {
    if (theme === 'dark') {
      await page.addInitScript(() => localStorage.setItem('partylayer:landing-theme', 'dark'));
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await waitForHydration(page);

    // The architecture stack is a vertical tablist driven by the arrow keys.
    const tabs = page.getByRole('tablist', { name: 'PartyLayer layers' }).getByRole('tab');
    await tabs.first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#arch-panel-hooks')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .exclude('[class*="viewport"]')
      .analyze();
    expect(results.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}

test('the theme is light by default whatever the OS prefers, and a choice persists', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveAttribute('data-lp-theme', 'dark');
  await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-lp-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-lp-theme', 'dark');
  await expect(page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
});

for (const theme of ['light', 'dark'] as const) {
  test(`the wallet directory filters and has no WCAG A/AA violations in the ${theme} theme`, async ({ page }) => {
    if (theme === 'dark') await page.addInitScript(() => localStorage.setItem('partylayer:landing-theme', 'dark'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/wallets');
    await waitForHydration(page);

    const rows = page.getByRole('table').getByRole('rowheader');
    const total = await rows.count();
    await page.getByRole('group', { name: 'Filter by network' }).getByRole('button', { name: 'Testnet' }).click();
    const shown = await rows.count();
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(total);
    await expect(page.getByRole('status')).toHaveText(`${shown} of ${total} wallets`);

    // The table scrolls inside its frame; the page itself never scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    for (const path of ['/wallets', '/wallets/console']) {
      await page.goto(path);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(results.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
    }
  });
}
