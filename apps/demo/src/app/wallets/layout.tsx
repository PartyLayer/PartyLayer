import Link from 'next/link';
import type { ReactNode } from 'react';
import { ThemeToggle } from './theme-toggle';
import styles from './wallets.module.css';

/**
 * Chrome for the generated /wallets tree: the landing page's header links and
 * theme, without its JavaScript. Links set prefetch={false} for the same
 * reason the docs do: prefetching / and /kit-demo pulls their bundles in.
 */

// Applied before first paint, so a saved dark theme never flashes light.
const THEME_SCRIPT = `try{if(localStorage.getItem('partylayer:landing-theme')==='dark')document.documentElement.setAttribute('data-lp-theme','dark')}catch(e){}`;
// globals.css sets overflow-x: hidden, which makes body a scroll container and breaks sticky.
const GLOBAL_CSS = `html,body{overflow-x:clip}html{color-scheme:light;background:#fafaf9}html[data-lp-theme="dark"]{color-scheme:dark;background:#0b0c0e}`;

export default function WalletsLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.root}>
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <style dangerouslySetInnerHTML={{ __html: GLOBAL_CSS }} />
      <header className={styles.header}>
        <div className={`${styles.container} ${styles.bar}`}>
          <Link prefetch={false} href="/" className={styles.logo} aria-label="PartyLayer home">
            <img className={styles.light} src="/partylayer-wordmark.svg" alt="" width={144} height={30} />
            <img className={styles.dark} src="/partylayer-wordmark-dark.svg" alt="" width={144} height={30} />
          </Link>
          <nav className={styles.links} aria-label="Main">
            <Link prefetch={false} href="/docs">Docs</Link>
            <Link prefetch={false} href="/docs/quick-start">Quick start</Link>
            <Link prefetch={false} href="/wallets" data-current="">Wallets</Link>
            <Link prefetch={false} href="/kit-demo">Demo</Link>
            <a href="https://studio.partylayer.xyz" target="_blank" rel="noopener noreferrer">Studio</a>
          </nav>
          <div className={styles.end}>
            <ThemeToggle />
            <Link prefetch={false} href="/kit-demo" className={styles.cta}>Try the kit</Link>
          </div>
        </div>
      </header>

      <main>{children}</main>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <span>Generated from the PartyLayer wallet registry.</span>
          <nav aria-label="Footer">
            <Link prefetch={false} href="/docs/wallets">Wallet integration guide</Link>
            <Link prefetch={false} href="/docs/cip-0103">CIP-0103 provider</Link>
            <Link prefetch={false} href="/docs/generic-bridge">Generic bridge</Link>
            <a href="https://github.com/PartyLayer/PartyLayer/tree/main/registry">Registry source</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
