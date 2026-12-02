import { expect, test } from '@playwright/test';

test('Grofty is offered on Mainnet with its published extension install link', async ({ page }) => {
  await page.goto('/wallets/grofty');
  await expect(page.getByRole('link', { name: /^Try on (Devnet|Testnet)$/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Try on Mainnet' }).click();
  await expect(page.getByRole('combobox', { name: 'Canton network' })).toHaveAccessibleDescription('Mainnet');

  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).first().click();
  const modal = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  const entry = modal.getByRole('button', { name: /^Grofty Wallet\b/i });
  await expect(entry).toHaveCount(1);
  await entry.click();
  await expect(modal.locator('a[href="https://chromewebstore.google.com/detail/ojlgdkgfbpkjceancgnniegbgadgmhig"]')).toBeVisible();
});
