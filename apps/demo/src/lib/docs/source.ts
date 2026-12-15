import { docs } from 'collections/server';
import { loader } from 'fumadocs-core/source';
import type * as PageTree from 'fumadocs-core/page-tree';

/** content/docs/introduction.mdx is the docs home, served at /docs (/docs/introduction 301s there). */
export const INTRODUCTION_SLUG = 'introduction';

/** Replace a folder that holds only its index page by that page (content/docs/wallets). */
function flattenLoneIndex(nodes: PageTree.Node[]): PageTree.Node[] {
  return nodes.map((node) => {
    if (node.type !== 'folder') return node;
    if (node.index && node.children.length === 0) return node.index;
    return { ...node, children: flattenLoneIndex(node.children) };
  });
}

/**
 * Every docs page, written in MDX (content/docs), with the sidebar page tree
 * from content/docs/meta.json.
 *
 * - A page's sidebar name is its `navTitle` when it has one, else its title.
 * - /docs/wallets/send is listed right after /docs/wallets in the root
 *   meta.json, which leaves the wallets folder with its index page only; that
 *   folder becomes a plain page entry, so the sidebar stays flat.
 */
export const source = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
  url: (slugs) => (slugs.join('/') === INTRODUCTION_SLUG ? '/docs' : `/docs/${slugs.join('/')}`),
  pageTree: {
    transformers: [{
      file(node, filePath) {
        const file = filePath ? this.storage.read(filePath) : undefined;
        const navTitle = file?.format === 'page' ? (file.data as { navTitle?: string }).navTitle : undefined;
        return navTitle ? { ...node, name: navTitle } : node;
      },
      root(node) {
        return { ...node, children: flattenLoneIndex(node.children) };
      },
    }],
  },
});

export type DocsPage = NonNullable<ReturnType<typeof source.getPage>>;

export const SITE = 'https://partylayer.xyz';
export const REPOSITORY = 'https://github.com/PartyLayer/PartyLayer';
/** Where the MDX source of a page lives in the repository. */
export const CONTENT_DIR = 'apps/demo/content/docs';

export function pageTitle(page: DocsPage): string {
  return page.data.metaTitle ?? page.data.title;
}

export function canonicalUrl(page: DocsPage): string {
  return `${SITE}${page.url}`;
}

export function githubSourceUrl(page: DocsPage): string {
  return `${REPOSITORY}/blob/main/${CONTENT_DIR}/${page.path}`;
}
