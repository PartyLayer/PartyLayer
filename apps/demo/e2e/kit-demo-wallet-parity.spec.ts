import { test, expect, type Page } from '@playwright/test';

// Wallet parity: the playground shows the same wallets, in the same sections
// and order, as the landing page picker for the same network (both read the
// beta channel of the same registry). The Wallets tab lists exactly the
// picker's wallets, and every simulated state is played by one of them.

type Section = { title: string; count: number; names: string[] };

async function openPicker(page: Page) {
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
  await expect(dialog.locator('.pl-list button').first()).toBeVisible({ timeout: 20000 });
  // The list can still grow while the registry and announced wallets arrive.
  let last = -1;
  await expect.poll(async () => {
    const n = await dialog.locator('.pl-list > *').count();
    const settled = n === last;
    last = n;
    return settled;
  }, { intervals: [700], timeout: 20000 }).toBe(true);
  return dialog;
}

async function pickerSections(page: Page): Promise<Section[]> {
  const dialog = await openPicker(page);
  const sections = await dialog.locator('.pl-list').first().evaluate((list) => {
    const out: Array<{ title: string; count: number; names: string[] }> = [];
    for (const el of Array.from(list.children)) {
      if (el.classList.contains('pl-sec')) {
        out.push({ title: el.children[0].textContent!.trim(), count: Number(el.children[1].textContent), names: [] });
      } else if (el.tagName === 'BUTTON' && !el.classList.contains('pl-guide')) {
        out[out.length - 1]?.names.push((el as HTMLElement).innerText.split('\n').map((s) => s.trim()).filter(Boolean)[0]);
      }
    }
    return out;
  });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  return sections;
}

for (const network of ['devnet', 'testnet', 'mainnet'] as const) {
  test(`${network}: the playground's live picker matches the landing picker`, async ({ page }) => {
    await page.goto(`/?network=${network}`);
    const landing = await pickerSections(page);
    await page.goto(`/kit-demo?network=${network}`);
    const studio = await pickerSections(page);
    expect(landing.length).toBeGreaterThan(0);
    // The dev-only test wallet is the same on both pages, so the comparison holds on dev and prod.
    expect(studio).toEqual(landing);
    for (const s of studio) expect(s.names).toHaveLength(s.count);
  });
}

for (const network of ['devnet', 'testnet', 'mainnet'] as const) for (const channel of ['beta', 'stable'] as const) {
  test(`${network} ${channel}: the Wallets tab lists the picker's wallets, section by section`, async ({ page }) => {
    await page.goto(`/kit-demo?network=${network}${channel === 'stable' ? '&channel=stable' : ''}`);
    const picker = await pickerSections(page);
    await page.getByRole('tab', { name: 'Wallets' }).click();
    await expect(page.getByRole('group', { name: 'Channel' }).getByRole('button', { name: channel, exact: true })).toHaveAttribute('aria-pressed', 'true');
    const names = (title: string) => page.getByRole('list', { name: `${title} order` }).locator('[class*="orderLabel"]').allInnerTexts();
    const native = picker.find((s) => s.title === 'CIP-0103 Native')?.names ?? [];
    const others = picker.filter((s) => s.title !== 'CIP-0103 Native').flatMap((s) => s.names);
    await expect.poll(() => names('CIP-0103 Native')).toEqual(native);
    expect(await names('Registry')).toEqual(others);
    const stats = page.locator('dl').filter({ hasText: 'Listed' });
    await expect(stats).toContainText(`Listed${native.length + others.length}`);
  });
}

test('every simulated state is played by a wallet the live picker lists, on every network', async ({ page }) => {
  for (const network of ['devnet', 'testnet', 'mainnet'] as const) {
    await page.goto(`/kit-demo?network=${network}`);
    const listed = (await pickerSections(page)).flatMap((s) => s.names);
    await page.getByRole('tab', { name: 'Picker' }).click();
    const note = page.getByRole('status').filter({ hasText: 'Simulated' });
    for (const label of ['Connecting', 'Phone pairing', 'Not installed', 'Rejected', 'Error', 'Success', 'Account panel']) {
      const button = page.getByRole('button', { name: label, exact: true });
      if (await button.isDisabled()) {
        // Disabled only with a reason: no listed wallet of the kind that state needs.
        await expect(button).toHaveAttribute('title', /^No .+ wallet is listed on this network$/);
        continue;
      }
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      const name = (await note.locator('strong').textContent())!.trim();
      expect(listed, `${network} ${label}: ${name}`).toContain(name);
    }
  }
});
