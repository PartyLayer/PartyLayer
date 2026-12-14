/**
 * The one development-only console message the SDK prints by itself.
 *
 * The client is otherwise silent unless the application configures a logger
 * (see logging.ts). WalletConnect is the exception because its failure mode is
 * invisible: without a project id the row simply never appears, and a developer
 * cannot tell a missing setting from a broken wallet. So a development build says,
 * once, what is missing and how to fix it. Production builds never print it.
 * Internal: not re-exported from the package entry.
 */
import type { WalletConnectSetup } from '@partylayer/core';

let warned = false;

/**
 * True only in a development build. Bundlers (Vite, Next.js, webpack) replace
 * `process.env.NODE_ENV` with a literal, so this is `false` in production
 * bundles; without a bundler and without `process` it is `false` too.
 */
export function isDevelopmentBuild(): boolean {
  try {
    return process.env.NODE_ENV === 'development';
  } catch {
    return false;
  }
}

/** Print the WalletConnect setup hint once per page, in development builds only. */
export function warnWalletConnectSetupOnce(setup: WalletConnectSetup): void {
  if (setup.status === 'ready' || warned || !isDevelopmentBuild()) return;
  warned = true;
  console.warn(`[PartyLayer] ${setup.message}`);
}

/** Test hook: forget that the warning was printed. */
export function resetWalletConnectSetupWarning(): void {
  warned = false;
}
