import { test as base, expect, type Page } from '@playwright/test';

// The /kit-demo function matrix: every control of the studio, checked on its
// effect (the generated code, the staged pictures, the live button, the URL),
// with a console listener that fails any test that logs an error.

const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    await use(errors);
    expect(errors, 'console errors').toEqual([]);
  },
});

const code = (page: Page) => page.getByRole('region', { name: 'Generated code' });
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const staged = (page: Page) => page.locator('[data-sim]').first();

test('theme: every family and accent preset, a custom hex, radius, font and blur', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  const families = ['Midnight', 'Slate', 'Teal', 'Gold', 'Warm', 'Default'];
  const panel = staged(page).locator('.pl-panel');
  await expect(panel).toBeVisible({ timeout: 20000 });
  const seen = new Set<string>();
  for (const f of families) {
    const tile = page.getByRole('button', { name: new RegExp(`^${f}`) });
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    if (f !== 'Default') await expect(code(page)).toContainText(`themes.${f.toLowerCase()}`);
    seen.add(await panel.evaluate((el) => getComputedStyle(el).backgroundColor + getComputedStyle(el).color));
  }
  expect(seen.size, 'each family paints the staged picker differently').toBeGreaterThan(3);
  await expect(code(page)).not.toContainText('themes.');

  for (const a of ['Blue', 'Green', 'Purple', 'Orange', 'Pink', 'Red']) {
    const sw = page.getByRole('button', { name: a, exact: true });
    await sw.click();
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await expect(code(page)).toContainText(`accentPresets.${a.toLowerCase()}`);
  }
  await page.getByRole('textbox', { name: 'Custom accent hex' }).fill('#12ab34');
  await expect(code(page)).toContainText('#12ab34');
  await expect(page).toHaveURL(/accent=12ab34|accent=%2312ab34/);
  await page.getByRole('button', { name: 'Family accent' }).click();
  await expect(code(page)).not.toContainText('#12ab34');

  const radius = page.getByRole('slider', { name: 'Corner radius in pixels' });
  await radius.fill('16');
  await expect(code(page)).toContainText("borderRadius: 'large'");
  await radius.fill('5');
  await expect(code(page)).toContainText("borderRadius: '5px'");

  await page.getByRole('group', { name: 'Font' }).getByRole('button', { name: 'Rounded' }).click();
  await expect(code(page)).toContainText("fontStack: 'rounded'");
  for (const b of ['none', 'small', 'large']) {
    await page.getByRole('group', { name: 'Backdrop blur' }).getByRole('button', { name: b, exact: true }).click();
    await expect(code(page)).toContainText(`overlayBlur: '${b}'`);
  }
});

test('theme: per-mode colour overrides apply, clear, and stay per mode', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  // Hydrated: the canvas has measured its fit.
  await expect(page.locator('[data-device][data-ready]')).toBeAttached({ timeout: 15000 });
  const bg = page.getByLabel('Background colour, light mode');
  await bg.fill('#102030');
  const row = page.locator('[class*="colorRow"]').filter({ hasText: 'Background' });
  await expect(row).toContainText('#102030');
  await expect(code(page)).toContainText('#102030');
  await expect(staged(page).locator('.pl-panel')).toHaveCSS('background-color', 'rgb(16, 32, 48)');
  // The dark mode has its own overrides.
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.getByLabel('Background colour, dark mode')).toBeVisible();
  await expect(page.locator('[class*="colorRow"]').filter({ hasText: 'Background' })).toContainText('family');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('button', { name: 'Use the family background colour' }).click();
  await expect(row).toContainText('family');
  await expect(code(page)).not.toContainText('#102030');
});

