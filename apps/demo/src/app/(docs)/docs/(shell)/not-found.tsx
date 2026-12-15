import Link from 'next/link';
import styles from '../docs.module.css';
import { SearchTrigger } from '../_components/search';

const START = [
  { name: 'Introduction', url: '/docs' },
  { name: 'Installation', url: '/docs/installation' },
  { name: 'Quick start', url: '/docs/quick-start' },
  { name: 'React hooks', url: '/docs/hooks' },
  { name: 'Wallets and adapters', url: '/docs/wallets' },
];

/** A docs URL that matches no page: search, and the usual ways in. */
export default function DocsNotFound() {
  return (
    <div className={styles.page}>
      <div className={`${styles.article} ${styles.notFound}`}>
        <p className={styles.breadcrumbs}>404</p>
        <h1 className={styles.title}>This page is not in the docs</h1>
        <div className={styles.prose} style={{ marginTop: 20 }}>
          <p>The address may be mistyped, or the page may have moved. Search the PartyLayer docs, or start from one of these pages.</p>
          <SearchTrigger variant="inline" label="Search the docs" />
          <ul>
            {START.map((p) => <li key={p.url}><Link prefetch={false} href={p.url}>{p.name}</Link></li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}
