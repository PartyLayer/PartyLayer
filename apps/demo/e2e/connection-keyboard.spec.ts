import { selectWalletLanguage } from './helpers/language';
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectToMockWallet } from './helpers';
import { waitForHydration } from './helpers/hydration';

// The account button's name is "<Account> party, <ID ending …>" in each catalog; the
// hint (`party`, isolated with U+2069 in Arabic) is followed by that catalog's comma.
const ACCOUNT_IN_ANY_LANGUAGE = /party\u2069?[,،、，]/i;

// Protocol fixture only: these checks exercise real browser keyboard behavior,
// not a real wallet or ledger submission.
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/beta/registry.json', async (route) => {
    const registry = JSON.parse(
      readFileSync(join(process.cwd(), '../../registry/v1/beta/registry.json'), 'utf8')
    );
    registry.wallets.push({
      id: 'canton-demo',
      name: 'Canton Demo Wallet',
      supportedNetworks: ['devnet'],
      capabilities: {
        signMessage: true,
        signTransaction: false,
        submitTransaction: false,
        transactionStatus: false,
        switchNetwork: false,
        multiParty: false,
      },
      adapter: { type: 'test-fixture' },
      cip0103: { native: true },
    });
    await route.fulfill({ status: 200, contentType: 'application/json', json: registry });
  });
  await page.goto('/kit-demo');
  // The keyboard checks below focus and press server-rendered controls.
  await waitForHydration(page);
});

test('wallet dialog keeps Tab inside and restores the opener after Escape', async ({ page }) => {
  const opener = page.getByRole('button', { name: 'Connect Wallet', exact: true });
  // The button is server-rendered inert until the saved-session restore answers,
  // and a disabled button takes no focus: wait for it, as a keyboard user does.
  // (click() waits for this itself; focus() does not.)
  await expect(opener).toBeEnabled();
  await opener.focus();
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet' });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  // With a mouse or trackpad (fine pointer) the search takes focus on open.
  const search = dialog.getByRole('textbox', { name: 'Search wallets' });
  await expect(search).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('link', { name: 'Powered by PartyLayer' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('network selector previews choices and only changes the network on confirmation', async ({ page }) => {
  const trigger = page.getByRole('combobox', { name: 'Canton network' });
  const listbox = page.getByRole('listbox', { name: 'Canton network' });
  await trigger.focus();
  await trigger.press('ArrowDown');
  await expect(listbox.getByRole('option', { name: 'Devnet', selected: true })).toBeVisible();
  await trigger.press('End');
  const mainnet = listbox.getByRole('option', { name: /^Mainnet\b/ });
  await expect(trigger).toHaveAttribute('aria-activedescendant', (await mainnet.getAttribute('id'))!);
  await expect(trigger).toHaveAccessibleDescription('Devnet');
  await trigger.press('Escape');
  await expect(listbox).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).not.toHaveURL(/network=/);

  await trigger.press('ArrowDown');
  await trigger.press('Tab');
  await expect(listbox).toBeHidden();
  await expect(trigger).not.toBeFocused();
  await expect(trigger).toHaveAccessibleDescription('Devnet');

  await trigger.focus();
  await trigger.press('t');
  await trigger.press('Enter');
  await expect(page).toHaveURL(/network=testnet/);
  await expect(listbox).toBeHidden();
  await expect(trigger).toHaveAccessibleDescription('Testnet');
  await expect(trigger).toBeFocused();
});

test('account actions support keyboard navigation and Tab leaves the menu', async ({ page }) => {
  await connectToMockWallet(page);
  const trigger = page.getByRole('button', { name: /^(Wrong network: )?Account party/i });
  await trigger.focus();
  await trigger.press('ArrowDown');
  const copy = page.getByRole('menuitem', { name: 'Copy party ID' });
  const disconnect = page.getByRole('menuitem', { name: 'Disconnect' });
  await expect(copy).toBeFocused();
  await page.keyboard.press('End');
  await expect(disconnect).toBeFocused();
  await page.keyboard.press('Home');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press('ArrowUp');
  await expect(disconnect).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(trigger).not.toBeFocused();
  // The playground is a full-screen tool: the live button sits at the end of
  // the canvas toolbar, so Tab moves on to the next control after it, the
  // dock's height separator (the network selector now comes before it).
  await expect(page.getByRole('separator', { name: 'Dock height' })).toBeFocused();
});

test('keyboard disconnect restores focus to Connect Wallet', async ({ page }) => {
  await connectToMockWallet(page);
  const trigger = page.getByRole('button', { name: /^(Wrong network: )?Account party/i });
  await trigger.focus();
  await trigger.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Disconnect' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Connect Wallet', exact: true })).toBeFocused();
  await expect(page.getByText('Connect a wallet to start your session')).toBeVisible();
});

