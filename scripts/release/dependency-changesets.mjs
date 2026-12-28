/**
 * Release notes for dependency updates (first step of `pnpm version-packages`).
 *
 * Dependabot opens the vendor SDK updates but cannot write a changeset. Without
 * one, `changeset version` would skip the package and the update would never
 * reach npm. This writes the missing changeset from the difference between each
 * package's release tag and the current manifest.
 *
 * Only a compatible update of an existing third-party dependency qualifies. An
 * added or removed dependency, a new major (or a new 0.x minor), a downgrade or
 * a workspace package still needs a changeset written by a person, and
 * gate:release-changeset keeps failing until it has one.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RANGE = /^([\^~]?)(\d+)\.(\d+)\.(\d+)$/;

/** True when `to` is a newer version that semver calls compatible with `from`. */
export function isCompatibleUpdate(from, to) {
  const a = RANGE.exec(from ?? '');
  const b = RANGE.exec(to ?? '');
  if (!a || !b || a[1] !== b[1]) return false;
  const [x, y] = [a, b].map((m) => m.slice(2).map(Number));
  const first = x.findIndex((n, i) => n !== y[i]);
  if (first === -1 || y[first] < x[first]) return false;
  // The leftmost non-zero number is the breaking one: 1.x, 0.2.x, 0.0.3.
  const breaking = x.findIndex((n) => n !== 0);
  return breaking !== -1 && first > breaking;
}

/**
 * The third-party updates between two `dependencies` maps, or null when any
 * difference is something other than a compatible update.
 */
export function dependencyUpdates(before = {}, after = {}) {
  const updates = [];
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [from, to] = [before[name], after[name]];
    if (from === to) continue;
    if (name.startsWith('@partylayer/') || !isCompatibleUpdate(from, to)) return null;
    updates.push({ name, from, to });
  }
  return updates.sort((a, b) => a.name.localeCompare(b.name));
}

/** The changeset file for one package's dependency updates. */
export function renderChangeset(packageName, updates) {
  const list = updates.map(({ name, from, to }) => `\`${name}\` from ${from} to ${to}`).join(', ');
  return `---\n'${packageName}': patch\n---\n\nUpdated dependencies: ${list}.\n`;
}

/** Updates that no pending changeset for the same package already mentions. */
export function undocumentedUpdates(packageName, updates, changesets) {
  const own = changesets.filter((text) => {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    return front.split(/\r?\n/).some((line) => line.replace(/["']/g, '').split(':')[0].trim() === packageName);
  });
  return updates.filter(({ name }) => !own.some((text) => text.includes(name)));
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const pending = join(root, '.changeset');
  const changesets = readdirSync(pending)
    .filter((file) => file.endsWith('.md') && file.toLowerCase() !== 'readme.md')
    .map((file) => readFileSync(join(pending, file), 'utf8'));

  for (const base of ['packages', 'packages/adapters']) {
    for (const entry of readdirSync(join(root, base), { withFileTypes: true })) {
      const manifest = `${base}/${entry.name}/package.json`;
      if (!entry.isDirectory() || !existsSync(join(root, manifest))) continue;
      const now = JSON.parse(readFileSync(join(root, manifest), 'utf8'));
      if (now.private === true || !now.name || !now.version) continue;
      let released;
      try {
        released = JSON.parse(git('show', `${now.name}@${now.version}:${manifest}`));
      } catch {
        continue; // no release tag: gate:release-changeset reports it
      }
      const updates = dependencyUpdates(released.dependencies, now.dependencies);
      if (!updates) {
        console.log(`${now.name}: dependency changes need a changeset written by hand.`);
        continue;
      }
      const missing = undocumentedUpdates(now.name, updates, changesets);
      if (missing.length === 0) continue;
      const file = `dependencies-${now.name.replace(/^@/, '').replace('/', '-')}.md`;
      writeFileSync(join(pending, file), renderChangeset(now.name, missing));
      console.log(`${now.name}: wrote .changeset/${file}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
