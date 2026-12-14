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

/** Why WalletConnect cannot be offered (same values as `@partylayer/core`'s `getWalletConnectSetup`). */
export type WalletConnectSetupIssue = 'not-configured' | 'empty-project-id' | 'placeholder-project-id';

/**
 * The result of a WalletConnect setup check: the shape `getWalletConnectSetup()`
 * returns in `@partylayer/core`.
 */
export type WalletConnectSetupStatus =
  | { status: 'ready'; projectId: string }
  | { status: 'needs-setup'; issue: WalletConnectSetupIssue; message: string; setupUrl: string };

/** Where a WalletConnect (Reown) project id is created. */
export const WALLETCONNECT_SETUP_URL = 'https://dashboard.reown.com';
/** The PartyLayer guide for enabling WalletConnect. */
export const WALLETCONNECT_SETUP_DOCS_URL = 'https://partylayer.xyz/docs/quick-start#enable-walletconnect';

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

// The same rule as core's check (kept local until that check is on this
// package's dependency line; it then replaces this function unchanged).
const PLACEHOLDER =
  /^(?:<[^>]*>|\{\{[^}]*\}\}|\$\{[^}]*\}|\[[^\]]*\]|(?:(?:your|my)[-_ ]?)?(?:wallet[-_ ]?connect[-_ ]?|wc[-_ ]?|reown[-_ ]?)?project[-_ ]?id(?:[-_ ]?here)?|replace[-_ ]?me|change[-_ ]?me|placeholder|todo|x{3,}|0+|undefined|null)$/i;

/** Check a `walletConnect` option the way core's `getWalletConnectSetup` does. */
export function checkWalletConnectSetup(config?: { projectId?: unknown } | null): WalletConnectSetupStatus {
  const raw = config?.projectId;
  const off = (issue: WalletConnectSetupIssue, problem: string): WalletConnectSetupStatus => ({
    status: 'needs-setup',
    issue,
    message: `WalletConnect is off: ${problem} Create a free project id at ${WALLETCONNECT_SETUP_URL}, add your site's domain to its allowed domains, and pass walletConnect: { projectId }. Guide: ${WALLETCONNECT_SETUP_DOCS_URL}`,
    setupUrl: WALLETCONNECT_SETUP_URL,
  });
  if (raw === undefined || raw === null) return off('not-configured', 'no project id is configured.');
  if (typeof raw !== 'string' || raw.trim() === '') return off('empty-project-id', 'walletConnect.projectId is empty (is its environment variable unset?).');
  const projectId = raw.trim();
  if (PLACEHOLDER.test(projectId)) return off('placeholder-project-id', `walletConnect.projectId "${projectId}" is a placeholder.`);
  return { status: 'ready', projectId };
}
