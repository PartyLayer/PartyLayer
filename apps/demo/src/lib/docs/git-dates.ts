/**
 * The last time a file's content changed, from git history.
 *
 * Never the build time: a rebuild is not a content update. On a shallow clone
 * (the default on most CI and on Vercel without VERCEL_DEEP_CLONE=true) git
 * would report the clone boundary for any file older than the clone depth, so
 * the date is left out instead of being wrong.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

let shallow: boolean | undefined;

function isShallowClone(cwd: string): boolean {
  if (shallow === undefined) {
    try {
      shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd, encoding: 'utf8' }).trim() === 'true';
    } catch {
      shallow = true; // no git: treat as unknown
    }
  }
  return shallow;
}

export async function gitLastModified(filePath: string): Promise<Date | undefined> {
  const cwd = path.dirname(filePath);
  if (isShallowClone(cwd)) return undefined;
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI', '--', path.basename(filePath)], { cwd, encoding: 'utf8' }).trim();
    return iso ? new Date(iso) : undefined; // empty: the file is not committed yet
  } catch {
    return undefined;
  }
}
