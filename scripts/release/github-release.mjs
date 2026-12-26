/**
 * After an owner-approved npm publication: one tag per published package and
 * one GitHub Release, both from the publish job's receipt. It never talks to
 * npm with credentials and never moves or deletes an existing tag.
 *
 *   node scripts/release/github-release.mjs <publish-receipt.json> [--dry-run]
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { POLICY } from './owner-approved.mjs';

const DONE = new Set(['published-verified', 'already-published-identical']);
/** Packages a reader installs, in the order the release describes them. */
export const HEADLINERS = new Map([
  ['@partylayer/react', 'React'], ['@partylayer/sdk', 'SDK'], ['@partylayer/vue', 'Vue'],
  ['@partylayer/react-native', 'React Native'], ['create-partylayer-app', 'CLI'], ['@partylayer/testing', 'Testing'],
]);
const tagName = (item) => `${item.name}@${item.version}`;

export function readReceipt(receipt, policy = POLICY) {
  assert.match(receipt.sourceSha ?? '', /^[a-f0-9]{40}$/, 'The receipt has no source commit.');
  assert.ok(['latest', 'next'].includes(receipt.tag), 'Unexpected dist-tag in the receipt.');
  assert.ok(Array.isArray(receipt.packages) && receipt.packages.length > 0, 'The receipt lists no packages.');
  assert.equal(new Set(receipt.packages.map((p) => p.name)).size, receipt.packages.length, 'Duplicate package in the receipt.');
  for (const item of receipt.packages) {
    assert.ok(Object.hasOwn(policy.packages, item.name), `${item.name} is not on the release allowlist.`);
    assert.match(item.version ?? '', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, `${item.name} has no valid version.`);
    assert.ok(DONE.has(item.status), `${tagName(item)} is "${item.status}". Finish the npm release before announcing it.`);
  }
  return receipt;
}

