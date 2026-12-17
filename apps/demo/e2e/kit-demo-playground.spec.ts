import { test, expect } from '@playwright/test';
import { connectToMockWallet } from './helpers';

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
  // The error carries only a code, so the picker shows its own generic copy.
  await expect(staged.locator('.pl-panel')).toContainText('Connection Failed', { timeout: 15000 });
  await page.getByRole('button', { name: 'Empty search', exact: true }).click();
  await expect(page.locator('[data-sim="search"]').first().locator('.pl-panel input')).toHaveValue('zzz', { timeout: 15000 });
  // The live button is never part of the simulation.
  await expect(page.getByRole('button', { name: 'Connect Wallet', exact: true })).toBeVisible();
});

/** The names of the wallets the page's own client loaded, from the live picker. */
async function liveWalletNames(page: import('@playwright/test').Page): Promise<string[]> {
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(dialog.locator('.pl-list button').first()).toBeVisible({ timeout: 15000 });
  // The list can still grow while the registry and announced wallets arrive: wait until it settles.
  let last = -1;
  await expect.poll(async () => {
    const count = await dialog.locator('.pl-list button').count();
    const settled = count === last;
    last = count;
    return settled;
  }, { intervals: [600], timeout: 15000 }).toBe(true);
  const names = await dialog.locator('.pl-list button').evaluateAll((els) => els.map((el) => el.querySelector('.pl-wallet-name, [class*="name"]')?.textContent?.trim() ?? el.textContent?.trim() ?? ''));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  return names;
}

