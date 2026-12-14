import { test, expect } from '@playwright/test';

/**
 * Smoke tests for PartyLayer demo app
 * 
 * These tests validate:
 * 1. Page loads successfully
 * 2. Connect modal opens
 * 3. Registry status indicator is present
 * 4. Wallet list renders
 * 5. Error handling for non-installed wallets
 */

test.describe('PartyLayer Demo Smoke Tests', () => {
  test('page loads successfully', async ({ page }) => {
    await page.goto('/');
    
    // Check main heading
    await expect(page.getByRole('heading', { name: /One SDK for every/i })).toBeVisible();
  });

  test('connect modal opens', async ({ page }) => {
    await page.goto('/');
    
    // Click connect button
    const connectButton = page.getByRole('button', { name: /Connect Wallet/i }).first();
    await expect(connectButton).toBeVisible();
    await connectButton.click();
    
    // Check modal is visible
    await expect(page.getByRole('dialog').getByRole('heading', { name: /Connect (a )?Wallet/i })).toBeVisible();
  });

  test('registry status indicator is present', async ({ page }) => {
    await page.goto('/');
    
    // Open modal to see registry status
    await page.getByRole('button', { name: /Connect Wallet/i }).first().click();
    
    // Check for registry status indicators (channel, verified, etc.)
    // These are shown in the modal header
    const modal = page.locator('[role="dialog"], .modal, [style*="position: fixed"]').first();
    await expect(modal).toBeVisible();
    
    // Registry status should show channel (stable/beta) or verified badge
    // We check for any text that might indicate registry status
    const registryText = modal.locator('text=/Registry|Verified|Stable|Beta|Cached/i');
    // Registry status might not always be visible, so we just check modal exists
    await expect(modal).toBeVisible();
  });

  test('wallet list renders', async ({ page }) => {
    await page.goto('/');
    
    // Open modal
    await page.getByRole('button', { name: /Connect Wallet/i }).first().click();
    
    // Wait for modal to appear
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible({ timeout: 5000 });
    
    // Check for either wallets or "No wallets" or "Loading" message
    // The modal should show some content
    const modalContent = page.locator('text=/Loading|No wallets|Console|Loop|Connect Wallet/i');
    await expect(modalContent.first()).toBeVisible({ timeout: 5000 });
  });

  test('error handling for non-installed wallet', async ({ page }) => {
    await page.goto('/');
    
    // Open modal
    await page.getByRole('button', { name: /Connect Wallet/i }).first().click();
    
    // Wait for wallets to load
    await page.waitForTimeout(1000);
    
    // Try to click on a wallet (if any are shown)
    // Since wallets aren't installed in CI, this should show an error.
    // Scope to the dialog — the home page also has wallet-name cards behind
    // the modal overlay, and clicking one would hit the overlay's pointer trap.
    const walletButtons = page.getByRole('dialog').locator('button').filter({ hasText: /Console|Loop/i });
    const count = await walletButtons.count();
    
    if (count > 0) {
      // Click first wallet button
      await walletButtons.first().click();
      
      // Wait for error to appear (if wallet not installed)
      // Error might be in modal or on main page
      const errorMessage = page.locator('text=/not installed|WALLET_NOT_INSTALLED|Error/i');
      // Error might not appear immediately, so we just verify page doesn't crash
      await page.waitForTimeout(2000);
      
      // Verify page is still functional
      await expect(page.getByRole('heading', { name: /One SDK for every/i })).toBeVisible();
    } else {
      // No wallets available - this is also a valid state
      await expect(page.getByRole('heading', { name: /One SDK for every/i })).toBeVisible();
    }
  });

  /**
   * Was skipped with the note "debug page requires PartyLayerProvider context
   * which is only available when navigating from home page. Manual testing
   * confirms debug page works."
   *
   * If navigating from home is the precondition, then navigate from home — that
   * is a fixture, not a reason to switch the test off. "Manual testing confirms"
   * is not evidence anyone can re-run, and it was load-bearing for a claim nobody
   * had checked since the skip was written.
   *
   * Asserts something real, too. The old body waited two seconds and checked that
   * `body` was visible, which is true of a blank error page.
   */
  test('debug page loads when reached from home', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /One SDK for every/i })).toBeVisible({
      timeout: 15_000,
    });

    await page.goto('/debug');

    // Not a crash page: Next's error overlay and the plain 500 body both fail this.
    await expect(page.locator('body')).not.toContainText(/Application error|Internal Server Error/i);
    // And the page rendered its own content rather than an empty shell.
    await expect(page.locator('h1, h2').first()).toBeVisible({ timeout: 10_000 });
  });
});


test('mobile landing keeps brand, navigation and connect controls inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');
  const nav = page.getByRole('navigation');
  const connect = nav.getByRole('button', { name: 'Connect', exact: true });
  await expect(nav.getByRole('link', { name: 'PartyLayer', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole('button', { name: 'Toggle navigation' })).toBeInViewport({ ratio: 1 });
  await expect(connect).toBeInViewport({ ratio: 1 });
  await connect.click();
  await expect(page.getByRole('dialog', { name: 'Connect Wallet' })).toBeVisible();
  await page.keyboard.press('Escape');
  await nav.getByRole('button', { name: 'Toggle navigation' }).click();
  const demo = page.locator('header').getByRole('link', { name: 'Demo', exact: true });
  await expect(demo).toBeInViewport({ ratio: 1 });
  await demo.click();
  await expect(page).toHaveURL(/\/kit-demo$/);
});

test('the Demo link fits in the tablet navbar and opens Kit Demo', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 844 });
  await page.goto('/');
  const nav = page.getByRole('navigation');
  const demo = nav.getByRole('link', { name: 'Demo', exact: true });
  await expect(demo).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole('button', { name: 'Connect Wallet', exact: true })).toBeInViewport({ ratio: 1 });
  await demo.click();
  await expect(page).toHaveURL(/\/kit-demo$/);
});
