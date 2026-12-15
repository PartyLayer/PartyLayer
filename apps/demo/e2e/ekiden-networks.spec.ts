import { expect, test } from '@playwright/test';

const chromeStore = 'https://chromewebstore.google.com/detail/ekiden-wallet/dafiiombcijhkeajodhdclhmaajnjajb';

test('the wallet directory links to Ekiden on Testnet and Mainnet', async ({ page }) => {
  await page.goto('/wallets');
  const row = page.getByRole('row').filter({
    has: page.getByRole('link', { name: 'Ekiden Wallet', exact: true }),
  });
  await expect(row).toContainText('Beta');
  await expect(row).toContainText('testnet');
  await expect(row).toContainText('mainnet');

  await row.getByRole('link', { name: 'Ekiden Wallet', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Try on Mainnet' })).toHaveAttribute('href', '/kit-demo?network=mainnet');
  await page.getByRole('link', { name: 'Try on Testnet' }).click();

  const network = page.getByRole('combobox', { name: 'Canton network' });
  await expect(network).toHaveAccessibleDescription('Testnet');
  await page.getByRole('button', { name: /Connect Wallet/i }).first().click();
  const modal = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await modal.getByRole('button', { name: /Ekiden Wallet/i }).click();
  await expect(modal.locator(`a[href="${chromeStore}"]`)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();

  await network.click();
  await page.getByRole('option', { name: /^Devnet\b/ }).click();
  await expect(network).toBeFocused();
  await page.getByRole('button', { name: /Connect Wallet/i }).first().click();
  await expect(modal.getByRole('button', { name: /Vala Wallet/i })).toBeVisible();
  await expect(modal.getByRole('button', { name: /Ekiden Wallet/i })).toHaveCount(0);
});

test('the landing wallet list and Mainnet picker show the same Ekiden entry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#wallets').getByRole('heading', { name: 'Ekiden Wallet', exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: 'html { scroll-behavior: auto !important; }' });
  // The app router writes its own history entry when it hydrates, replacing
  // the URL with the one it rendered. A hash set before that is lost, so wait
  // for the page load and for that entry (marked __NA) before adding #demo.
  await page.waitForLoadState('load');
  await page.waitForFunction(() => (window.history.state as { __NA?: boolean } | null)?.__NA === true);
  await page.evaluate(() => window.history.replaceState(window.history.state, '', '#demo'));

  const demo = page.locator('#demo');
  const network = demo.getByRole('combobox', { name: 'Canton network' });
  await expect(network).toHaveAccessibleDescription('Devnet');
  await network.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await network.click();
  const picker = page.getByRole('listbox', { name: 'Canton network' });
  await expect(picker.getByRole('option', { name: 'Devnet', selected: true })).toBeVisible();
  const bounds = (await picker.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(844);
  const mainnet = picker.getByRole('option', { name: /^Mainnet\b/ });
  const option = (await mainnet.boundingBox())!;
  const position = await network.evaluate((element) => element.getBoundingClientRect().top);
  await page.mouse.click(option.x + option.width / 2, option.y + option.height / 2);
  await expect(page).toHaveURL(/\?network=mainnet#demo$/);
  await expect(network).toBeFocused();
  await expect(network).toHaveAccessibleDescription('Mainnet');
  const positionAfterSwitch = await network.evaluate((element) => element.getBoundingClientRect().top);
  expect(Math.abs(positionAfterSwitch - position)).toBeLessThan(1);
  await page.reload();
  await expect(network).toHaveAccessibleDescription('Mainnet');
  await demo.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(modal.getByRole('button', { name: /Ekiden Wallet/i })).toHaveCount(1);
});
