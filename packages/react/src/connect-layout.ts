import type { WalletConnectSetup, WalletConnectSetupIssue as CoreWalletConnectSetupIssue } from '@partylayer/core';

/**
 * The connect UI's layout choice and the development-only WalletConnect setup
 * notice. Small and dependency-free: it is part of the initial bundle.
 */

/**
 * How the connect UI is laid out.
 *
 * - `'compact'` (default): one column, about 380px wide, with large wallet cards
 *   and a height that morphs between views. A bottom sheet on phones.
 * - `'wide'`: two panes on desktop, the grouped wallet list beside a contextual
 *   pane (an explainer, the QR code, the connecting and error states). One pane
 *   in a bottom sheet on phones.
 */
export type ConnectLayout = 'wide' | 'compact';

/** The layout used when neither the component nor PartyLayerKit sets one. */
export const DEFAULT_CONNECT_LAYOUT: ConnectLayout = 'compact';

/** Class names for a layout. Any other value keeps the base look (no layout class). */
export function layoutClass(layout: string | undefined): string {
  return layout === 'wide' || layout === 'compact' ? `pl-l-${layout}` : 'pl-l-base';
}

/** Why WalletConnect cannot be offered: core's `WalletConnectSetupIssue`. */
export type WalletConnectSetupIssue = CoreWalletConnectSetupIssue;

/** The result of core's `getWalletConnectSetup()`, as the modal takes it. */
export type WalletConnectSetupStatus = WalletConnectSetup;

/**
 * True only in a development build. Bundlers replace `process.env.NODE_ENV`
 * with a literal, so this is `false` in production bundles, and `false` under
 * `NODE_ENV=test` so app snapshot tests never see the notice.
 */
export function isDevelopmentBuild(): boolean {
  try {
    return process.env.NODE_ENV === 'development';
  } catch {
    return false;
  }
}
