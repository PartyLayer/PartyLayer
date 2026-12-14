/**
 * WalletConnect setup check.
 *
 * WalletConnect needs a project id that belongs to the application: the relay
 * meters usage and checks the page origin against an allowlist per project.
 * PartyLayer therefore never ships a shared default id. This module tells an
 * application whether the id it passed can work, and if not, what to do.
 */

/** Where a WalletConnect (Reown) project id is created and its allowed origins are listed. */
export const WALLETCONNECT_SETUP_URL = 'https://dashboard.reown.com';

/** The PartyLayer guide for enabling WalletConnect. */
export const WALLETCONNECT_SETUP_DOCS_URL = 'https://partylayer.xyz/docs/quick-start#enable-walletconnect';

/**
 * Why WalletConnect cannot be offered:
 * - `not-configured`: no `walletConnect` option, or no `projectId` in it.
 * - `empty-project-id`: the id is empty or whitespace, usually an unset environment variable.
 * - `placeholder-project-id`: the id is example text such as `YOUR_PROJECT_ID`.
 */
export type WalletConnectSetupIssue = 'not-configured' | 'empty-project-id' | 'placeholder-project-id';

/** The result of {@link getWalletConnectSetup}. */
export type WalletConnectSetup =
  | { status: 'ready'; projectId: string }
  | {
      status: 'needs-setup';
      issue: WalletConnectSetupIssue;
      /** One sentence for a developer: what is wrong and how to fix it. */
      message: string;
      /** {@link WALLETCONNECT_SETUP_URL}. */
      setupUrl: string;
    };

// Example text that docs, templates and environment mistakes leave behind.
// `undefined` and `null` come from interpolating an unset variable into a string.
// A literal, so bundlers can drop it from apps that never check an id.
const PLACEHOLDER =
  /^(?:<[^>]*>|\{\{[^}]*\}\}|\$\{[^}]*\}|\[[^\]]*\]|(?:(?:your|my)[-_ ]?)?(?:wallet[-_ ]?connect[-_ ]?|wc[-_ ]?|reown[-_ ]?)?project[-_ ]?id(?:[-_ ]?here)?|replace[-_ ]?me|change[-_ ]?me|placeholder|todo|x{3,}|0+|undefined|null)$/i;

const ENABLE =
  `Create a free project id at ${WALLETCONNECT_SETUP_URL}, add your site's domain to its allowed domains, ` +
  `and pass walletConnect: { projectId } (e.g. from NEXT_PUBLIC_ or VITE_WALLETCONNECT_PROJECT_ID). ` +
  `Guide: ${WALLETCONNECT_SETUP_DOCS_URL}`;

function needsSetup(issue: WalletConnectSetupIssue, problem: string): WalletConnectSetup {
  return { status: 'needs-setup', issue, message: `${problem} ${ENABLE}`, setupUrl: WALLETCONNECT_SETUP_URL };
}

/**
 * Check a `walletConnect` option before using it. Returns `ready` with the
 * trimmed id, or `needs-setup` with a typed issue and an actionable message.
 * WalletConnect is not offered unless this returns `ready`.
 *
 * Only obviously unusable ids are rejected; the relay is the authority on
 * whether a well-formed id exists and allows the page origin.
 */
export function getWalletConnectSetup(config?: { projectId?: unknown } | null): WalletConnectSetup {
  const raw = config?.projectId;
  if (raw === undefined || raw === null) {
    return needsSetup('not-configured', 'WalletConnect is off: no project id is configured.');
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return needsSetup('empty-project-id',
      'WalletConnect is off: walletConnect.projectId is empty (is its environment variable unset?).');
  }
  const projectId = raw.trim();
  if (PLACEHOLDER.test(projectId)) {
    return needsSetup('placeholder-project-id',
      `WalletConnect is off: walletConnect.projectId "${projectId}" is a placeholder.`);
  }
  return { status: 'ready', projectId };
}

/**
 * Thrown where a WalletConnect project id is required and the one given cannot
 * work. `issue` says why; `message` says how to fix it.
 */
export class WalletConnectSetupError extends Error {
  readonly issue: WalletConnectSetupIssue;
  readonly setupUrl: string;

  constructor(setup: Extract<WalletConnectSetup, { status: 'needs-setup' }>) {
    super(setup.message);
    this.name = 'WalletConnectSetupError';
    this.issue = setup.issue;
    this.setupUrl = setup.setupUrl;
  }
}