/** One version's changes, without commit hashes and internal dependency bumps. */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start === -1) return '';
  const end = lines.findIndex((line, i) => i > start && /^## /.test(line));
  const kept = [];
  let skipping = false;
  for (const line of lines.slice(start + 1, end === -1 ? undefined : end)) {
    if (/^- Updated dependencies/.test(line)) { skipping = true; continue; }
    if (skipping && (/^\s+/.test(line) || line.trim() === '')) continue;
    skipping = false;
    if (/^### /.test(line)) continue;
    kept.push(line.replace(/^- [a-f0-9]{7,40}: /, '- '));
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Top-level bullets of a section, each with its own indented lines. */
const entries = (section) => section.split(/\n(?=- )/).map((e) => e.trim()).filter(Boolean);
const isMajor = (version) => /^[1-9]\d*\.0\.0$/.test(version);

export function composeRelease(receipt, changelogOf, repository = POLICY.repository) {
  const published = receipt.packages.filter((p) => p.status === 'published-verified');
  if (published.length === 0) return null;
  const byName = new Map(published.map((p) => [p.name, p]));
  const headliners = [...HEADLINERS].filter(([name]) => byName.has(name)).map(([name, label]) => ({ label, ...byName.get(name) }));
  const lead = headliners[0] ?? published[0];
  const title = headliners.length
    ? `PartyLayer: ${headliners.slice(0, 3).map((p) => `${p.label} ${p.version}`).join(', ')}`
    : tagName(lead);
  // One change often ships in several packages: tell it once, under the first.
  const told = new Set();
  const sorted = [...published].sort((a, b) => rank(a.name) - rank(b.name));
  const sections = sorted.map((p) => {
    const fresh = entries(changelogSection(changelogOf(p.name), p.version)).filter((e) => !told.has(e));
    for (const e of fresh) told.add(e);
    return { ...p, changes: fresh.join('\n\n') };
  }).filter((p) => p.changes);
  const body = [
    ...(byName.has('@partylayer/react') ? ['```sh\nnpm install @partylayer/react @tanstack/react-query\n```'] : []),
    ...(sections.length ? sections.map((p) => `## ${tagName(p)}${isMajor(p.version) ? ' (major version)' : ''}\n\n${p.changes}`) : ['Dependency updates only.']),
    `## Published to npm\n\n${sorted
      .map((p) => `- [${tagName(p)}](https://www.npmjs.com/package/${p.name}/v/${p.version})`).join('\n')}`,
    `[Quick start](https://partylayer.xyz/docs/quick-start) · [Upgrade guide](https://partylayer.xyz/docs/migration) · [Source](https://github.com/${repository}/tree/${receipt.sourceSha})`,
  ].join('\n\n');
  return {
    tag_name: tagName(lead), name: title, body: body.length > 120_000 ? `${body.slice(0, 120_000)}\n\n…` : body,
    prerelease: receipt.tag !== 'latest',
    // Only a stable kit release becomes the repository's "Latest".
    make_latest: receipt.tag === 'latest' && lead.name === '@partylayer/react' ? 'true' : 'false',
  };
}
const order = [...HEADLINERS.keys()];
const rank = (name) => (order.includes(name) ? order.indexOf(name) : order.length);

export function releaseClient(token, fetcher = fetch, repository = POLICY.repository) {
  assert.ok(token, 'A GitHub job token is required.');
  return async (method, path, body) => {
    const response = await fetcher(`https://api.github.com/repos/${repository}/${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(20_000), body: body && JSON.stringify(body),
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    });
    if (method === 'GET' && response.status === 404) return null;
    assert.ok(response.ok, `GitHub ${method} ${path} answered ${response.status}.`);
    return response.json();
  };
}

export async function announce(receipt, { api, changelogOf, versionOf, onMain, log = console.log, dryRun = false }) {
  readReceipt(receipt);
  assert.ok(onMain(receipt.sourceSha), 'The published commit is not on main.');
  for (const item of receipt.packages) assert.equal(versionOf(item.name), item.version, `${item.name} has another version at the published commit.`);

  // Read every tag before writing one, so a conflict leaves nothing half done.
  const missing = [];
  for (const item of receipt.packages) {
    const existing = await api('GET', `git/ref/tags/${encodeURIComponent(tagName(item))}`);
    if (!existing) missing.push(item);
    else if (item.status === 'published-verified') {
      const target = existing.object.type === 'tag' ? (await api('GET', `git/tags/${existing.object.sha}`)).object.sha : existing.object.sha;
      assert.equal(target, receipt.sourceSha, `${tagName(item)} already points at another commit; tags are never moved.`);
    }
  }
  // A package published by an earlier run is not tagged at this run's commit.
  const toTag = missing.filter((p) => p.status === 'published-verified');
  for (const item of missing.filter((p) => p.status !== 'published-verified')) log(`No tag for ${tagName(item)}: an earlier run published it.`);
  for (const item of toTag) {
    log(`${dryRun ? 'Would tag' : 'Tagging'} ${tagName(item)}`);
    if (!dryRun) await api('POST', 'git/refs', { ref: `refs/tags/${tagName(item)}`, sha: receipt.sourceSha });
  }

  const release = composeRelease(receipt, changelogOf);
  if (!release) { log('This run published nothing new.'); return null; }
  if (await api('GET', `releases/tags/${encodeURIComponent(release.tag_name)}`)) { log(`A release for ${release.tag_name} exists; left as it is.`); return null; }
  log(`${dryRun ? 'Would create' : 'Creating'} release "${release.name}" on ${release.tag_name}`);
  if (dryRun) { log(release.body); return release; }
  await api('POST', 'releases', release);
  return release;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [path, flag] = process.argv.slice(2);
    assert.ok(path, 'Pass the publish receipt.');
    const receipt = readReceipt(JSON.parse(readFileSync(resolve(path), 'utf8')));
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const show = (name, file) => git('show', `${receipt.sourceSha}:${POLICY.packages[name]}/${file}`);
    await announce(receipt, {
      api: releaseClient(process.env.GH_TOKEN),
      changelogOf: (name) => { try { return show(name, 'CHANGELOG.md'); } catch { return ''; } },
      versionOf: (name) => JSON.parse(show(name, 'package.json')).version,
      onMain: (sha) => { try { git('merge-base', '--is-ancestor', sha, 'origin/main'); return true; } catch { return false; } },
      dryRun: flag === '--dry-run',
    });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
