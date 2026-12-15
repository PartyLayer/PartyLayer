/**
 * The docs layout: header, sidebar from the Fumadocs page tree, and the page.
 * A server component; the interactive parts are small client islands (theme,
 * search, the mobile drawer, the table of contents, tabs and copy).
 *
 * This tree (the (docs) route group) serves the pages written in MDX. Pages
 * not migrated yet keep their routes and layout in src/app/docs. Both trees
 * map to /docs/*: a static route there wins over the [...slug] route here, so
 * a page moves by adding its MDX file and deleting its old folder.
 *
 * Every link here sets prefetch={false}. Next prefetches links in the viewport
 * by default, and the header's links to / and /kit-demo pulled the landing
 * page's JavaScript (about 300 KB of it) into every docs page view. Docs pages
 * are static and small, so a click loads them fast without it.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type * as PageTree from 'fumadocs-core/page-tree';
import { source } from '@/src/lib/docs/source';
import styles from './docs.module.css';
import { GitHubIcon } from './_components/icons';
import { MenuButton, Sidebar, type NavGroup } from './_components/nav';
import { SearchDialog, SearchTrigger } from './_components/search';
import { THEME_SCRIPT, ThemeToggle } from './_components/theme';

function navGroups(tree: PageTree.Root): NavGroup[] {
  const groups: NavGroup[] = [{ items: [] }];
  const walk = (nodes: PageTree.Node[]) => {
    for (const node of nodes) {
      if (node.type === 'separator') groups.push({ label: String(node.name ?? ''), items: [] });
      else if (node.type === 'page') groups[groups.length - 1].items.push({ name: String(node.name), url: node.url });
      else if (node.type === 'folder') walk(node.children);
    }
  };
  walk(tree.children);
  return groups.filter((g) => g.items.length);
}

// Document-level rules for this tree only: the body must not be a scroll
// container (globals.css sets overflow-x: hidden, which breaks sticky).
const GLOBAL_CSS = `html,body{overflow-x:clip}html{color-scheme:light;background:#fafaf9}html[data-lp-theme="dark"]{color-scheme:dark;background:#0b0c0e}@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}`;

export default function DocsLayout({ children }: { children: ReactNode }) {
  const groups = navGroups(source.getPageTree());
  return (
    <div className={styles.root}>
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <style dangerouslySetInnerHTML={{ __html: GLOBAL_CSS }} />
      <a href="#docs-content" className={styles.skip}>Skip to content</a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <MenuButton />
          <Link prefetch={false} href="/" className={styles.brand} aria-label="PartyLayer home">
            <img className={styles.logoLight} src="/partylayer-wordmark.svg" alt="" width={144} height={30} draggable={false} />
            <img className={styles.logoDark} src="/partylayer-wordmark-dark.svg" alt="" width={144} height={30} draggable={false} />
          </Link>
          <Link prefetch={false} href="/docs" className={styles.section} style={{ textDecoration: 'none' }}>Docs</Link>
          <SearchTrigger />
          <div className={styles.headerEnd}>
            <a className={styles.iconButton} href="https://github.com/PartyLayer/PartyLayer" aria-label="PartyLayer on GitHub" target="_blank" rel="noopener noreferrer">
              <GitHubIcon />
            </a>
            <ThemeToggle />
            <Link prefetch={false} href="/kit-demo" className={styles.cta}>Try demo</Link>
          </div>
        </div>
      </header>
      <div className={styles.shell}>
        <Sidebar groups={groups} footer={<Link prefetch={false} href="/">← Back to home</Link>} />
        <main id="docs-content" className={styles.main} tabIndex={-1}>
          {children}
        </main>
      </div>
      <SearchDialog />
    </div>
  );
}
