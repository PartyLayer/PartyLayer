import { expect, test } from '@playwright/test';

test('the Loop directory links to the single Testnet picker entry', async ({ page }) => {
  await page.goto('/wallets/loop');
  const tryOnTestnet = page.getByRole('link', { name: 'Try on Testnet' });
  await expect(tryOnTestnet).toHaveAttribute('href', '/kit-demo?network=testnet');
  await tryOnTestnet.click();

  const network = page.getByRole('combobox', { name: 'Canton network' });
  await expect(network).toHaveAccessibleDescription('Testnet');
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).first().click();
  const modal = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  const loop = modal.getByRole('button', { name: /^5N Loop\b/i });
  await expect(loop).toBeVisible();
  await expect(loop).toHaveCount(1);
});
