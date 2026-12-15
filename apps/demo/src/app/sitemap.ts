import type { MetadataRoute } from 'next';
import type * as PageTree from 'fumadocs-core/page-tree';
import { getIndexableWalletIds } from '../lib/wallet-directory';
import { source } from '../lib/docs/source';

/**
 * Every docs URL, in sidebar order, from the docs page tree (MDX pages and the
 * pages not migrated yet). An MDX page carries lastmod: the date of the last
 * commit that changed its file, left out when git cannot tell (a shallow
 * clone). Legacy pages have none yet, as before.
 */
function docsPages(): MetadataRoute.Sitemap {
  const base = 'https://partylayer.xyz';
  const urls: MetadataRoute.Sitemap = [];
  const walk = (nodes: PageTree.Node[]) => {
    for (const node of nodes) {
      if (node.type === 'folder') walk(node.children);
      else if (node.type === 'page' && !node.external) {
        const page = source.getPages().find((p) => p.url === node.url);
        const lastModified = page?.data.lastModified;
        urls.push({ url: `${base}${node.url}`, ...(lastModified ? { lastModified } : {}) });
      }
    }
  };
  walk(source.getPageTree().children);
  return urls;
}

export default function sitemap(): MetadataRoute.Sitemap {
  // lastmod only where the content date is known (docs pages written in MDX,
  // dated from git). Build timestamps are not content updates. Google ignores priority/changefreq:
  // https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
  const base = 'https://partylayer.xyz';

  // Generated from the registry, so a new wallet enters the sitemap on the next
  // build with nothing edited here. Only wallets past the content gate in
  // lib/wallet-notes.ts are listed; the rest render but are noindex.
  const walletPages: MetadataRoute.Sitemap = getIndexableWalletIds().map((id) => ({
    url: `${base}/wallets/${id}`,
  }));

  return [
    { url: base },
    { url: `${base}/kit-demo` },
    { url: `${base}/cost-demo` },
    { url: `${base}/wallets` },
    ...docsPages(),
    ...walletPages,
  ];
}
