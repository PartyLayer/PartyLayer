/**
 * TEST-ONLY: bundle and serve the CIP-0103 journey harness with esbuild.
 *
 * Started by cip0103-journey.spec.ts, never by the demo build. Serves
 * index.html, the bundled entry and a copy of this branch's registry (so the
 * kit reads the branch's own wallet entries, not the production CDN) on the
 * port in JOURNEY_HARNESS_PORT, and prints a ready line the spec waits for.
 */
import * as esbuild from 'esbuild';
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.JOURNEY_HARNESS_PORT || 5274);
const repoRoot = resolve(here, '..', '..', '..', '..');
const registryDest = resolve(here, 'registry');
rmSync(registryDest, { recursive: true, force: true });
cpSync(resolve(repoRoot, 'registry', 'v1'), resolve(registryDest, 'v1'), { recursive: true });

// One React for the harness and the kit: the demo's copy. Without this the
// kit's dist resolves its own React and every hook call fails.
const require = createRequire(import.meta.url);
const reactDir = dirname(require.resolve('react/package.json'));
const reactDomDir = dirname(require.resolve('react-dom/package.json'));

const ctx = await esbuild.context({
  entryPoints: [resolve(here, 'main.tsx')],
  bundle: true,
  outfile: resolve(here, 'bundle.js'),
  format: 'esm',
  jsx: 'automatic',
  loader: {
    '.tsx': 'tsx', '.ts': 'ts', '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl',
    '.jpeg': 'dataurl', '.gif': 'dataurl', '.webp': 'dataurl', '.css': 'text',
  },
  alias: { react: reactDir, 'react-dom': reactDomDir },
  define: { 'process.env.NODE_ENV': '"development"' },
  logLevel: 'warning',
});
await ctx.rebuild();
const server = await ctx.serve({ servedir: here, host: '127.0.0.1', port });
// eslint-disable-next-line no-console
console.log(`[journey-harness] ready on http://127.0.0.1:${server.port}`);
