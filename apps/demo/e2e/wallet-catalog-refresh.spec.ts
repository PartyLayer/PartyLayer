import { expect, test } from '@playwright/test';

const manifest = '/registry/v1/beta/registry.json';

test('the open picker shows wallets added by a registry refresh', async ({ page, request }) => {
  const response = await request.get(manifest);
  expect(response.ok()).toBe(true);
  const fresh = await response.json();
  const cached = {
    ...fresh,
    metadata: { ...fresh.metadata, sequence: fresh.metadata.sequence - 1 },
    wallets: fresh.wallets.filter((wallet: { id: string }) => wallet.id !== 'supanova'),
  };
  await page.addInitScript(({ key, registry }) => {
    localStorage.setItem(key, JSON.stringify({
      registry, registryJson: JSON.stringify(registry), verified: false,
      fetchedAt: Date.now(), sequence: registry.metadata.sequence,
    }));
  }, { key: `partylayer_registry_v2_${encodeURIComponent(manifest)}`, registry: cached });

  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${manifest}`, async route => {
    await pending;
    await route.fulfill({ json: fresh });
  });

  try {
    await page.goto('/kit-demo?network=devnet');
    await page.getByRole('button', { name: 'Connect Wallet', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
    await expect(dialog.getByRole('button', { name: /^Walley\b/i })).toBeVisible();
    const supanova = dialog.getByRole('button', { name: /^Supanova Wallet\b/i });
    await expect(supanova).toHaveCount(0);
    const refreshed = page.waitForResponse(result => result.url().endsWith(manifest) && result.ok());
    release();
    await refreshed;
    await expect(supanova).toBeVisible();
  } finally {
    release();
  }
});
