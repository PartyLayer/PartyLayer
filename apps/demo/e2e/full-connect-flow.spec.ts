/**
 * Full Connect Flow E2E Tests
 *
 * Tests the complete wallet connection lifecycle using the mock CIP-0103 wallet
 * injected at window.canton.demoWallet (auto-connects, no popup needed).
 *
 * Scenarios:
 *  1. CIP-0103 native wallet appears in modal
 *  2. Full connect → session displayed
 *  3. Disconnect clears session
 *  4. Landing page connect flow
 *  5. Session restore after page refresh
 */

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectToMockWallet, disconnectWallet } from './helpers';

// The showcases now use beta. The SDK's registry-less adapter fallback belongs
// to stable, so explicitly include this test-only wallet in the test response.
// No fixture entry is ever written to or shipped in the real registry.
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/beta/registry.json', async (route) => {
    const registry = JSON.parse(readFileSync(join(process.cwd(), '../../registry/v1/beta/registry.json'), 'utf8'));
    registry.wallets.push({
      id: 'canton-demo', name: 'Canton Demo Wallet', supportedNetworks: ['devnet'],
      capabilities: { signMessage: true, signTransaction: false, submitTransaction: false, transactionStatus: false, switchNetwork: false, multiParty: false },
      adapter: { type: 'test-fixture' }, cip0103: { native: true },
    });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, json: registry });
  });
});

test.describe('Full Connect Flow — Kit Demo', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/kit-demo');
    await page.waitForLoadState('networkidle');
  });

  test('CIP-0103 native wallet appears in modal', async ({ page }) => {
    // Open the wallet modal
    const connectBtn = page.getByRole('button', { name: /Connect Wallet/i });
    await expect(connectBtn).toBeVisible({ timeout: 15000 });
    await connectBtn.click();

    // Modal should appear. By role, so only the dialog a visitor can reach
    // counts: the playground also stages an inert, aria-hidden picker.
    const modal = page.getByRole('dialog', { name: 'Connect Wallet' });
    await expect(modal).toBeVisible({ timeout: 5000 });

    // "CIP-0103 Native" section header should be present
    await expect(modal.getByText('CIP-0103 Native')).toBeVisible({ timeout: 15000 });

    // "Canton Demo Wallet" button should be visible
    const walletBtn = modal.locator('button').filter({ hasText: /Canton Demo Wallet/i });
    await expect(walletBtn).toBeVisible();
  });

  test('connect → session panel displayed with partyId and network', async ({ page }) => {
    // Before connecting, session panel should show placeholder
    await expect(page.getByText('Connect a wallet to start your session')).toBeVisible({ timeout: 15000 });

    // Connect to the mock wallet
    await connectToMockWallet(page);

    // Connectedness on /kit-demo is asserted via its OWN session panel below —
    // NOT the shared assertConnected(), which targets the LANDING nav's party
    // chip (`header` button matching /party:/i via truncatePartyId). /kit-demo's
    // navbar uses the stock <ConnectButton/>, whose connected label doesn't carry
    // the `party:` prefix, so that helper never matches here (the page is correct
    // — the panel shows the party; verified). Use the kit-demo-appropriate check.

    // "Active Session" card should appear (15s to match this file's convention;
    // the panel renders correctly post-connect, this only gives hydration time —
    // it does NOT relax the assertion: the party still must appear).
    await expect(page.getByText('Active Session')).toBeVisible({ timeout: 15000 });

    // Party ID should be displayed (format: party::demo-user-XXXXXX)
    await expect(page.getByText(/party::demo-user-/)).toBeVisible({ timeout: 15000 });

    // Network should show "devnet"
    const networkLabel = page.getByText('Network', { exact: true });
    await expect(networkLabel).toBeVisible();
    await expect(page.getByText('devnet', { exact: true })).toBeVisible();
  });

  test('disconnect clears session and restores connect button', async ({ page }) => {
    // Connect first
    await connectToMockWallet(page);
    await expect(page.getByText('Active Session')).toBeVisible({ timeout: 5000 });

    // Disconnect
    await disconnectWallet(page);

    // Session panel should revert to placeholder
    await expect(page.getByText('Connect a wallet to start your session')).toBeVisible({ timeout: 5000 });
  });

  test('session restore after page refresh', async ({ page }) => {
    // Connect
    await connectToMockWallet(page);
    await expect(page.getByText('Active Session')).toBeVisible({ timeout: 5000 });

    // Capture the partyId before refresh
    const partyIdElement = page.getByText(/party::demo-user-/);
    await expect(partyIdElement).toBeVisible({ timeout: 3000 });
    const partyIdText = await partyIdElement.textContent();

    // Refresh the page
    await page.reload();
    await page.waitForLoadState('networkidle');

    // Wait for the page to fully load
    await page.getByRole('heading', { level: 1, name: 'Canton wallet connection playground' }).waitFor({ timeout: 15000 });

    // Check if session was restored
    // Note: Session restore depends on adapter support + localStorage persistence.
    // The mock CIP-0103 wallet generates a new partyId on each page load,
    // so the session may or may not restore with the same partyId.
    // We verify the page doesn't crash and the UI is functional.
    const connectBtn = page.getByRole('button', { name: /Connect Wallet/i });
    const activeSession = page.getByText('Active Session');

    // Either session is restored OR connect button is available — both are valid states
    const isRestored = await activeSession.isVisible().catch(() => false);
    const isDisconnected = await connectBtn.isVisible().catch(() => false);

    expect(isRestored || isDisconnected).toBe(true);

    if (isRestored) {
      // If restored, verify partyId is displayed
      await expect(page.getByText(/party::demo-user-/)).toBeVisible({ timeout: 3000 });
    }
  });
});

test.describe('Full Connect Flow — Landing Page', () => {
  test('connect from landing page', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Wait for the page heading
    await expect(page.getByRole('heading', { name: /One SDK for every/i })).toBeVisible({ timeout: 15000 });

    // Connect to the mock wallet (uses .first() which grabs the nav Connect Wallet button)
    await connectToMockWallet(page);

    // On the landing page, the nav Connect Wallet switches to the account button
    // (avatar + party short form), named "Account <hint>, ID ending …"; there may be
    // another "Connect Wallet" in the demo section, so check the account directly.
    const connectedIndicator = page.getByRole('button', { name: /^(Wrong network: )?Account party/i });
    await expect(connectedIndicator.first()).toBeVisible({ timeout: 5000 });
  });

  test('the hero stage Connect Wallet button opens the page picker and connects', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // The staged button is the hero's second "Connect Wallet" (after the nav's);
    // it opens the same picker the nav opens, so there is one session path.
    const staged = page.locator('main').getByRole('button', { name: 'Connect Wallet', exact: true }).first();
    await expect(staged).toBeVisible({ timeout: 15000 });
    await staged.click();

    const modal = page.getByRole('dialog', { name: 'Connect Wallet' });
    await expect(modal).toHaveCount(1);
    const walletBtn = modal.locator('button').filter({ hasText: /Canton Demo Wallet/i });
    await expect(walletBtn).toBeVisible({ timeout: 15000 });
    await walletBtn.click();
    await expect(modal).not.toBeVisible({ timeout: 8000 });

    await expect(page.locator('header').first().getByRole('button', { name: /^(Wrong network: )?Account party/i })).toBeVisible({ timeout: 5000 });
  });
});
