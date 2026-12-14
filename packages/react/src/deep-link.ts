/**
 * Deep-link helpers for the connect modal's QR view.
 *
 * Only two kinds of link ever reach the QR view, and only those may be copied
 * or opened: a WalletConnect pairing URI (`wc:`, at most 8 KiB, delivered by the
 * adapter's `onDisplayUri`) and Console's own wallet-connect page on its https
 * host (scraped from Console's SDK and checked against a host and path
 * allowlist). Nothing else from a vendor's DOM is ever copied.
 */

const CONSOLE_HOSTS = ['consolewallet.io', 'www.consolewallet.io'];

/** True for a link the modal may copy or open: a bounded `wc:` URI or Console's https connect page. */
export function copyableDeepLink(uri: string | null | undefined): uri is string {
  if (!uri) return false;
  if (uri.startsWith('wc:')) return uri.length <= 8192;
  try {
    const url = new URL(uri);
    return url.protocol === 'https:' && CONSOLE_HOSTS.includes(url.hostname) &&
      !url.username && !url.password && url.pathname.replace(/\/$/, '') === '/wallet-connect';
  } catch {
    return false;
  }
}

/**
 * Where a deep link opens. A custom scheme (`wc:`) navigates the same tab: on
 * iOS a new tab for a custom scheme is left empty after the app opens. An https
 * universal link opens a new tab so this page survives.
 */
export function deepLinkTarget(uri: string): '_self' | '_blank' {
  return /^https?:/i.test(uri) ? '_blank' : '_self';
}

/**
 * Open a custom-scheme link in the current browsing context: the top window when
 * it is same-origin (an app embedded in its own frame), otherwise a new context,
 * since a cross-origin top window cannot be navigated from here.
 */
export function openSameTab(uri: string): void {
  try {
    const top = window.top;
    if (top && top !== window) {
      void top.location.href; // throws when cross-origin
      top.location.assign(uri);
    } else {
      window.location.assign(uri);
    }
  } catch {
    window.open(uri, '_blank', 'noopener,noreferrer');
  }
}