test('theme: JSON copies, imports a valid theme and rejects an invalid one', async ({ page, context, errors }) => {
  void errors;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/kit-demo');
  await page.getByRole('button', { name: /^Teal/ }).click();
  await page.getByRole('button', { name: 'Copy theme JSON' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Theme JSON copied' })).toBeAttached();
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.family).toBe('teal');
  await page.getByRole('button', { name: /^Reset all/ }).click();
  await page.getByRole('button', { name: 'Import JSON' }).click();
  const box = page.getByLabel('Theme JSON to import');
  await box.fill('{ not json');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'not valid JSON' })).toBeVisible();
  await box.fill(JSON.stringify(copied));
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: /^Teal/ })).toHaveAttribute('aria-pressed', 'true');
});

test('picker: layout, app name (debounced), icon upload with its size limit, footer and disclaimer', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await tab(page, 'Picker');
  await page.getByRole('button', { name: 'wide', exact: true }).click();
  await expect(code(page)).toContainText('layout="wide"');
  await expect(page.locator('[data-layout="wide"]').first()).toBeAttached();
  await page.getByRole('button', { name: 'compact', exact: true }).click();

  const name = page.getByLabel('App name');
  await name.fill('Acme Swap');
  await expect(code(page)).toContainText('appName="Acme Swap"');
  await expect(staged(page).locator('.pl-panel')).toContainText(/Acme Swap/i, { timeout: 5000 });

  const file = page.getByLabel('App icon file');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  await file.setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: png });
  await expect(code(page)).toContainText('appIcon="/app-icon.png"');
  await expect(page.getByRole('button', { name: 'Replace icon' })).toBeVisible();
  await file.setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(300 * 1024, 1) });
  await expect(page.getByRole('alert').filter({ hasText: 'Choose an image under 256 KB.' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(code(page)).not.toContainText('appIcon');

  const footer = page.getByRole('switch', { name: 'showAttribution' });
  await footer.click();
  await expect(footer).toHaveAttribute('aria-checked', 'false');
  await expect(code(page)).not.toContainText('showAttribution');
  await expect(staged(page).locator('.pl-attr')).toHaveCount(0);
  await footer.click();
  await expect(staged(page).locator('.pl-attr')).toHaveCount(1);

  await page.getByLabel('Disclaimer').fill('By connecting you agree to the Terms.');
  await expect(staged(page).locator('.pl-disclaimer')).toHaveText('By connecting you agree to the Terms.');
  await expect(code(page)).toContainText('disclaimer="By connecting you agree to the Terms."');
});

for (const device of ['Desktop', 'Tablet', 'Phone', 'All'] as const) {
  test(`simulator: every state renders on ${device}`, async ({ page, errors }) => {
    void errors;
    await page.goto('/kit-demo');
    await page.getByRole('group', { name: 'Device' }).getByRole('button', { name: device }).click();
    await tab(page, 'Picker');
    const frames = device === 'All' ? 3 : 1;
    await expect(page.locator('figure[data-device]')).toHaveCount(frames);
    const expectations: Array<[string, string, (p: Page, key: string) => Promise<void>]> = [
      ['Idle', 'idle', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-list button`).first()).toBeVisible({ timeout: 15000 }); }],
      ['Loading registry', 'loading', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toBeVisible(); }],
      ['Connecting', 'connecting', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toContainText(/Opening|Confirm/); }],
      ['Phone pairing', 'pairing', async (p, k) => {
        await expect(p.locator(`[data-sim="${k}"] .pl-qr > img`)).toHaveCount(frames, { timeout: 15000 });
        for (const img of await p.locator(`[data-sim="${k}"] .pl-qr > img`).all()) {
          await expect(img).toHaveAttribute('data-kd-qr', 'https://partylayer.xyz/kit-demo#simulated-pairing');
        }
      }],
      ['Not installed', 'notInstalled', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toContainText(/not found|isn't installed/i, { timeout: 15000 }); }],
      ['Rejected', 'rejected', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toContainText(/cancel/i, { timeout: 15000 }); }],
      ['Error', 'error', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toContainText('Connection Failed', { timeout: 15000 }); }],
      ['Success', 'success', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toContainText(/Connected|connected/, { timeout: 15000 }); }],
      ['Empty search', 'search', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel input`).first()).toHaveValue('zzz', { timeout: 15000 }); }],
      ['Registry failed', 'failed', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toBeVisible({ timeout: 15000 }); }],
      ['No wallets', 'empty', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-panel`).first()).toBeVisible({ timeout: 15000 }); }],
      ['Account panel', 'account', async (p, k) => { await expect(p.locator(`[data-sim="${k}"] .pl-menu`).first()).toContainText('Copy party ID', { timeout: 15000 }); }],
    ];
    for (const [label, key, check] of expectations) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page).toHaveURL(key === 'idle' ? /^(?!.*state=)/ : new RegExp(`state=${key}`));
      await expect(page.locator(`[data-sim="${key}"]`)).toHaveCount(frames);
      await check(page, key);
    }
    // The live button is never part of a simulation.
    await expect(page.getByRole('button', { name: 'Connect Wallet', exact: true })).toHaveCount(1);
  });
}

test('wallets: the channel switch reloads on the stable channel and the code follows', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await expect(code(page)).toContainText('channel="beta"');
  await tab(page, 'Wallets');
  await page.getByRole('group', { name: 'Channel' }).getByRole('button', { name: 'stable', exact: true }).click();
  await expect(page).toHaveURL(/channel=stable/);
  await expect(page.getByRole('group', { name: 'Channel' }).getByRole('button', { name: 'stable', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(code(page)).not.toContainText('channel=');
  await expect(page.locator('dl').filter({ hasText: 'Listed' })).toContainText(/Listed\d+/);
});

test('wallets: dragging a wallet reorders the list, the code and the live picker', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await tab(page, 'Wallets');
  const list = page.getByRole('list', { name: 'CIP-0103 Native order' });
  await expect(list.getByRole('listitem').nth(2)).toBeVisible({ timeout: 15000 });
  const third = (await list.getByRole('listitem').nth(2).getAttribute('data-wallet-id'))!;
  const thirdName = (await list.getByRole('listitem').nth(2).locator('[class*="orderLabel"]').textContent())!;
  await list.getByRole('listitem').nth(2).dragTo(list.getByRole('listitem').first());
  await expect(list.getByRole('listitem').first()).toHaveAttribute('data-wallet-id', third);
  await expect(code(page)).toContainText(`walletOrder={['${third}'`);
  await expect(page).toHaveURL(new RegExp(`order=${third}`));
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(dialog.locator('.pl-list button').first()).toHaveAccessibleName(new RegExp(`^${thirdName}`));
});

test('account and behaviour: every variant reaches the code and the staged button', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await tab(page, 'Account');
  for (const st of ['avatar', 'address', 'full']) {
    await page.getByRole('button', { name: st, exact: true }).click();
    await expect(page.getByRole('button', { name: st, exact: true })).toHaveAttribute('aria-pressed', 'true');
    if (st !== 'full') await expect(code(page)).toContainText(`accountStatus="${st}"`);
  }
  await page.getByLabel('Button label').fill('Sign in');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(code(page)).toContainText('label="Sign in"');
  await page.getByRole('button', { name: 'Preview the account panel' }).click();
  await expect(page.locator('[data-sim="account"] .pl-menu').first()).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Back to the picker' }).click();

  await tab(page, 'Behaviour');
  const remember = page.getByRole('switch', { name: 'rememberLastWallet' });
  await remember.click();
  await expect(code(page)).toContainText('rememberLastWallet={false}');
  await page.getByRole('switch', { name: 'showDisconnect' }).click();
  await expect(code(page)).toContainText('showDisconnect={false}');
  await page.getByRole('group', { name: 'Connected text' }).getByRole('button', { name: 'wallet', exact: true }).click();
  await expect(code(page)).toContainText('connectedLabel="wallet"');
  for (const m of ['reduced', 'none']) {
    await page.getByRole('group', { name: 'Motion' }).getByRole('button', { name: m, exact: true }).click();
    await expect(code(page)).toContainText(`motion: '${m}'`);
  }
});

test('language: all 14 languages and the RTL switch reach the live picker and the code', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await tab(page, 'Language');
  const grid = page.getByRole('group', { name: 'All languages' });
  const buttons = grid.getByRole('button');
  await expect(buttons).toHaveCount(14);
  const live = page.getByRole('button', { name: 'Connect Wallet', exact: true }).or(page.locator('[data-live] button, [class*="liveSlot"] button')).first();
  const labels = new Set<string>();
  for (let i = 0; i < 14; i++) {
    const b = buttons.nth(i);
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    const locale = (await b.locator('code').textContent())!;
    if (locale !== 'en') await expect(code(page)).toContainText(`locale="${locale}"`);
    const rtl = (await b.textContent())!.includes('RTL');
    const overlay = staged(page).locator('.pl-overlay').first();
    await expect(overlay).toHaveAttribute('dir', rtl ? 'rtl' : 'ltr');
    await expect(overlay).toHaveAttribute('lang', locale);
    labels.add((await page.locator('[class*="liveSlot"] button').first().innerText()).trim());
  }
  expect(labels.size, 'the live button speaks every language').toBeGreaterThan(10);
  await buttons.first().click();
  await page.getByRole('checkbox', { name: 'RTL' }).first().check();
  await expect(code(page)).toContainText('direction="rtl"');
  await expect(staged(page).locator('.pl-overlay').first()).toHaveAttribute('dir', 'rtl');
  void live;
});

test('canvas: devices, compare, zoom steps, fit, 100% and pan', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  const world = page.locator('[data-device][data-ready]');
  await expect(world).toBeAttached({ timeout: 15000 });
  for (const [d, n] of [['Tablet', 1], ['Phone', 1], ['All', 3], ['Desktop', 1]] as const) {
    await page.getByRole('group', { name: 'Device' }).getByRole('button', { name: d }).click();
    await expect(page.locator('figure[data-device]')).toHaveCount(n);
  }
  await page.getByRole('button', { name: 'Compare modes' }).click();
  await expect(page.locator('figure[data-device]')).toHaveCount(2);
  await expect(page.locator('[data-mode="dark"] figure').first()).toBeVisible();
  await page.getByRole('button', { name: 'Compare modes' }).click();
  const value = page.getByRole('group', { name: 'Zoom' }).locator('output');
  // The fit is measured after the frames settle.
  let fit = '';
  await expect.poll(async () => { const v = (await value.textContent())!; const same = v === fit; fit = v; return same; }, { intervals: [400] }).toBe(true);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(value).not.toHaveText(fit);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: '100%' }).click();
  await expect(value).toHaveText('100%');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect(value).toHaveText(fit);
  // Pan: drag the ground.
  const before = await world.evaluate((el) => el.style.transform);
  const box = (await page.locator('[class*="_ground__"]').first().boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 80, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => world.evaluate((el) => el.style.transform)).not.toBe(before);
  await expect(world).toHaveAttribute('style', /calc\(-50% \+ 100px\)/);
  // Fit recentres.
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect(world).toHaveAttribute('style', /calc\(-50% \+ 0px\)/);
});

test('history: reset per section and reset all', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await page.getByRole('button', { name: /^Gold/ }).click();
  const reset = page.getByRole('button', { name: /^Reset \(1\) theme options/ });
  await expect(reset).toBeEnabled();
  await tab(page, 'Picker');
  await page.getByRole('button', { name: 'wide', exact: true }).click();
  await tab(page, 'Theme');
  await reset.click();
  await expect(page.getByRole('button', { name: /^Gold/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(code(page)).toContainText('layout="wide"');
  await page.getByRole('button', { name: /^Reset all/ }).click();
  await expect(code(page)).not.toContainText('layout=');
  await expect(page.getByRole('button', { name: /^Reset all/ })).toBeDisabled();
});

test('sharing: the copied link restores the setup in a new tab', async ({ page, context, errors }) => {
  void errors;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/kit-demo?network=testnet');
  await page.getByRole('button', { name: /^Warm/ }).click();
  await tab(page, 'Picker');
  await page.getByRole('button', { name: 'wide', exact: true }).click();
  await page.getByLabel('App name').fill('Shared');
  await expect(code(page)).toContainText('appName="Shared"');
  await page.getByRole('button', { name: 'Share' }).or(page.getByTitle('Copy a link to this setup')).first().click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('network=testnet');
  const other = await context.newPage();
  await other.goto(url);
  await expect(code(other)).toContainText('appName="Shared"');
  await expect(code(other)).toContainText('layout="wide"');
  await expect(code(other)).toContainText('themes.warm');
  await expect(code(other)).toContainText('network="testnet"');
});

test('shortcuts: every key', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo');
  await page.getByRole('region', { name: 'Preview' }).click({ position: { x: 8, y: 90 } });
  const device = (d: string) => page.getByRole('group', { name: 'Device' }).getByRole('button', { name: d });
  for (const [k, d] of [['2', 'Tablet'], ['3', 'Phone'], ['4', 'All'], ['1', 'Desktop']]) {
    await page.keyboard.press(k);
    await expect(device(d)).toHaveAttribute('aria-pressed', 'true');
  }
  const value = page.getByRole('group', { name: 'Zoom' }).locator('output');
  const fit = await value.textContent();
  await page.keyboard.press('+');
  await expect(value).not.toHaveText(fit!);
  await page.keyboard.press('-');
  await page.keyboard.press('0');
  await expect(value).toHaveText(fit!);
  await page.keyboard.press('k');
  await expect(page.getByRole('button', { name: 'Compare modes' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('k');
  const codeToggle = page.getByRole('button', { name: 'Code', exact: true });
  const was = await codeToggle.getAttribute('aria-pressed');
  await page.keyboard.press('c');
  await expect(codeToggle).not.toHaveAttribute('aria-pressed', was!);
  await page.keyboard.press('c');
  await page.getByRole('button', { name: /^Midnight/ }).click();
  await page.getByRole('region', { name: 'Preview' }).click({ position: { x: 8, y: 90 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: /^Midnight/ })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+y');
  await expect(page.getByRole('button', { name: /^Midnight/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Shift+?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Right after closing the help, the keys work again.
  await page.keyboard.press('3');
  await expect(device('Phone')).toHaveAttribute('aria-pressed', 'true');
  // Keys typed into a field are text, not shortcuts.
  await tab(page, 'Picker');
  await page.getByLabel('App name').fill('');
  await page.getByLabel('App name').pressSequentially('k1');
  await expect(device('Phone')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('App name')).toHaveValue('k1');
});

test('code dock: both templates copy, and the create command copies', async ({ page, context, errors }) => {
  void errors;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/kit-demo');
  await page.getByRole('button', { name: 'Copy code' }).click();
  let text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("import { PartyLayerKit, ConnectButton } from '@partylayer/react';");
  expect(text).toContain('network="devnet"');
  await page.getByRole('group', { name: 'Code template' }).getByRole('button', { name: 'Next.js' }).click();
  await page.getByRole('button', { name: 'Copy code' }).click();
  text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.startsWith("'use client';")).toBe(true);
  expect(text).toContain('export function Providers');
  await page.getByRole('button', { name: 'Copy create command' }).click();
  text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toBe('npm create partylayer-app@latest my-dapp -- --template next-ssr');
});

test('events and state docks: pause, clear, copy, and the read-only hooks', async ({ page, context, errors }) => {
  void errors;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/kit-demo');
  const log = page.getByRole('log', { name: 'Client events' });
  await expect(log).toContainText('registry:status', { timeout: 15000 });
  await page.getByRole('button', { name: 'Copy', exact: true }).filter({ hasText: 'Copy' }).last().click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('registry:status');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Resume' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(log).toContainText('Events from the page’s real client appear here');
  await page.getByRole('button', { name: 'State', exact: true }).or(page.getByRole('tab', { name: 'State' })).first().click();
  await expect(page.getByRole('region', { name: 'useAccount(), read only' })).toContainText('"status"');
  await expect(page.getByRole('region', { name: 'useSession(), read only' })).toContainText('null');
});

for (const network of ['devnet', 'testnet', 'mainnet'] as const) {
  test(`transfer page: /kit-demo/transfer/${network} loads and asks for a wallet`, async ({ page, errors }) => {
    void errors;
    const res = await page.goto(`/kit-demo/transfer/${network}`);
    expect(res?.status()).toBe(200);
    const label = network[0].toUpperCase() + network.slice(1);
    await expect(page.getByRole('heading', { name: `${label} transfer test` })).toBeVisible();
    await expect(page.getByRole('heading', { name: `Connect a ${label} wallet` })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });
}

test('lab: mainnet keeps the transfer off; every card asks for a session first', async ({ page, errors }) => {
  void errors;
  await page.goto('/kit-demo?network=mainnet');
  const lab = page.getByRole('region', { name: 'Actions lab' });
  const transfer = lab.getByRole('region', { name: 'Transfer test' });
  await expect(transfer).toContainText('Mainnet transfers move real Canton Coin.');
  await expect(transfer.getByRole('button')).toHaveCount(0);
  for (const card of ['Sign Message', 'Ledger API read', 'CIP-0103 Bridge', 'Token holdings', 'Transaction status']) {
    await expect(lab.getByRole('region', { name: card, exact: true })).toContainText('Connect a wallet with the Live button to run this.');
  }
  // Each snippet opens and copies.
  for (const summary of await lab.getByText('Show the code').all()) await summary.click();
  // Six cards carry code; the session card is the session itself.
  await expect(lab.getByRole('button', { name: 'Copy this code' })).toHaveCount(6);
});

test('phone: the options sheet, a simulated state and the full-screen live picker', async ({ page, errors }) => {
  void errors;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/kit-demo');
  await tab(page, 'Picker');
  await expect(page.getByRole('button', { name: 'Close options' })).toBeVisible();
  await page.getByRole('button', { name: 'Error', exact: true }).click();
  await expect(page.locator('[data-sim="error"] .pl-panel').first()).toContainText('Connection Failed', { timeout: 15000 });
  await page.getByRole('button', { name: 'Close options' }).click();
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(dialog.locator('.pl-list button').first()).toBeVisible({ timeout: 15000 });
  const box = (await dialog.locator('.pl-panel').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('lab with the dev test wallet: session card, copy, bridge, events and end session', async ({ page, context, errors }) => {
  void errors;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/kit-demo');
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(dialog.locator('.pl-list button').first()).toBeVisible({ timeout: 15000 });
  const testWallet = dialog.locator('button').filter({ hasText: /Canton Demo Wallet/ });
  // Production builds omit the test wallet: this check runs on the dev server.
  test.skip(await testWallet.count() === 0, 'the dev-only test wallet is not in this build');
  await testWallet.click();
  const lab = page.getByRole('region', { name: 'Actions lab' });
  await expect(lab).toContainText('Connected to Canton Demo Wallet', { timeout: 15000 });
  const session = lab.getByRole('region', { name: 'Active Session' });
  const party = (await session.locator('dd').first().textContent())!.trim();
  expect(party).toMatch(/^party::demo-user-/);
  await session.getByRole('button', { name: 'Copy party ID' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(party);
  const bridge = lab.getByRole('region', { name: 'CIP-0103 Bridge', exact: true });
  await bridge.getByRole('button', { name: /Query provider/ }).click();
  await expect(bridge.locator('pre')).toContainText('"isConnected": true');
  await expect(page.getByRole('log', { name: 'Client events' })).toContainText('session:connected');
  await session.getByRole('button', { name: 'End session' }).click();
  await expect(lab).toContainText('Not connected');
  await expect(page.getByRole('log', { name: 'Client events' })).toContainText('session:disconnected');
  await expect(page.getByRole('button', { name: 'Connect Wallet', exact: true })).toBeVisible();
});
