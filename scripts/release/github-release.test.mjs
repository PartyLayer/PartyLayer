import assert from 'node:assert/strict';
import test from 'node:test';
import { announce, changelogSection, composeRelease, readReceipt } from './github-release.mjs';

const SHA = 'a'.repeat(40);
const pkg = (name, version, status = 'published-verified') => ({ name, version, integrity: 'sha512-x', status });
const receipt = (packages, tag = 'latest') => ({ sourceSha: SHA, runId: '1', runAttempt: '1', tag, packages });
const CHANGELOG = `# @partylayer/react

## 3.7.0

### Minor Changes

- c61df72: Reads less often.

  More detail.

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0
- df43322: A fix.

## 3.6.2

- Old.
`;
const deps = (api, extra = {}) => ({ api, changelogOf: () => CHANGELOG, versionOf: (name) => ({ '@partylayer/react': '3.7.0', '@partylayer/sdk': '0.26.0' })[name], onMain: () => true, log: () => {}, ...extra });
function github(tags = {}, releases = []) {
  const writes = [];
  const api = async (method, path, body) => {
    if (method === 'POST') { writes.push([path, body]); return {}; }
    const tag = decodeURIComponent(path.replace(/^(git\/ref\/tags|releases\/tags)\//, ''));
    if (path.startsWith('releases/')) return releases.includes(tag) ? {} : null;
    return tags[tag] ? { object: { type: 'commit', sha: tags[tag] } } : null;
  };
  return { api, writes };
}

test('a version section keeps its own changes only', () => {
  assert.equal(changelogSection(CHANGELOG, '3.7.0'), '- Reads less often.\n\n  More detail.\n\n- A fix.');
  assert.equal(changelogSection(CHANGELOG, '9.9.9'), '');
});

test('every published package gets a tag and the run gets one release', async () => {
  const { api, writes } = github();
  await announce(receipt([pkg('@partylayer/sdk', '0.26.0'), pkg('@partylayer/react', '3.7.0')]), deps(api));
  assert.deepEqual(writes.filter(([p]) => p === 'git/refs').map(([, b]) => b), [
    { ref: 'refs/tags/@partylayer/sdk@0.26.0', sha: SHA }, { ref: 'refs/tags/@partylayer/react@3.7.0', sha: SHA }]);
  const [, release] = writes.at(-1);
  assert.equal(release.tag_name, '@partylayer/react@3.7.0');
  assert.equal(release.name, 'PartyLayer: React 3.7.0, SDK 0.26.0');
  assert.equal(release.make_latest, 'true');
});

test('a change that ships in several packages is told once', () => {
  const { body } = composeRelease(receipt([pkg('@partylayer/sdk', '3.7.0'), pkg('@partylayer/react', '3.7.0')]), () => CHANGELOG);
  assert.equal(body.split('Reads less often.').length, 2);
  assert.ok(body.includes('## @partylayer/react@3.7.0') && !body.includes('## @partylayer/sdk@3.7.0'));
  assert.ok(body.includes('[@partylayer/sdk@3.7.0](https://www.npmjs.com/package/@partylayer/sdk/v/3.7.0)'));
});

test('running it again changes nothing', async () => {
  const { api, writes } = github({ '@partylayer/react@3.7.0': SHA }, ['@partylayer/react@3.7.0']);
  await announce(receipt([pkg('@partylayer/react', '3.7.0')]), deps(api));
  assert.deepEqual(writes, []);
});

test('a tag on another commit stops before any write', async () => {
  const { api, writes } = github({ '@partylayer/react@3.7.0': 'b'.repeat(40) });
  await assert.rejects(announce(receipt([pkg('@partylayer/sdk', '0.26.0'), pkg('@partylayer/react', '3.7.0')]), deps(api)), /never moved/);
  assert.deepEqual(writes, []);
});

test('a dry run writes nothing', async () => {
  const { api, writes } = github();
  assert.ok(await announce(receipt([pkg('@partylayer/react', '3.7.0')]), deps(api, { dryRun: true })));
  assert.deepEqual(writes, []);
});

test('unfinished, unknown or off-main publications are refused', async () => {
  assert.throws(() => readReceipt(receipt([pkg('@partylayer/react', '3.7.0', 'publish-accepted-unverified')])), /Finish the npm release/);
  assert.throws(() => readReceipt(receipt([pkg('left-pad', '1.0.0')])), /allowlist/);
  const { api } = github();
  await assert.rejects(announce(receipt([pkg('@partylayer/react', '3.7.0')]), deps(api, { onMain: () => false })), /not on main/);
  await assert.rejects(announce(receipt([pkg('@partylayer/react', '3.7.1')]), deps(api)), /another version/);
});

test('packages from an earlier run are neither tagged here nor announced', async () => {
  const { api, writes } = github();
  assert.equal(await announce(receipt([pkg('@partylayer/react', '3.7.0', 'already-published-identical')]), deps(api)), null);
  assert.deepEqual(writes, []);
});

test('a prerelease or a release without the React kit never becomes Latest', () => {
  assert.equal(composeRelease(receipt([pkg('@partylayer/react', '4.0.0-next.1')], 'next'), () => '').prerelease, true);
  assert.equal(composeRelease(receipt([pkg('create-partylayer-app', '0.7.9')]), () => '').make_latest, 'false');
});
