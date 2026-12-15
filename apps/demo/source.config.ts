/**
 * Fumadocs MDX configuration for the docs at partylayer.xyz/docs.
 *
 * The MDX pages under content/docs are the single source for every docs page
 * that has been migrated. Frontmatter is validated at build time against
 * docsFrontmatterSchema, so a page with a missing field or an out-of-range
 * description fails `next build` (and the gate:docs-content stage, which runs
 * the same schema without Next).
 */
import { defineConfig, defineDocs } from 'fumadocs-mdx/config';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { rehypeCodeDefaultOptions, type RemarkNpmOptions } from 'fumadocs-core/mdx-plugins';
import type { ShikiTransformer } from 'shiki';
import { docsFrontmatterFields } from './src/lib/docs/frontmatter.mjs';
import { gitLastModified } from './src/lib/docs/git-dates';
import { remarkGenerated } from './src/lib/docs/remark-generated';

/** npm, pnpm and yarn only: the three the docs have always shown. */
const packageManagers: NonNullable<RemarkNpmOptions['packageManagers']> = [
  { name: 'npm', command: (command) => command },
  { name: 'pnpm', command: (command) => command.replace(/^npm (install|i)(?= )/, 'pnpm add') },
  { name: 'yarn', command: (command) => command.replace(/^npm (install|i)(?= )/, 'yarn add') },
];

/**
 * Line highlighting from the fence meta, as in ```tsx title="app/page.tsx" {4,6-8}.
 * Meta keeps the code itself clean, so the Markdown form of the page and the
 * copied code carry no highlight comments.
 */
function metaLineHighlight(): ShikiTransformer {
  return {
    name: 'partylayer:meta-line-highlight',
    preprocess(_code, options) {
      const raw = (options.meta as { __raw?: string } | undefined)?.__raw ?? '';
      const ranges = /\{([\d,\s-]+)\}/.exec(raw)?.[1];
      const lines = new Set<number>();
      for (const part of ranges?.split(',') ?? []) {
        const [from, to = from] = part.trim().split('-').map(Number);
        for (let line = from; line <= to; line++) lines.add(line);
      }
      (this as unknown as { highlightedLines: Set<number> }).highlightedLines = lines;
    },
    line(node, line) {
      if ((this as unknown as { highlightedLines?: Set<number> }).highlightedLines?.has(line)) {
        this.addClassToHast(node, 'highlighted');
      }
    },
  };
}

export const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    // The per-field contract; the cross-field rules (descriptionException) are
    // checked by gate:docs-content with the full docsFrontmatterSchema.
    schema: pageSchema.extend(docsFrontmatterFields),
    // getText('processed'): the Markdown served at /docs/<slug>.md, in
    // llms-full.txt and behind "Copy page".
    postprocess: { includeProcessedMarkdown: true },
    // Dates come from the last commit that touched the file, never the build
    // time. Returns undefined on a shallow clone, where git would report the
    // clone boundary instead of the real date.
    lastModified: gitLastModified,
  },
  meta: {
    schema: metaSchema,
  },
});

export default defineConfig({
  mdxOptions: {
    // <WalletTable />, <PackageVersions /> ...: facts rendered from source files (see remark-generated.ts).
    remarkPlugins: [remarkGenerated],
    rehypeCodeOptions: {
      // One theme: code windows are ink in both site themes, like the
      // landing's quickstart window. A single theme also halves the markup:
      // each token carries one inline colour instead of two CSS variables.
      // (Shiki rejects `themes: undefined`, so: one theme, used as the default colour.)
      themes: { dark: 'github-dark-default' },
      defaultColor: 'dark',
      transformers: [...(rehypeCodeDefaultOptions.transformers ?? []), metaLineHighlight()],
      fallbackLanguage: 'plaintext',
      // language-<lang> on <code>: the code window shows the language tag.
      addLanguageClass: true,
      // The language icon is decoration we do not render.
      icon: false,
    },
    remarkNpmOptions: {
      persist: { id: 'package-manager' },
      packageManagers,
    },
  },
});
