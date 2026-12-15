'use client';

/**
 * The sidebar (server-rendered links, marked current here) and the mobile
 * drawer it turns into below 1024px. The menu button and the drawer share
 * one small store, since they live in different parts of the page.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import styles from '../docs.module.css';
import { CloseIcon, MenuIcon } from './icons';

export interface NavGroup {
  label?: string;
  items: { name: string; url: string }[];
}

let open = false;
const listeners = new Set<() => void>();
function setOpen(value: boolean) {
  open = value;
  listeners.forEach((l) => l());
}
function useOpen() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => open,
    () => false,
  );
}

export function MenuButton() {
  const isOpen = useOpen();
  return (
    <button
      type="button"
      className={`${styles.iconButton} ${styles.menuButton}`}
      aria-label="Toggle documentation navigation"
      aria-expanded={isOpen}
      aria-controls="docs-sidebar"
      onClick={() => setOpen(!isOpen)}
    >
      {isOpen ? <CloseIcon /> : <MenuIcon />}
    </button>
  );
}

export function Sidebar({ groups, footer }: { groups: NavGroup[]; footer: ReactNode }) {
  const pathname = usePathname();
  const isOpen = useOpen();
  const ref = useRef<HTMLElement>(null);

  // A navigation closes the drawer.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!isOpen) return;
    ref.current?.querySelector<HTMLElement>('[aria-current="page"], a')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  return (
    <>
      <nav id="docs-sidebar" ref={ref} className={styles.sidebar} data-open={isOpen} aria-label="Documentation">
        {groups.map((group, i) => (
          <div key={group.label ?? i} className={styles.navGroup}>
            {group.label && <p className={styles.navLabel} id={`nav-group-${i}`}>{group.label}</p>}
            <ul className={styles.navList} aria-labelledby={group.label ? `nav-group-${i}` : undefined}>
              {group.items.map((item) => (
                <li key={item.url}>
                  <Link
                    href={item.url}
                    className={styles.navLink}
                    aria-current={pathname === item.url ? 'page' : undefined}
                    prefetch={false}
                  >
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className={styles.sidebarFoot}>{footer}</div>
      </nav>
      {isOpen && <button type="button" className={styles.scrim} aria-label="Close navigation" tabIndex={-1} onClick={() => setOpen(false)} />}
    </>
  );
}
