/**
 * Optional WalletConnect setup at scaffold time.
 *
 * WalletConnect needs the app's own project id (PartyLayer never ships a shared
 * one: the relay meters usage and checks origins per project). The CLI takes it
 * from `--walletconnect-project-id` or an optional prompt and writes it to the
 * template's git-ignored env file. Every template also ships `.env.example`.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WalletConnectEnv } from './templates.js';

export const REOWN_DASHBOARD_URL = 'https://dashboard.reown.com';

// Example text that should never reach a generated app (mirrors @partylayer/core).
const PLACEHOLDER =
  /^(?:<[^>]*>|\{\{[^}]*\}\}|\$\{[^}]*\}|\[[^\]]*\]|(?:(?:your|my)[-_ ]?)?(?:wallet[-_ ]?connect[-_ ]?|wc[-_ ]?|reown[-_ ]?)?project[-_ ]?id(?:[-_ ]?here)?|replace[-_ ]?me|change[-_ ]?me|placeholder|todo|x{3,}|0+|undefined|null)$/i;

/** Characters a Reown project id can contain; anything else could break the env file. */
const SAFE = /^[A-Za-z0-9_-]{1,128}$/;

export type ProjectIdInput = { ok: true; projectId: string | undefined } | { ok: false; error: string };

/**
 * Validate a project id typed at the prompt or passed as a flag. Empty means
 * "skip WalletConnect for now"; placeholders and unsafe characters are refused.
 */
export function checkProjectIdInput(raw: unknown): ProjectIdInput {
  const value = typeof raw === 'string' ? raw.trim() : raw === undefined || raw === true ? '' : String(raw).trim();
  if (value === '') return { ok: true, projectId: undefined };
  if (PLACEHOLDER.test(value)) {
    return { ok: false, error: `"${value}" is a placeholder, not a project id. Create one at ${REOWN_DASHBOARD_URL}, or leave it empty to set it up later.` };
  }
  if (!SAFE.test(value)) {
    return { ok: false, error: `"${value}" is not a WalletConnect project id: use the Project ID from ${REOWN_DASHBOARD_URL} (letters, digits, "-" and "_").` };
  }
  return { ok: true, projectId: value };
}

/** Write the project id to the template's git-ignored env file. */
export async function writeProjectIdEnv(targetDir: string, env: WalletConnectEnv, projectId: string): Promise<string> {
  const path = join(targetDir, env.file);
  await writeFile(path, `# WalletConnect project id (${REOWN_DASHBOARD_URL}). Not committed: ${env.file} is git-ignored.\n${env.variable}=${projectId}\n`);
  return path;
}

/** The package an app installs only when it offers WalletConnect. */
export const WALLETCONNECT_PACKAGE = '@partylayer/adapter-walletconnect';

/**
 * Scaffold without WalletConnect. Its support is a separate package with its own
 * license, so an app that did not ask for it gets neither the dependency nor the
 * import: the module that enables it is replaced by one that exports nothing.
 */
export async function removeWalletConnect(targetDir: string, env: WalletConnectEnv): Promise<void> {
  const manifestPath = join(targetDir, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { dependencies?: Record<string, string> };
  delete manifest.dependencies?.[WALLETCONNECT_PACKAGE];
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const off = env.variable.startsWith('NUXT_')
    ? 'export function walletConnectOption(_projectId: string) {\n  return undefined;\n}\n'
    : 'export const walletConnect = undefined;\n';
  await writeFile(join(targetDir, env.module), `// WalletConnect is off. "Enable WalletConnect" in README.md shows how to turn it on.\n${off}`);
}

/** The "Enable WalletConnect" next step for a scaffold without a project id. */
export function enableWalletConnectNote(env: WalletConnectEnv): string {
  return [
    `1. Create a free project at ${REOWN_DASHBOARD_URL} and copy its Project ID.`,
    `2. Put it in ${env.file}:  ${env.variable}=<project id>`,
    '   (.env.example lists it; scaffolding with --walletconnect-project-id <id> does all of this)',
    `3. Install ${WALLETCONNECT_PACKAGE} and update ${env.module} as README.md shows.`,
    '4. Restart the dev server. WalletConnect appears in Connect Wallet.',
  ].join('\n');
}
