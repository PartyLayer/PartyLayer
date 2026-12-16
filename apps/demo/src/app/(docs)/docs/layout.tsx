/**
 * The docs root: theme, header and the search dialog, shared by the docs home
 * (/docs) and every docs page. The navigation shell (icon rail and page
 * panel) lives one level down, in (shell)/layout.tsx, so the home can use
 * the full width.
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
import styles from './docs.module.css';
import { GitHubIcon, WalletIcon } from './_components/icons';
import { MenuButton } from './_components/nav';
import { SearchDialog, SearchTrigger } from './_components/search';
import { THEME_SCRIPT, ThemeToggle } from './_components/theme';

// Document-level rules for this tree only: the body must not be a scroll
// container (globals.css sets overflow-x: hidden, which breaks sticky).
const GLOBAL_CSS = `html,body{overflow-x:clip}html{color-scheme:light;background:#fafaf9}html[data-lp-theme="dark"]{color-scheme:dark;background:#0b0c0e}@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}@media (max-width:1023px){html[data-docs-drawer]{overflow:hidden}}`;

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.root}>
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <style dangerouslySetInnerHTML={{ __html: GLOBAL_CSS }} />
      <a href="#docs-content" className={styles.skip}>Skip to content</a>
      <header className={styles.header} data-docs-chrome="">
        <MenuButton />
        <Link prefetch={false} href="/" className={styles.brand} aria-label="PartyLayer home">
          <img className={styles.logoLight} src="/partylayer-wordmark.svg" alt="" width={144} height={30} draggable={false} />
          <img className={styles.logoDark} src="/partylayer-wordmark-dark.svg" alt="" width={144} height={30} draggable={false} />
        </Link>
        <Link prefetch={false} href="/docs" className={styles.docsTag}>docs</Link>
        <SearchTrigger />
        <div className={styles.headerEnd}>
          <a className={styles.headerLink} href="https://github.com/PartyLayer/PartyLayer/releases" target="_blank" rel="noopener noreferrer">Changelog</a>
          <a className={styles.iconButton} href="https://github.com/PartyLayer/PartyLayer" aria-label="PartyLayer on GitHub" target="_blank" rel="noopener noreferrer">
            <GitHubIcon />
          </a>
          <ThemeToggle />
          <Link prefetch={false} href="/kit-demo" className={styles.cta}><WalletIcon />Try the kit</Link>
        </div>
      </header>
      {children}
      <SearchDialog />
    </div>
  );
}
