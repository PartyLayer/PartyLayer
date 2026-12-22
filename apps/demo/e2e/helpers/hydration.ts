import type { Page } from '@playwright/test';

/**
 * Wait until the app router has hydrated the page. Server-rendered controls
 * are visible before that but have no handlers yet, so a keyboard action on
 * them right after goto can be lost. The app router marks its own history
 * entry (__NA) when it hydrates.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForLoadState('load');
  await page.waitForFunction(() => (window.history.state as { __NA?: boolean } | null)?.__NA === true);
}
