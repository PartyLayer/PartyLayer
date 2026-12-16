/**
 * Docs dates need full git history.
 *
 * Each MDX docs page is dated from the last commit that changed its file
 * (src/lib/docs/git-dates.ts). That one date feeds the sitemap's <lastmod>,
 * the page's TechArticle dateModified and its visible "Last updated" line.
 * On a shallow clone git would report the clone boundary instead of the real
 * date, so git-dates.ts leaves the date out.
 *
 * Vercel builds from a shallow clone (git clone --depth=10) unless the project
 * sets VERCEL_DEEP_CLONE=true. On Vercel this script therefore fetches the
 * missing history from the public repository (about 8 s and 14 MB). Elsewhere
 * it only reports: local and CI checkouts are left as they are.
 *
 * If the history is still shallow in a production build, it prints a loud
 * warning but does not fail the build. A missing date is an SEO signal, not a
 * broken page, and it should not block an urgent production deploy. The
 * gate (scripts/gate/docs-dates.test.mjs, full clone in CI) is what fails when
 * dates stop resolving.
 */
import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function shallowState() {
  try {
    return git('rev-parse', '--is-shallow-repository') === 'true' ? 'shallow' : 'full';
  } catch {
    return 'no-git';
  }
}

let state = shallowState();

if (state === 'shallow' && process.env.VERCEL === '1') {
  const owner = process.env.VERCEL_GIT_REPO_OWNER || 'PartyLayer';
  const slug = process.env.VERCEL_GIT_REPO_SLUG || 'PartyLayer';
  const ref = process.env.VERCEL_GIT_COMMIT_REF || 'main';
  const url = `https://github.com/${owner}/${slug}.git`;
  try {
    git('fetch', '--quiet', '--unshallow', '--no-tags', url, ref);
    state = shallowState();
    console.log(`[docs dates] Fetched full git history from ${url} (${ref}): ${state}.`);
  } catch (error) {
    console.log(`[docs dates] Could not fetch full history from ${url} (${ref}): ${String(error.message).split('\n')[0]}`);
  }
}

if (state === 'full') {
  console.log('[docs dates] Full git history: docs pages carry lastmod, dateModified and "Last updated".');
} else if (process.env.VERCEL_ENV === 'production') {
  const why = state === 'no-git' ? 'no git repository in the build' : 'the clone is shallow';
  console.warn([
    '',
    '='.repeat(78),
    `WARNING [docs dates]: ${why}, so NO docs page gets a date.`,
    'The sitemap ships without <lastmod>, and pages ship without dateModified or',
    '"Last updated". Set VERCEL_DEEP_CLONE=true on the Vercel project, then redeploy.',
    '='.repeat(78),
    '',
  ].join('\n'));
} else {
  console.log(`[docs dates] Git history is ${state}: docs dates are left out in this build.`);
}
