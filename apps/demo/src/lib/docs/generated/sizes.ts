/**
 * <SizeBudgets />: the bundle budgets `pnpm gate:size` enforces, read from
 * the repository's .size-limit.js at build time. Each is a ceiling (minified
 * and gzipped, peers excluded), not a measurement.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import type { RootContent } from 'mdast';
import { type Attributes, REPO_ROOT, code, table, text } from './mdast';

interface SizeLimitEntry { name: string; path: string; import?: string; limit: string }

export function sizeBudgets({ match }: Attributes): RootContent {
  const require = createRequire(path.join(REPO_ROOT, 'package.json'));
  const entries = require('./.size-limit.js') as SizeLimitEntry[];
  const pattern = match ? new RegExp(match) : undefined;
  const rows = entries.filter((entry) => !pattern || pattern.test(entry.name)).map((entry) => [
    [text(entry.name.replace(/^[\w/-]+: /, ''))],
    [code(entry.path.replace(/^packages\/([^/]+)\/dist\/(\w+)\.mjs$/, (_m, pkg: string, file: string) => `@partylayer/${pkg}${file === 'index' ? '' : `/${file}`}`))],
    [code(entry.import ?? '*')],
    [text(entry.limit)],
  ]);
  if (!rows.length) throw new Error(`<SizeBudgets match="${match}">: no budget matches`);
  return table(['What is measured', 'Entry point', 'Import', 'Budget'], rows);
}
