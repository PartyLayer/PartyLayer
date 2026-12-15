/**
 * The navigation shell of every docs page: the icon rail of product areas,
 * the page panel and the main column. The model comes from the page tree
 * (content/docs/meta.json, see src/lib/docs/nav.ts).
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { navAreas } from '@/src/lib/docs/nav';
import { source } from '@/src/lib/docs/source';
import styles from '../docs.module.css';
import { ArrowRightIcon } from '../_components/icons';
import { DocsNav } from '../_components/nav';

export default function ShellLayout({ children }: { children: ReactNode }) {
  const areas = navAreas(source.getPageTree());
  return (
    <div className={styles.shell}>
      <DocsNav
        areas={areas}
        footer={
          <div className={styles.navCard}>
            <p className={styles.navCardLabel}>Wallet capabilities</p>
            <p>Capabilities differ by wallet, network and channel. Check them before you offer an operation.</p>
            <Link prefetch={false} href="/docs/wallets">Capability matrix<ArrowRightIcon /></Link>
          </div>
        }
      />
      <main id="docs-content" className={styles.main} tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
