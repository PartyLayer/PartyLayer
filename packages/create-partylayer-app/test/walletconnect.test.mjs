import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const ID = '0123456789abcdef0123456789abcdef';

/** True when the text links to the Reown dashboard: parsed origins, not substring matching. */
function linksToReownDashboard(text) {
  return (text.match(/https?:\/\/[^\s)\]"'<>`\u001b]+/g) ?? []).some((link) => {
    try { return new URL(link.replace(/[.,;:!?]+$/, '')).origin === 'https://dashboard.reown.com'; } catch { return false; }
  });
}

// Each template reads the id from its framework's public variable, in the file
// that framework loads in development.
const TEMPLATES = {
  'react-vite': { variable: 'VITE_WALLETCONNECT_PROJECT_ID', file: '.env.local', wired: 'src/walletconnect.ts', module: 'src/walletconnect.ts' },
  'react-tokenization': { variable: 'VITE_WALLETCONNECT_PROJECT_ID', file: '.env.local', wired: 'src/walletconnect.ts', module: 'src/walletconnect.ts' },
  'react-dvp': { variable: 'VITE_WALLETCONNECT_PROJECT_ID', file: '.env.local', wired: 'src/walletconnect.ts', module: 'src/walletconnect.ts' },
  vanilla: { variable: 'VITE_WALLETCONNECT_PROJECT_ID', file: '.env.local', wired: 'src/walletconnect.ts', module: 'src/walletconnect.ts' },
  'next-ssr': { variable: 'NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', file: '.env.local', wired: 'lib/walletconnect.ts', module: 'lib/walletconnect.ts' },
  'vue-nuxt-pinia': { variable: 'NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID', file: '.env', wired: 'nuxt.config.ts', module: 'lib/walletconnect.ts' },
};

/** Run the shipped CLI non-interactively (no TTY, every scaffold flag given). */
function scaffold(template, extra = [], { git = false } = {}) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'partylayer-wc-')));
  const result = spawnSync(process.execPath, [
    cli, 'my-app', '--template', template, '--pm', 'npm', '--no-install', ...(git ? [] : ['--no-git']), ...extra,
  ], {
    cwd: directory, encoding: 'utf8', timeout: 20_000, input: '',
    env: { ...process.env, NO_COLOR: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
  });
  assert.ifError(result.error);
  const project = join(directory, 'my-app');
  const read = (file) => readFileSync(join(project, file), 'utf8');
  return { result, output: result.stdout + result.stderr, project, read, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

for (const [template, { variable, file, wired, module }] of Object.entries(TEMPLATES)) {
  test(`${template}: --walletconnect-project-id writes ${variable} to ${file}; .env.example and README document it`, (t) => {
    const run = scaffold(template, ['--walletconnect-project-id', ID]);
    t.after(run.cleanup);
    assert.equal(run.result.status, 0, run.output);
    assert.match(run.read(file), new RegExp(`^${variable}=${ID}$`, 'm'));
    assert.match(run.read('.env.example'), new RegExp(`^${variable}=$`, 'm'));
    assert.ok(linksToReownDashboard(run.read('.env.example')));
    const source = run.read(wired);
    assert.ok(source.includes(variable === 'NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID' ? 'walletconnectProjectId' : variable),
      `${wired} must read the project id`);
    const readme = run.read('README.md');
    assert.match(readme, /## Enable WalletConnect \(1 minute\)/);
    assert.ok(readme.includes(variable) && linksToReownDashboard(readme));
    assert.match(run.output, /WalletConnect enabled/);
    assert.ok(JSON.parse(run.read('package.json')).dependencies['@partylayer/adapter-walletconnect']);
    assert.match(run.read(module), /from '@partylayer\/adapter-walletconnect'/);
  });

  test(`${template}: without the flag a non-interactive run never prompts and explains how to enable WalletConnect`, (t) => {
    const run = scaffold(template);
    t.after(run.cleanup);
    assert.equal(run.result.status, 0, run.output);
    assert.equal(existsSync(join(run.project, file)), false, 'no env file is written without an id');
    assert.ok(existsSync(join(run.project, '.env.example')));
    assert.match(run.output, /Enable WalletConnect/);
    assert.ok(run.output.includes(variable));
    assert.ok(linksToReownDashboard(run.output));
    assert.doesNotMatch(run.output, /WalletConnect project id\?/);
    assert.doesNotMatch(run.read('package.json'), /walletconnect/i, 'WalletConnect is not installed unless asked for');
    assert.doesNotMatch(run.read(module), /import/);
  });
}

test('Nuxt maps NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID onto runtimeConfig and the plugin reads it', (t) => {
  const run = scaffold('vue-nuxt-pinia');
  t.after(run.cleanup);
  assert.match(run.read('nuxt.config.ts'), /walletconnectProjectId: ''/);
  assert.match(run.read('plugins/partylayer.client.ts'), /useRuntimeConfig\(\)\.public\.walletconnectProjectId/);
});

for (const value of ['YOUR_PROJECT_ID', 'your-walletconnect-project-id', '<project-id>', 'abc def', 'id\nINJECTED=1']) {
  test(`refuses the unusable project id ${JSON.stringify(value)} before creating anything`, (t) => {
    const run = scaffold('react-vite', ['--walletconnect-project-id', value]);
    t.after(run.cleanup);
    assert.equal(run.result.status, 1);
    assert.match(run.output, /--walletconnect-project-id:/);
    assert.ok(linksToReownDashboard(run.output));
    assert.equal(existsSync(run.project), false);
  });
}

test('an explicit empty id skips WalletConnect without prompting', (t) => {
  const run = scaffold('react-vite', ['--walletconnect-project-id', '']);
  t.after(run.cleanup);
  assert.equal(run.result.status, 0, run.output);
  assert.equal(existsSync(join(run.project, '.env.local')), false);
  assert.match(run.output, /Enable WalletConnect/);
});

test('an all-digit project id is kept verbatim, not parsed as a number', (t) => {
  const digits = '12345678901234567890123456789012';
  const run = scaffold('react-vite', ['--walletconnect-project-id', digits]);
  t.after(run.cleanup);
  assert.match(run.read('.env.local'), new RegExp(`^VITE_WALLETCONNECT_PROJECT_ID=${digits}$`, 'm'));
});

test('the initial git commit includes .env.example but never the env file holding the id', (t) => {
  const run = scaffold('next-ssr', ['--walletconnect-project-id', ID], { git: true });
  t.after(run.cleanup);
  assert.equal(run.result.status, 0, run.output);
  const tracked = spawnSync('git', ['ls-files'], { cwd: run.project, encoding: 'utf8' }).stdout.split('\n');
  assert.ok(tracked.includes('.env.example'));
  assert.ok(!tracked.includes('.env.local'));
});

test('--help documents the flag and where to get an id', () => {
  const result = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.match(result.stdout, /--walletconnect-project-id <id>/);
  assert.ok(linksToReownDashboard(result.stdout));
});

test('the prompt validator skips on empty and explains every refusal', async () => {
  const { checkProjectIdInput } = await import('../dist/walletconnect.js');
  assert.deepEqual(checkProjectIdInput(''), { ok: true, projectId: undefined });
  assert.deepEqual(checkProjectIdInput(undefined), { ok: true, projectId: undefined });
  assert.deepEqual(checkProjectIdInput(`  ${ID} `), { ok: true, projectId: ID });
  for (const value of ['YOUR_PROJECT_ID', 'changeme', 'a"b']) {
    const checked = checkProjectIdInput(value);
    assert.equal(checked.ok, false);
    assert.ok(linksToReownDashboard(checked.error));
  }
});
