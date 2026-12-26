#!/usr/bin/env node
/**
 * create-partylayer-app — scaffold a PartyLayer dApp.
 *
 *   npm create partylayer-app@latest
 *   pnpm create partylayer-app
 *   yarn create partylayer-app
 *
 * Flags (skip the matching prompt; pass all for a non-interactive run):
 *   <dir>              target directory (positional)
 *   --template, -t     template id (e.g. react-vite)
 *   --pm               npm | pnpm | yarn
 *   --no-install       skip dependency install
 *   --no-git           skip git init
 *   --walletconnect-project-id <id>
 *                      WalletConnect (Reown) project id, written to the
 *                      template's git-ignored env file (optional)
 *   --help, -h         show this help
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as p from '@clack/prompts';
import mri from 'mri';
import pc from 'picocolors';
import { runPrompts, type PackageManager } from './prompts.js';
import { scaffold } from './scaffold.js';
import { getTemplate, isTemplateId, TEMPLATES } from './templates.js';
import { checkProjectIdInput, enableWalletConnectNote, REOWN_DASHBOARD_URL, removeWalletConnect, writeProjectIdEnv } from './walletconnect.js';

const HELP = `${pc.bold('create-partylayer-app')} — scaffold a PartyLayer dApp

${pc.bold('Usage')}
  npm create partylayer-app@latest [dir] [options]
  npx create-partylayer-app@latest --doctor [dir] [--json]

${pc.bold('Options')}
  -t, --template <id>   ${TEMPLATES.map((t) => t.id).join(', ')}
      --pm <manager>    npm | pnpm | yarn
      --no-install      skip dependency install
      --no-git          skip git init
      --walletconnect-project-id <id>
                        enable WalletConnect with your project id
                        (free at ${REOWN_DASHBOARD_URL}; optional)
      --doctor          diagnose an existing app without changing it
      --json            machine-readable doctor report (requires --doctor)
  -h, --help            show this help
`;

async function main(): Promise<void> {
  const argv = mri(process.argv.slice(2), {
    boolean: ['install', 'git', 'help', 'doctor', 'json'],
    // A string, so an all-digit id is never parsed as a number.
    string: ['walletconnect-project-id'],
    default: { install: true, git: true, help: false },
    alias: { t: 'template', h: 'help' },
  });

  if (argv.help) {
    console.log(HELP);
    return;
  }

  if (argv.doctor || argv.json) {
    const allowed = new Set(['_', 'doctor', 'json', 'install', 'git', 'help', 'h']);
    const raw = process.argv.slice(2);
    if (!argv.doctor || argv._.length > 1 || Object.keys(argv).some(key => !allowed.has(key)) ||
        raw.some(arg => ['--install', '--no-install', '--git', '--no-git'].includes(arg))) {
      console.error('Usage: npx create-partylayer-app@latest --doctor [dir] [--json]. Do not combine diagnostic and scaffold options.');
      process.exitCode = 2;
      return;
    }
    const { runDoctor } = await import('./doctor.js');
    const report = runDoctor(resolve(process.cwd(), String(argv._[0] ?? '.')));
    if (argv.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`PartyLayer doctor ${report.toolVersion} — offline installation checks`);
      for (const check of report.checks) {
        console.log(`[${check.severity.toUpperCase()}] ${check.message}`);
        if (check.remediation) console.log(`  ${check.remediation}`);
      }
      console.log(`${report.summary.errors} error(s), ${report.summary.warnings} warning(s). Wallet login, configuration, signing and ledger execution require separate runtime tests.`);
    }
    process.exitCode = report.summary.errors ? 1 : 0;
    return;
  }

  p.intro(pc.bgYellow(pc.black(' create-partylayer-app ')));

  const flagTemplate = typeof argv.template === 'string' ? argv.template : undefined;
  if (flagTemplate && !isTemplateId(flagTemplate)) {
    p.cancel(`Unknown template "${flagTemplate}". Available: ${TEMPLATES.map((t) => t.id).join(', ')}`);
    process.exit(1);
  }
  const flagPm = typeof argv.pm === 'string' ? (argv.pm as PackageManager) : undefined;
  if (flagPm && !['npm', 'pnpm', 'yarn'].includes(flagPm)) {
    p.cancel(`Unknown package manager "${flagPm}". Use npm, pnpm, or yarn.`);
    process.exit(1);
  }

  const flagProjectId = argv['walletconnect-project-id'] as string | string[] | undefined;
  let walletConnectProjectId: string | undefined;
  if (flagProjectId !== undefined) {
    const checked = checkProjectIdInput(Array.isArray(flagProjectId) ? flagProjectId[flagProjectId.length - 1] : flagProjectId);
    if (!checked.ok) {
      p.cancel(`--walletconnect-project-id: ${checked.error}`);
      process.exit(1);
    }
    // An explicit empty value means "not now" and suppresses the prompt.
    walletConnectProjectId = checked.projectId ?? '';
  }

  const opts = await runPrompts({
    projectDir: typeof argv._[0] === 'string' ? argv._[0] : undefined,
    template: flagTemplate,
    pm: flagPm,
    install: argv.install,
    git: argv.git,
    walletConnectProjectId,
  });
  const walletConnectEnv = getTemplate(opts.template).walletConnect;

  const targetDir = resolve(process.cwd(), opts.projectDir);
  if (existsSync(targetDir) && readdirSync(targetDir).length > 0) {
    p.cancel(`Target directory "${opts.projectDir}" already exists and is not empty.`);
    process.exit(1);
  }

  const templatesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'templates');
  const templateDir = join(templatesRoot, opts.template);

  const s = p.spinner();
  s.start(`Scaffolding ${pc.cyan(opts.projectName)} (${opts.template})`);
  await scaffold(templateDir, targetDir, { PROJECT_NAME: opts.projectName });
  if (opts.walletConnectProjectId) {
    await writeProjectIdEnv(targetDir, walletConnectEnv, opts.walletConnectProjectId);
  } else {
    await removeWalletConnect(targetDir, walletConnectEnv);
  }
  s.stop(`Created ${pc.cyan(opts.projectDir)}`);

  if (opts.git) {
    const git = spawnSync('git', ['init', '-q'], { cwd: targetDir, stdio: 'ignore' });
    if (git.status === 0) {
      spawnSync('git', ['add', '-A'], { cwd: targetDir, stdio: 'ignore' });
      spawnSync('git', ['commit', '-q', '-m', 'Initial commit from create-partylayer-app'], {
        cwd: targetDir,
        stdio: 'ignore',
      });
    }
  }

  if (opts.install) {
    const inst = p.spinner();
    inst.start(`Installing dependencies with ${opts.pm}`);
    const res = spawnSync(opts.pm, ['install'], { cwd: targetDir, stdio: 'inherit' });
    if (res.status === 0) {
      inst.stop('Dependencies installed');
    } else {
      inst.stop(pc.yellow('Dependency installation failed. Your project files have been kept.'));
      if (res.error) p.log.error(`Could not start ${opts.pm}: ${res.error.message}`);
      p.note([
        `cd ${opts.projectDir}`,
        `${opts.pm} install`,
        `${opts.pm} run dev`,
      ].join('\n'), 'Recover installation');
      p.outro('Project created, but setup is incomplete. Resolve the install error before starting the app.');
      process.exitCode = res.status !== null && res.status > 0 ? res.status : 1;
      return;
    }
  }

  const steps = [
    `cd ${opts.projectDir}`,
    ...(opts.install ? [] : [`${opts.pm} install`]),
    `${opts.pm} run dev`,
  ];
  p.note(steps.join('\n'), 'Next steps');
  if (opts.walletConnectProjectId) {
    p.note([
      `Project id saved to ${walletConnectEnv.file} as ${walletConnectEnv.variable} (git-ignored).`,
      `Before deploying, add your site's domain to the project's allowed domains at ${REOWN_DASHBOARD_URL}.`,
    ].join('\n'), 'WalletConnect enabled');
  } else {
    p.note(enableWalletConnectNote(walletConnectEnv), 'Enable WalletConnect (optional, 1 minute)');
  }
  p.outro(`${pc.green('Done.')} Open the app and click Connect Wallet.`);
}

main().catch((err) => {
  p.cancel(String(err instanceof Error ? err.message : err));
  process.exit(1);
});
