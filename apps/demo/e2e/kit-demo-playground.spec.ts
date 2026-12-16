import { test, expect } from '@playwright/test';

// The /kit-demo playground tool: state simulator, wallet order, URL restore,
// undo and redo, generated code, the dock and the shortcut overlay.

const code = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Generated code' });

test('the state simulator drives the staged picker and is kept in the URL', async ({ page }) => {
  await page.goto('/kit-demo');
  await page.getByRole('tab', { name: 'Picker' }).click();
  await page.getByRole('button', { name: 'Error', exact: true }).click();
  await expect(page).toHaveURL(/state=error/);
  const staged = page.locator('[data-sim="error"]').first();
  // The staged picker is a picture (inert, hidden from assistive technology), so read its DOM.
  await expect(staged.locator('.pl-panel')).toContainText('WebSocket closed (1006)', { timeout: 15000 });
  await page.getByRole('button', { name: 'Not installed', exact: true }).click();
  await expect(page.locator('[data-sim="notInstalled"]').first().locator('.pl-panel')).toContainText('Vanta', { timeout: 15000 });
  await page.getByRole('button', { name: 'Empty search', exact: true }).click();
  await expect(page.locator('[data-sim="search"]').first().locator('.pl-panel input')).toHaveValue('zzz', { timeout: 15000 });
  // The live button is never part of the simulation.
  await expect(page.getByRole('button', { name: 'Connect Wallet', exact: true })).toBeVisible();
});

test('reordering wallets sets walletOrder in the live picker, the code and the URL', async ({ page }) => {
  await page.goto('/kit-demo');
  await page.getByRole('tab', { name: 'Wallets' }).click();
  const list = page.getByRole('list', { name: 'CIP-0103 Native order' });
  await expect(list.getByRole('listitem').first()).toBeVisible({ timeout: 15000 });
  const second = await list.getByRole('listitem').nth(1).getAttribute('data-wallet-id');
  const secondName = (await list.getByRole('listitem').nth(1).locator('[class*="orderLabel"]').textContent())!;
  await page.getByRole('button', { name: `Move ${secondName} up` }).click();
  await expect(list.getByRole('listitem').first()).toHaveAttribute('data-wallet-id', second!);
  await expect(page).toHaveURL(new RegExp(`order=${second}`));
  await expect(code(page)).toContainText(`walletOrder={['${second}'`);
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(dialog.locator('.pl-list button').first()).toHaveAccessibleName(new RegExp(`^${secondName}`));
});

test('a shared URL restores the setup', async ({ page }) => {
  await page.goto('/kit-demo?theme=dark&family=midnight&layout=wide&account=avatar&app=Acme&radius=16&tab=account');
  await expect(page.locator('[data-kit-demo]')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('tab', { name: /Account/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'avatar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(code(page)).toContainText('appName="Acme"');
  await expect(code(page)).toContainText('layout="wide"');
  await expect(code(page)).toContainText("borderRadius: 'large'");
  await expect(code(page)).toContainText('accountStatus="avatar"');
});

test('undo and redo step through changes, by button and keyboard', async ({ page }) => {
  await page.goto('/kit-demo');
  const midnight = page.getByRole('button', { name: /^Midnight/ });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await expect(undo).toBeDisabled();
  await midnight.click();
  await expect(midnight).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/family=midnight/);
  await undo.click();
  await expect(midnight).toHaveAttribute('aria-pressed', 'false');
  await expect(page).not.toHaveURL(/family=/);
  await redo.click();
  await expect(midnight).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').click({ position: { x: 5, y: 700 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(midnight).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(midnight).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Reset all/ }).click();
  await expect(midnight).toHaveAttribute('aria-pressed', 'false');
});

test('the code shows only changed props, per template, with the create command', async ({ page }) => {
  await page.goto('/kit-demo');
  await expect(code(page)).toContainText('network="devnet"');
  await expect(code(page)).not.toContainText('layout=');
  await page.getByRole('tab', { name: 'Picker' }).click();
  await page.getByRole('button', { name: 'wide', exact: true }).click();
  await expect(code(page)).toContainText('layout="wide"');
  await expect(page.getByText('npm create partylayer-app@latest my-dapp -- --template react-vite')).toBeVisible();
  await page.getByRole('group', { name: 'Code template' }).getByRole('button', { name: 'Next.js' }).click();
  await expect(code(page)).toContainText("'use client'");
  await expect(page.getByText('app/providers.tsx')).toBeVisible();
  await expect(page.getByText('npm create partylayer-app@latest my-dapp -- --template next-ssr')).toBeVisible();
  await expect(page).toHaveURL(/code=next/);
});

test('the dock resizes by keyboard and keeps its height', async ({ page }) => {
  await page.goto('/kit-demo');
  const handle = page.getByRole('separator', { name: 'Dock height' });
  await expect(handle).toHaveAttribute('aria-valuenow', /^[1-9]/);
  const before = Number(await handle.getAttribute('aria-valuenow'));
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow'))).toBe(before + 32);
  await page.reload();
  await expect.poll(async () => Number(await page.getByRole('separator', { name: 'Dock height' }).getAttribute('aria-valuenow'))).toBe(before + 32);
  await page.getByRole('button', { name: 'Collapse the dock' }).click();
  await expect(page.getByRole('button', { name: 'Expand the dock' })).toHaveAttribute('aria-expanded', 'false');
});

test('? opens the shortcut list; device keys switch the canvas', async ({ page }) => {
  await page.goto('/kit-demo');
  await page.locator('body').click({ position: { x: 5, y: 700 } });
  await page.keyboard.press('Shift+?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toBeVisible();
  await expect(help).toContainText('Choose Devnet, Testnet or Mainnet');
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await page.keyboard.press('3');
  await expect(page.getByRole('group', { name: 'Device' }).getByRole('button', { name: 'Phone' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/device=phone/);
});