test('language and RTL changes preserve the connected account and keyboard actions', async ({
  page,
}) => {
  await connectToMockWallet(page);
  const identity = page
    .getByText('Party ID', { exact: true })
    .locator('..')
    .getByText(/party::demo-user-/);
  const original = await identity.textContent();
  await selectWalletLanguage(page, 'tr');
  await page.getByRole('checkbox', { name: 'RTL', exact: true }).check();
  const trigger = page.getByRole('button', { name: ACCOUNT_IN_ANY_LANGUAGE });
  await trigger.focus();
  await trigger.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Cüzdan hesabı' });
  await expect(menu).toHaveCSS('direction', 'rtl');
  await expect(page.getByRole('menuitem', { name: "Party ID'yi kopyala" })).toBeFocused();
  await expect(identity).toHaveText(original!);
  await page.keyboard.press('Escape');
  await selectWalletLanguage(page, 'en');
  await expect(identity).toHaveText(original!);
  await trigger.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Disconnect' })).toBeFocused();
});

test('Turkish wallet dialog translates search and education in RTL layout', async ({ page }) => {
  await selectWalletLanguage(page, 'tr');
  await page.getByRole('checkbox', { name: 'RTL', exact: true }).check();
  await page.getByRole('button', { name: 'Cüzdan Bağla', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Cüzdan Bağla' });
  await expect(dialog).toHaveAttribute('lang', 'tr');
  await expect(dialog).toHaveCSS('direction', 'rtl');
  await expect(dialog.getByRole('textbox', { name: 'Cüzdan ara' })).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Cüzdan ara' }).fill('No such wallet');
  await expect(dialog.getByText('“No such wallet” ile eşleşen cüzdan yok')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Cüzdan ara' }).fill('');
  await dialog.getByRole('button', { name: 'Cüzdanınız yok mu?' }).click();
  await expect(dialog.getByText('Parti kimliğiniz')).toBeVisible();
  await expect(dialog.getByText(/Siz cüzdanınızda onaylamadan hiçbir şey deftere ulaşmaz/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cüzdan Edinin' })).toBeVisible();
  await page.screenshot({
    path: 'test-results/localized-wallet-dialog-rtl.png',
    animations: 'disabled',
  });
});

test('localized wallet controls and dialog fit a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await selectWalletLanguage(page, 'tr');
  await page.getByRole('button', { name: 'Cüzdan Bağla', exact: true }).click();
  // The playground also stages an inert, aria-hidden picker: take the live one.
  const dialog = page.getByRole('dialog').locator('.pl-panel');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Canton Demo Wallet/ })).toBeVisible();
  // The mobile sheet slides up on open: measure the settled layout.
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  // A bottom sheet ends at the viewport edge; allow sub-pixel rounding.
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(844.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await page.screenshot({
    path: 'test-results/localized-wallet-dialog-mobile.png',
    animations: 'disabled',
  });
});

// Changing an asynchronously loaded catalog must preserve the real SDK session fixture.
test('new language catalogs preserve the connected party and wallet session', async ({ page }) => {
  await connectToMockWallet(page);
  const identity = page.getByText('Party ID', { exact: true }).locator('..').getByText(/party::demo-user-/);
  const original = await identity.textContent();
  for (const locale of ['es', 'ar', 'ja']) {
    await selectWalletLanguage(page, locale);
    await expect(identity).toHaveText(original!);
    await expect(page.getByRole('button', { name: ACCOUNT_IN_ANY_LANGUAGE })).toBeVisible();
  }
});
