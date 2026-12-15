import { docs } from 'collections/server';
import { loader } from 'fumadocs-core/source';

/**
 * Every docs page written in MDX (content/docs), with the sidebar page tree
 * from content/docs/meta.json. Pages not yet migrated appear in the tree as
 * plain links, so the sidebar, search, llms.txt and the sitemap stay complete
 * while both systems serve pages.
 */
export const source = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
  // Area separators in meta.json carry an icon key ("---[start]Get started---");
  // the nav renders its own icon for each key, so the key passes through.
  icon: (icon) => icon,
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
