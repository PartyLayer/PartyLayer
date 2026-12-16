import { docs } from 'collections/server';
import { loader } from 'fumadocs-core/source';
import type * as PageTree from 'fumadocs-core/page-tree';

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
  // Area separators in meta.json carry an icon key ("---[start]Get started---");
  // the nav renders its own icon for each key, so the key passes through.
  icon: (icon) => icon,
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

/**
 * Open Graph and Twitter metadata for a docs page. A route's `openGraph` and
 * `twitter` objects replace the root layout's whole objects rather than merge
 * with them, so the site name, type and image are set here again, and the
 * image is the page's own card from /og/docs/<slug>.
 */
export function docsSocialMetadata(page: DocsPage, title: string, description: string | undefined, url: string) {
  const image = {
    url: `${SITE}/og/docs${page.slugs.length ? `/${page.slugs.join('/')}` : ''}`,
    width: 1200,
    height: 630,
    alt: `${page.data.title} | PartyLayer Docs`,
    type: 'image/png',
  };
  return {
    openGraph: {
      type: 'article' as const,
      siteName: 'PartyLayer',
      locale: 'en_US',
      title,
      description,
      url,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image' as const,
      site: '@partylayerkit',
      title,
      description,
      images: [image],
    },
  };
}