test('every simulated state is played by a real wallet from the registry, labelled as simulated', async ({ page }) => {
  await page.goto('/kit-demo');
  const live = await liveWalletNames(page);
  await page.getByRole('tab', { name: 'Picker' }).click();
  const note = page.getByRole('status').filter({ hasText: 'Simulated' });
  const cases: Array<[string, string, RegExp]> = [
    ['Not installed', 'notInstalled', /browser extension|extension and mobile/],
    ['Phone pairing', 'pairing', /phone pairing|mobile wallet/],
    ['Rejected', 'rejected', /popup|extension/],
    ['Connecting', 'connecting', /popup|extension/],
  ];
  for (const [label, key, kind] of cases) {
    const button = page.getByRole('button', { name: label, exact: true });
    if (await button.isDisabled()) continue; // this network lists no wallet of that kind
    await button.click();
    // The note renders with the pressed state, so once it is pressed the note names this state's wallet.
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(note).toContainText(kind);
    const name = (await note.locator('strong').textContent())!.trim();
    // The wallet is one the page's real client lists: no fictional names.
    expect(live.some((n) => n.startsWith(name))).toBe(true);
    await expect(page.locator(`[data-sim="${key}"]`).first().locator('.pl-panel')).toContainText(name, { timeout: 15000 });
  }
  // Pairing shows the kit's QR view, redrawn to encode a page URL: a scan never reaches a wallet.
  await page.getByRole('button', { name: 'Phone pairing', exact: true }).click();
  const qr = page.locator('[data-sim="pairing"]').first().locator('.pl-qr > img');
  await expect(qr).toHaveAttribute('data-kd-qr', 'https://partylayer.xyz/kit-demo#simulated-pairing', { timeout: 15000 });
  await expect(page.locator('[data-sim="pairing"] .pl-qr > img:not([data-kd-qr])')).toHaveCount(0);
  // Every frame caption says Simulated, so a staged error never reads as a wallet bug.
  await expect(page.locator('figcaption').filter({ hasText: 'Simulated' }).first()).toBeVisible();
  // The staged account panel belongs to a real wallet too.
  await page.getByRole('button', { name: 'Account panel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Account panel', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const owner = (await note.locator('strong').textContent())!.trim();
  expect(live.some((n) => n.startsWith(owner))).toBe(true);
  await expect(page.locator('[data-sim="account"]').first().locator('.pl-menu')).toContainText(owner, { timeout: 15000 });
});

test('the actions lab asks for a connection and runs nothing without one', async ({ page }) => {
  await page.goto('/kit-demo');
  const lab = page.getByRole('region', { name: 'Actions lab' });
  await lab.scrollIntoViewIfNeeded();
  await expect(lab).toContainText('Not connected');
  await expect(lab.getByRole('link', { name: 'Go to the Live button' })).toHaveAttribute('href', '#kd-live');
  for (const card of ['Sign Message', 'Ledger API read', 'CIP-0103 Bridge', 'Token holdings', 'Transaction status', 'Transfer test']) {
    await expect(lab.getByRole('region', { name: card, exact: true })).toContainText('Connect a wallet with the Live button to run this.');
  }
  await expect(lab.getByRole('button', { name: 'Sign "Hello Canton"', exact: true })).toHaveCount(0);
  await expect(lab.getByRole('button', { name: /Query provider/ })).toHaveCount(0);
  await expect(lab.getByRole('button', { name: /^Read / })).toHaveCount(0);
  await expect(lab.getByRole('button', { name: 'End session' })).toHaveCount(0);
  // Each card still shows the code for its action.
  await lab.getByRole('region', { name: 'Ledger API read', exact: true }).getByText('Show the code').click();
  await expect(lab.getByRole('region', { name: 'Ledger API read', exact: true })).toContainText("resource: '/v2/state/ledger-end'");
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
  // Focus the page on the canvas background, away from every control (the foot of the studio is now a link to the lab).
  await page.getByRole('region', { name: 'Preview' }).click({ position: { x: 8, y: 90 } });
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
  // Focus the page on the canvas background, away from every control (the foot of the studio is now a link to the lab).
  await page.getByRole('region', { name: 'Preview' }).click({ position: { x: 8, y: 90 } });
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

test('lab cards follow the capabilities the connected wallet declares', async ({ page }) => {
  await page.goto('/kit-demo');
  // The dev-only test wallet (omitted from production builds) declares signMessage but not ledgerApi or submitTransaction.
  await connectToMockWallet(page);
  const lab = page.getByRole('region', { name: 'Actions lab' });
  await lab.scrollIntoViewIfNeeded();
  await expect(lab).toContainText('Connected to Canton Demo Wallet');
  const sign = lab.getByRole('region', { name: 'Sign Message', exact: true });
  await expect(sign).toContainText('declared by Canton Demo Wallet');
  await sign.getByRole('button', { name: 'Sign "Hello Canton"', exact: true }).click();
  await expect(sign.getByText('Signature', { exact: true })).toBeVisible();
  await expect(sign).toContainText('0xdemo_sig_');
  for (const [card, cap] of [['Ledger API read', 'ledgerApi'], ['Token holdings', 'ledgerApi'], ['Transfer test', 'submitTransaction']] as const) {
    const region = lab.getByRole('region', { name: card, exact: true });
    await expect(region).toContainText(`Canton Demo Wallet does not declare ${cap} for this session`);
    await expect(region.getByRole('button', { name: /^(Read|Start)/ })).toHaveCount(0);
  }
  // Holdings is a read: it never asks for transaction rights.
  await expect(lab.getByRole('region', { name: 'Token holdings', exact: true })).not.toContainText('submitTransaction');
  await expect(lab.getByRole('region', { name: 'Session' }).or(lab.getByRole('region', { name: 'Active Session' })).first()).toContainText('signMessage');
});

test('the toolbar title is whole or visually hidden, never cut', async ({ page }) => {
  for (const width of [1920, 1440, 1366, 1280, 1181, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/kit-demo');
    const h1 = page.getByRole('heading', { level: 1, name: 'Canton wallet connection playground' });
    await expect(h1).toHaveCount(1);
    const box = await h1.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, w: el.getBoundingClientRect().width }));
    // Either fully shown or reduced to the 1px visually hidden box; an ellipsis would leave cw between the two.
    expect(box.w <= 1 || box.sw <= box.cw, `title at ${width}px: ${JSON.stringify(box)}`).toBe(true);
  }
});
