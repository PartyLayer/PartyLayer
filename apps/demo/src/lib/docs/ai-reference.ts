/**
 * /llms.txt and /llms-full.txt, generated at build time from the docs page
 * tree. The index lists every docs page in sidebar order, linking the
 * Markdown form of MDX pages; the full reference adds package versions, the
 * wallet catalog of both registry channels with its acceptance scope, the
 * Markdown of every MDX page and the SDK guide. The non-docs parts live in
 * scripts/gen-ai-docs.mjs.
 */
import path from 'node:path';
import {
  ACCEPTANCE_SCOPE, HEADER, ORIGIN, RESOURCES, referenceVersions, repositoryGuide, walletCatalogTable,
} from '../../../../../scripts/gen-ai-docs.mjs';
import { getLegacyPages } from './legacy-pages';
import { pageMarkdown } from './markdown';
import { navAreas } from './nav';
import { source } from './source';

const ROOT = path.resolve(process.cwd(), '../..');

interface IndexEntry { title: string; url: string; description: string }

/** Every docs page in sidebar order, by product area and group. */
function indexMarkdown(): string {
  const legacy = new Map(getLegacyPages().map((p) => [p.url, p]));
  const pages = new Map(source.getPages().map((p) => [p.url, p]));
  const entry = (url: string, name: string): IndexEntry => {
    const page = pages.get(url);
    if (page) return { title: page.data.title, url: `${ORIGIN}${page.url}.md`.replace('/docs/.md', '/docs.md'), description: page.data.description ?? '' };
    return { title: name, url: `${ORIGIN}${url}`, description: legacy.get(url)?.description ?? '' };
  };
  const line = (e: IndexEntry) => `- [${e.title}](${e.url})${e.description ? `: ${e.description}` : ''}`;
  return navAreas(source.getPageTree()).map((area) => [
    `### ${area.label}`,
    ...area.groups.map((g) => `${g.label ? `#### ${g.label}\n\n` : ''}${g.items.map((i) => line(entry(i.url, i.name))).join('\n')}`),
  ].join('\n\n')).join('\n\n');
}

export function llmsTxt(): string {
  return `${HEADER}
PartyLayer connects Canton Network dApps to wallets through CIP-0103. Start with the quick start for the complete installation and provider/button examples. Wallet support depends on the selected network, channel and application configuration. Pages marked .md are plain Markdown; the others are HTML until they move to Markdown.

## Documentation

${indexMarkdown()}

## Resources

${RESOURCES}
`;
}

export async function llmsFullTxt(): Promise<string> {
  const pages = await Promise.all(source.getPages().map(async (page) => {
    // Page headings move down one level under the page's own.
    const md = (await pageMarkdown(page)).replace(/^(#{1,5}) /gm, '#$1 ');
    return md.trim();
  }));
  return `${HEADER}
Generated at build time from the docs pages, package manifests and both registry channels. Source versions below describe this deployed reference; check npm for current dist-tags.

## Reference versions

${referenceVersions(ROOT)}

## Wallet catalog and acceptance scope

${walletCatalogTable(ROOT)}

${ACCEPTANCE_SCOPE}

${pages.join('\n\n')}

${repositoryGuide('packages/sdk/README.md', 'Framework-independent SDK guide', ROOT)}
## Documentation index

${indexMarkdown()}

## Resources

${RESOURCES}
`;
}
