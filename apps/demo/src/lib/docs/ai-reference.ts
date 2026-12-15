/**
 * /llms.txt and /llms-full.txt, generated at build time from the docs page
 * tree. The index lists every docs page in sidebar order, linking the
 * Markdown form of MDX pages; the full reference adds package versions, the
 * wallet catalog of both registry channels with its acceptance scope, the
 * Markdown of every MDX page and the SDK guide. The non-docs parts live in
 * scripts/gen-ai-docs.mjs.
 */
import path from 'node:path';
import type * as PageTree from 'fumadocs-core/page-tree';
import {
  ACCEPTANCE_SCOPE, HEADER, ORIGIN, RESOURCES, referenceVersions, repositoryGuide, walletCatalogTable,
} from '../../../../../scripts/gen-ai-docs.mjs';
import { getLegacyPages } from './legacy-pages';
import { pageMarkdown } from './markdown';
import { source } from './source';

const ROOT = path.resolve(process.cwd(), '../..');

interface IndexEntry { title: string; url: string; description: string }

function indexSections(): { label: string; entries: IndexEntry[] }[] {
  const legacy = new Map(getLegacyPages().map((p) => [p.url, p]));
  const sections: { label: string; entries: IndexEntry[] }[] = [];
  const walk = (nodes: PageTree.Node[]) => {
    for (const node of nodes) {
      if (node.type === 'separator') sections.push({ label: String(node.name ?? ''), entries: [] });
      else if (node.type === 'folder') walk(node.children);
      else if (node.type === 'page') {
        if (!sections.length) sections.push({ label: 'Documentation', entries: [] });
        const page = source.getPages().find((p) => p.url === node.url);
        const old = legacy.get(node.url);
        sections[sections.length - 1].entries.push(page
          ? { title: page.data.title, url: `${ORIGIN}${page.url}.md`, description: page.data.description ?? '' }
          : { title: String(node.name), url: `${ORIGIN}${node.url}`, description: old?.description ?? '' });
      }
    }
  };
  walk(source.getPageTree().children);
  return sections.filter((s) => s.entries.length);
}

function indexMarkdown(): string {
  return indexSections()
    .map(({ label, entries }) => `### ${label}\n\n${entries.map((e) => `- [${e.title}](${e.url})${e.description ? `: ${e.description}` : ''}`).join('\n')}`)
    .join('\n\n');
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
